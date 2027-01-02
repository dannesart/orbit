import type { DefinitionRef } from '#shared/features/definitions'
import type { FeatureRef } from '#shared/features/featureCatalogue'
import { type MappingImplementation, mappingImplementationFor } from '#shared/features/featureImplementations'
import {
  type ExistingMappings, type MappingAssessment, type MappingDraft, type StepMapping, assessMappingDraft, emptyMappingDraft, existingMappings, mayApply, parseMappingDraft, sameMappingDraft,
} from '#shared/features/mappingDrafts'
import type { MappingProperty } from '#shared/features/mappings'
import type { WorkflowGraph } from '#shared/features/workflowGraph'
import { SQL_MAY, type Standing, mayEditWorkflowDraft } from './authority'
import type { Db, Queryable } from './db'
import { workspaceVersions } from './definitions'
import { keepSave } from './workflowSaves'
import { type Role, isOrbitId, lockStanding } from './workspaces'

/**
 * A Transform step's Mapping (migration 019; docs/domain/mappings.md): its draft, its Mappings (one per
 * pair of exact contracts) with their immutable versions, and which version the step has applied.
 *
 * The server is the authority. A draft may be saved unfinished; only a draft the server itself assesses
 * as applicable is applied (assessMappingDraft: its exact contracts resolved in this workspace, every
 * reference they reach, its properties checked with the step's own Transform version's operations),
 * whatever any client said about it. Apply makes a version only when it says something new; applying
 * what's already applied changes nothing.
 *
 * Who may: every member may read; the step's Workflow's maker (while they belong here), the owner and
 * stewards may change it: exactly who may change the Workflow's draft (mayEditWorkflowDraft). Checked
 * before writing, with the actor's standing locked, and again inside each statement that writes.
 *
 * Every write runs in one transaction that locks what it depends on: the actor's standing, the
 * Workflow's draft (so the step can't be removed or changed meanwhile), and the step's configuration
 * (so saves and Applies of one step take turns). Reads take one consistent snapshot.
 */

/** Who did something: you, or their name while they still belong here (null otherwise, or when they gave none). */
export interface MappingAuthor { you: boolean; name: string | null }

export interface MappingVersionView {
  version: number
  /** The exact Feature version it was assessed for and applied with. */
  feature: FeatureRef
  properties: MappingProperty[]
  appliedAt: string
  appliedBy: MappingAuthor
}

export interface MappingView {
  id: string
  input: DefinitionRef
  output: DefinitionRef
  /** Every applied version, oldest first. */
  versions: MappingVersionView[]
}

export interface TransformConfigurationView {
  workflowId: string
  stepId: string
  /** The exact Feature version the step uses now, in its Workflow's draft. */
  feature: FeatureRef
  /** The saved draft, or null while nothing is saved for this step. */
  draft: (MappingDraft & { revision: number; updatedAt: string; updatedBy: MappingAuthor }) | null
  /** The version the step has applied, or null while nothing is. */
  applied: { mappingId: string; input: DefinitionRef; output: DefinitionRef; version: number } | null
  mappings: MappingView[]
  /** The server's assessment of the saved draft (an empty one when none is saved). */
  assessment: MappingAssessment
  /** Whether the asking person may change it (as they may the Workflow's draft). */
  mayEdit: boolean
}

type StepProblem = { ok: false; reason: 'not_found' | 'step_not_found' | 'not_configurable' }
export type MappingDraftProblem = { ok: false; reason: 'invalid_draft'; problems: string[] }

export type SaveMappingDraftResult =
  | { ok: true; changed: boolean; configuration: TransformConfigurationView }
  | StepProblem
  | { ok: false; reason: 'forbidden' }
  | MappingDraftProblem
  | { ok: false; reason: 'invalid_base'; problems: string[] }
  | { ok: false; reason: 'stale'; latest: number; problems: string[] }

export type ApplyMappingResult =
  | { ok: true; changed: boolean; configuration: TransformConfigurationView }
  | StepProblem
  | { ok: false; reason: 'forbidden' }
  | { ok: false; reason: 'invalid_base'; problems: string[] }
  | { ok: false; reason: 'stale'; latest: number; problems: string[] }
  /** The server's own assessment says it can't be applied (unresolved, invalid or incomplete). */
  | { ok: false; reason: 'not_applicable'; assessment: MappingAssessment; problems: string[] }

const staleWords = (basedOn: number | null, latest: number) =>
  `This step’s Mapping draft was saved by someone else while you worked (revision ${latest}${basedOn ? `; yours started from ${basedOn}` : ''}). Nothing of yours was saved, and your changes are still here.`

/** The revision a save or an Apply started from: a whole revision number, or null for a draft not saved yet (saves only). */
function parseBase(input: unknown, allowNone: boolean): { basedOn: number | null } | { error: string } {
  if (input === null && allowNone) return { basedOn: null }
  if (typeof input !== 'number' || !Number.isSafeInteger(input) || input < 1) {
    return { error: allowNone ? 'Say which revision of the draft this started from, or null when none was saved yet.' : 'Say which revision of the draft to apply.' }
  }
  return { basedOn: input }
}

interface StepFound { createdBy: string; feature: FeatureRef; implementation: MappingImplementation }

/**
 * The step, from its Workflow's current draft: a Feature step whose exact version is configured by a
 * Mapping. `lock`: the draft is held until commit, so the step can't change meanwhile: 'share' to read it
 * (saving a Mapping's draft), 'update' to change it too (Apply, which is a save of the Workflow).
 */
async function readStep(db: Queryable, workspaceId: string, workflowId: string, stepId: string, lock: 'share' | 'update' | null): Promise<StepFound | StepProblem> {
  if (!isOrbitId(workflowId)) return { ok: false, reason: 'not_found' }
  const [row] = lock
    ? await db<{ createdBy: string; graph: WorkflowGraph }[]>`
        SELECT wf.created_by AS "createdBy", d.graph
        FROM orbit.workflows wf JOIN orbit.workflow_drafts d ON d.workflow_id = wf.id AND d.workspace_id = wf.workspace_id
        WHERE wf.id = ${workflowId} AND wf.workspace_id = ${workspaceId}
        ${lock === 'update' ? db`FOR UPDATE OF d` : db`FOR SHARE OF d`}`
    : await db<{ createdBy: string; graph: WorkflowGraph }[]>`
        SELECT wf.created_by AS "createdBy", d.graph
        FROM orbit.workflows wf JOIN orbit.workflow_drafts d ON d.workflow_id = wf.id AND d.workspace_id = wf.workspace_id
        WHERE wf.id = ${workflowId} AND wf.workspace_id = ${workspaceId}`
  if (!row) return { ok: false, reason: 'not_found' }
  const step = row.graph.steps.find((s) => s.id === stepId)
  if (!step) return { ok: false, reason: 'step_not_found' }
  if (step.kind !== 'feature') return { ok: false, reason: 'not_configurable' }
  const implementation = mappingImplementationFor(step.feature)
  if (!implementation) return { ok: false, reason: 'not_configurable' }
  return { createdBy: row.createdBy, feature: { id: step.feature.id, version: step.feature.version }, implementation }
}

/** The asking person's standing here (not locked), or null when they don't belong. */
async function standing(db: Queryable, userId: string, workspaceId: string): Promise<Standing | null> {
  if (!isOrbitId(workspaceId)) return null
  const [row] = await db<{ role: Role; owner: boolean }[]>`
    SELECT m.role, (w.owner_id = m.user_id) AS owner
    FROM orbit.memberships m JOIN orbit.workspaces w ON w.id = m.workspace_id
    WHERE m.user_id = ${userId} AND w.id = ${workspaceId}`
  return row ? { userId, ...row } : null
}

interface ConfigurationRow {
  id: string
  revision: number
  inputId: string | null; inputVersion: number | null
  outputId: string | null; outputVersion: number | null
  properties: MappingProperty[]
  aside: MappingProperty[]
  updatedAt: Date
  by: string; byMember: boolean; byName: string | null
  appliedMappingId: string | null; appliedVersion: number | null
}

async function readConfiguration(db: Queryable, workspaceId: string, workflowId: string, stepId: string, lock: boolean): Promise<ConfigurationRow | null> {
  if (lock) {
    // Lock the row itself first (a join can't be locked this way), so saves and Applies of one step take turns.
    const [locked] = await db<{ id: string }[]>`
      SELECT id FROM orbit.transform_configurations
      WHERE workspace_id = ${workspaceId} AND workflow_id = ${workflowId} AND step_id = ${stepId}
      FOR UPDATE`
    if (!locked) return null
  }
  const [row] = await db<ConfigurationRow[]>`
    SELECT c.id, c.revision, c.input_definition_id AS "inputId", c.input_version AS "inputVersion",
      c.output_definition_id AS "outputId", c.output_version AS "outputVersion", c.properties, c.aside,
      c.updated_at AS "updatedAt", c.updated_by AS by, (cm.user_id IS NOT NULL) AS "byMember", u.display_name AS "byName",
      c.applied_mapping_id AS "appliedMappingId", c.applied_version AS "appliedVersion"
    FROM orbit.transform_configurations c
    JOIN orbit.users u ON u.id = c.updated_by
    LEFT JOIN orbit.memberships cm ON cm.user_id = c.updated_by AND cm.workspace_id = c.workspace_id
    WHERE c.workspace_id = ${workspaceId} AND c.workflow_id = ${workflowId} AND c.step_id = ${stepId}`
  return row ?? null
}

const refFrom = (id: string | null, version: number | null): DefinitionRef | null => (id !== null && version !== null ? { id, version } : null)
const draftOf = (row: ConfigurationRow | null): MappingDraft => (row
  ? { input: refFrom(row.inputId, row.inputVersion), output: refFrom(row.outputId, row.outputVersion), properties: row.properties, aside: row.aside }
  : emptyMappingDraft())
const author = (row: { by: string; byMember: boolean; byName: string | null }, viewerId: string): MappingAuthor =>
  ({ you: row.by === viewerId, name: row.byMember ? row.byName : null })

/** The step's Mappings, each with every version (oldest first). */
async function readMappings(db: Queryable, configurationId: string, viewerId: string): Promise<MappingView[]> {
  const rows = await db<{
    id: string; inputId: string; inputVersion: number; outputId: string; outputVersion: number
    version: number; featureId: string; featureVersion: number; properties: MappingProperty[]; appliedAt: Date
    by: string; byMember: boolean; byName: string | null
  }[]>`
    SELECT mp.id, mp.input_definition_id AS "inputId", mp.input_version AS "inputVersion",
      mp.output_definition_id AS "outputId", mp.output_version AS "outputVersion",
      v.version, v.feature_id AS "featureId", v.feature_version AS "featureVersion", v.properties, v.applied_at AS "appliedAt",
      v.applied_by AS by, (cm.user_id IS NOT NULL) AS "byMember", u.display_name AS "byName"
    FROM orbit.mappings mp
    JOIN orbit.mapping_versions v ON v.mapping_id = mp.id AND v.workspace_id = mp.workspace_id
    JOIN orbit.users u ON u.id = v.applied_by
    LEFT JOIN orbit.memberships cm ON cm.user_id = v.applied_by AND cm.workspace_id = mp.workspace_id
    WHERE mp.configuration_id = ${configurationId}
    ORDER BY mp.created_at, mp.id, v.version`
  const byId = new Map<string, MappingView>()
  for (const r of rows) {
    const m = byId.get(r.id) ?? byId.set(r.id, { id: r.id, input: { id: r.inputId, version: r.inputVersion }, output: { id: r.outputId, version: r.outputVersion }, versions: [] }).get(r.id)!
    m.versions.push({ version: r.version, feature: { id: r.featureId, version: r.featureVersion }, properties: r.properties, appliedAt: r.appliedAt.toISOString(), appliedBy: author(r, viewerId) })
  }
  return [...byId.values()]
}

/** What exists for the draft's contracts, and what's applied: for the assessment. */
const existingFor = (draft: MappingDraft, mappings: readonly StepMapping[], row: ConfigurationRow | null): ExistingMappings =>
  existingMappings(draft, mappings, row?.appliedMappingId && row.appliedVersion ? { mappingId: row.appliedMappingId, version: row.appliedVersion } : null)

/** Everything about the step's Mapping, read in one snapshot, with the server's assessment of its draft. */
async function readView(db: Queryable, actor: Standing, workspaceId: string, workflowId: string, stepId: string, step: StepFound): Promise<TransformConfigurationView> {
  const row = await readConfiguration(db, workspaceId, workflowId, stepId, false)
  const draft = draftOf(row)
  const mappings = row ? await readMappings(db, row.id, actor.userId) : []
  const refs = [draft.input, draft.output].filter((r): r is DefinitionRef => !!r)
  const { resolve, label } = await workspaceVersions(db, workspaceId, refs)
  const assessment = assessMappingDraft(draft, { implementation: step.implementation, resolve, label, existing: existingFor(draft, mappings, row) })
  const appliedMapping = row?.appliedMappingId ? mappings.find((m) => m.id === row.appliedMappingId) : undefined
  return {
    workflowId,
    stepId,
    feature: step.feature,
    draft: row ? { ...draft, revision: row.revision, updatedAt: row.updatedAt.toISOString(), updatedBy: author(row, actor.userId) } : null,
    applied: appliedMapping && row?.appliedVersion ? { mappingId: appliedMapping.id, input: appliedMapping.input, output: appliedMapping.output, version: row.appliedVersion } : null,
    mappings,
    assessment,
    mayEdit: mayEditWorkflowDraft(actor, step.createdBy),
  }
}

/**
 * The step's Mapping, for any member of its workspace: its draft, its Mappings and their versions, what
 * it has applied, and the server's assessment of the draft. Outsiders, other workspaces' Workflows and
 * unknown ids are 'not_found'; a step that isn't in the Workflow's draft, 'step_not_found'; one whose
 * Feature version isn't configured by a Mapping, 'not_configurable'.
 */
export async function getTransformConfiguration(
  db: Db, userId: string, workspaceId: string, workflowId: string, stepId: string,
): Promise<{ ok: true; configuration: TransformConfigurationView } | StepProblem> {
  if (!isOrbitId(stepId)) return { ok: false, reason: 'step_not_found' }
  return db.begin('isolation level repeatable read read only', async (tx) => {
    const actor = await standing(tx, userId, workspaceId)
    if (!actor) return { ok: false, reason: 'not_found' } as const
    const step = await readStep(tx, workspaceId, workflowId, stepId, null)
    if ('ok' in step) return step
    return { ok: true, configuration: await readView(tx, actor, workspaceId, workflowId, stepId, step) } as const
  })
}

/** How one Transform step's Mapping stands, briefly: for the Designer's canvas and inspector. */
export interface MappingStepSummary {
  stepId: string
  /** The saved draft's revision and contracts, or null while nothing is saved for the step. */
  draft: { revision: number; input: DefinitionRef | null; output: DefinitionRef | null } | null
  /** The version the step has applied, with its Mapping's contracts; null while nothing is. */
  applied: { input: DefinitionRef; output: DefinitionRef; version: number } | null
  /** The server's assessment of the saved draft (of an empty one when none is saved): its state and how many problems of each kind. */
  state: MappingAssessment['state']
  problems: { unfinished: number; invalid: number; unresolved: number }
}

/**
 * How each Transform step in the Workflow's draft stands, for any member: derived, on every read and in
 * one snapshot, from exactly what getTransformConfiguration reads (the saved draft, the step's Mappings
 * and what it has applied) and assessed the same way. Nothing here is kept apart from them. Steps
 * whose Feature version isn't configured by a Mapping aren't listed.
 */
export async function getWorkflowMappingSummaries(
  db: Db, userId: string, workspaceId: string, workflowId: string,
): Promise<{ ok: true; steps: MappingStepSummary[] } | { ok: false; reason: 'not_found' }> {
  return db.begin('isolation level repeatable read read only', (tx) => readWorkflowMappingSummaries(tx, userId, workspaceId, workflowId))
}

/** getWorkflowMappingSummaries, in the caller's snapshot: what people's pages show is exactly what assistants read. */
export async function readWorkflowMappingSummaries(tx: Queryable, userId: string, workspaceId: string, workflowId: string): Promise<{ ok: true; steps: MappingStepSummary[] } | { ok: false; reason: 'not_found' }> {
  if (!isOrbitId(workflowId)) return { ok: false, reason: 'not_found' }
  const actor = await standing(tx, userId, workspaceId)
  if (!actor) return { ok: false, reason: 'not_found' } as const
  const [workflow] = await tx<{ graph: WorkflowGraph }[]>`
    SELECT d.graph FROM orbit.workflows wf JOIN orbit.workflow_drafts d ON d.workflow_id = wf.id AND d.workspace_id = wf.workspace_id
    WHERE wf.id = ${workflowId} AND wf.workspace_id = ${workspaceId}`
  if (!workflow) return { ok: false, reason: 'not_found' } as const
  const steps = workflow.graph.steps.flatMap((s) => {
    if (s.kind !== 'feature') return []
    const implementation = mappingImplementationFor(s.feature)
    return implementation ? [{ id: s.id, implementation }] : []
  })
  if (!steps.length) return { ok: true, steps: [] } as const
  const rows = await tx<(ConfigurationRow & { stepId: string })[]>`
    SELECT c.id, c.step_id AS "stepId", c.revision, c.input_definition_id AS "inputId", c.input_version AS "inputVersion",
      c.output_definition_id AS "outputId", c.output_version AS "outputVersion", c.properties, c.aside,
      c.updated_at AS "updatedAt", c.updated_by AS by, false AS "byMember", NULL AS "byName",
      c.applied_mapping_id AS "appliedMappingId", c.applied_version AS "appliedVersion"
    FROM orbit.transform_configurations c
    WHERE c.workspace_id = ${workspaceId} AND c.workflow_id = ${workflowId}`
  const versions = rows.length ? await tx<{
    configurationId: string; id: string; inputId: string; inputVersion: number; outputId: string; outputVersion: number
    version: number; featureId: string; featureVersion: number; properties: MappingProperty[]
  }[]>`
    SELECT mp.configuration_id AS "configurationId", mp.id, mp.input_definition_id AS "inputId", mp.input_version AS "inputVersion",
      mp.output_definition_id AS "outputId", mp.output_version AS "outputVersion",
      v.version, v.feature_id AS "featureId", v.feature_version AS "featureVersion", v.properties
    FROM orbit.mappings mp JOIN orbit.mapping_versions v ON v.mapping_id = mp.id AND v.workspace_id = mp.workspace_id
    WHERE mp.workspace_id = ${workspaceId} AND mp.configuration_id IN ${tx(rows.map((r) => r.id))}
    ORDER BY mp.created_at, mp.id, v.version` : []
  const refs = rows.flatMap((r) => [refFrom(r.inputId, r.inputVersion), refFrom(r.outputId, r.outputVersion)]).filter((r): r is DefinitionRef => !!r)
  const { resolve, label } = await workspaceVersions(tx, workspaceId, refs)
  const summaries = steps.map(({ id, implementation }): MappingStepSummary => {
    const row = rows.find((r) => r.stepId === id) ?? null
    const draft = draftOf(row)
    const byId = new Map<string, { id: string; input: DefinitionRef; output: DefinitionRef; versions: { version: number; properties: MappingProperty[]; feature: FeatureRef }[] }>()
    for (const v of versions.filter((x) => row && x.configurationId === row.id)) {
      const m = byId.get(v.id) ?? byId.set(v.id, { id: v.id, input: { id: v.inputId, version: v.inputVersion }, output: { id: v.outputId, version: v.outputVersion }, versions: [] }).get(v.id)!
      m.versions.push({ version: v.version, properties: v.properties, feature: { id: v.featureId, version: v.featureVersion } })
    }
    const mappings = [...byId.values()]
    const existing = existingFor(draft, mappings, row)
    const assessment = assessMappingDraft(draft, { implementation, resolve, label, existing })
    const count = (c: string) => assessment.problems.filter((p) => p.category === c).length
    return {
      stepId: id,
      draft: row ? { revision: row.revision, input: draft.input, output: draft.output } : null,
      applied: existing.applied,
      state: assessment.state,
      problems: { unfinished: count('unfinished'), invalid: count('invalid'), unresolved: count('unresolved') },
    }
  })
  return { ok: true, steps: summaries } as const
}

/**
 * Saves the step's Mapping draft, from revision `basedOn`(null: the first, for a step with none saved
 * yet): its contracts and properties, exactly as sent, unfinished or not. The contracts it names must
 * be this workspace's own exact Definition versions (another workspace's is never found). A save from
 * an earlier revision is 'stale', and nothing is saved, merged or written over; exactly what's saved
 * already makes no revision.
 */
export async function saveMappingDraft(
  db: Db, actorId: string, workspaceId: string, workflowId: string, stepId: string,
  input: { basedOn?: unknown; input?: unknown; output?: unknown; properties?: unknown; aside?: unknown },
): Promise<SaveMappingDraftResult> {
  const base = parseBase(input.basedOn === undefined ? Symbol('missing') : input.basedOn, true)
  if ('error' in base) return { ok: false, reason: 'invalid_base', problems: [base.error] }
  const parsed = parseMappingDraft(input)
  if (!parsed.ok) return { ok: false, reason: 'invalid_draft', problems: parsed.problems }
  if (!isOrbitId(stepId)) return { ok: false, reason: 'step_not_found' }
  const draft = parsed.value
  return db.begin(async (tx): Promise<SaveMappingDraftResult> => {
    const actor = await lockStanding(tx, actorId, workspaceId)
    if (!actor) return { ok: false, reason: 'not_found' }
    const step = await readStep(tx, workspaceId, workflowId, stepId, 'share')
    if ('ok' in step) return step
    if (!mayEditWorkflowDraft(actor, step.createdBy)) return { ok: false, reason: 'forbidden' }
    // The contracts it names: this workspace's own exact versions, never another's (the database holds that too).
    const refs = [draft.input, draft.output].filter((r): r is DefinitionRef => !!r)
    const { resolve } = await workspaceVersions(tx, workspaceId, refs)
    const unknown = refs.filter((r) => !resolve(r))
    if (unknown.length) return { ok: false, reason: 'invalid_draft', problems: unknown.map((r) => `${r.id} · v${r.version} isn’t one of this workspace’s Definition versions.`) }

    const current = await readConfiguration(tx, workspaceId, workflowId, stepId, true)
    const json = (list: readonly MappingProperty[]) => tx.json(JSON.parse(JSON.stringify(list)))
    if (base.basedOn === null) {
      if (current) return { ok: false, reason: 'stale', latest: current.revision, problems: [staleWords(null, current.revision)] }
      const [made] = await tx<{ id: string }[]>`
        INSERT INTO orbit.transform_configurations (workspace_id, workflow_id, step_id, created_by, input_definition_id, input_version, output_definition_id, output_version, properties, aside, updated_by)
        SELECT w.id, wf.id, ${stepId}, m.user_id, ${draft.input?.id ?? null}, ${draft.input?.version ?? null}, ${draft.output?.id ?? null}, ${draft.output?.version ?? null}, ${json(draft.properties)}, ${json(draft.aside)}, m.user_id
        FROM orbit.workflows wf JOIN orbit.workspaces w ON w.id = wf.workspace_id JOIN orbit.memberships m ON m.workspace_id = w.id
        WHERE wf.id = ${workflowId} AND w.id = ${workspaceId} AND m.user_id = ${actorId} AND ${tx.unsafe(SQL_MAY.editWorkflowDraft)}
        ON CONFLICT (workflow_id, step_id) DO NOTHING
        RETURNING id`
      if (!made) {
        const now = await readConfiguration(tx, workspaceId, workflowId, stepId, false)
        return now ? { ok: false, reason: 'stale', latest: now.revision, problems: [staleWords(null, now.revision)] } : { ok: false, reason: 'forbidden' }
      }
      return { ok: true, changed: true, configuration: await readView(tx, actor, workspaceId, workflowId, stepId, step) }
    }
    if (!current) return { ok: false, reason: 'invalid_base', problems: ['This step has no saved Mapping draft to start from.'] }
    if (base.basedOn > current.revision) return { ok: false, reason: 'invalid_base', problems: [`This step’s Mapping draft has no revision ${base.basedOn} to start from.`] }
    if (base.basedOn < current.revision) return { ok: false, reason: 'stale', latest: current.revision, problems: [staleWords(base.basedOn, current.revision)] }
    if (sameMappingDraft(draftOf(current), draft)) return { ok: true, changed: false, configuration: await readView(tx, actor, workspaceId, workflowId, stepId, step) }
    const [saved] = await tx<{ revision: number }[]>`
      UPDATE orbit.transform_configurations c
      SET revision = c.revision + 1, input_definition_id = ${draft.input?.id ?? null}, input_version = ${draft.input?.version ?? null},
        output_definition_id = ${draft.output?.id ?? null}, output_version = ${draft.output?.version ?? null},
        properties = ${json(draft.properties)}, aside = ${json(draft.aside)}, updated_by = m.user_id
      FROM orbit.workflows wf JOIN orbit.workspaces w ON w.id = wf.workspace_id JOIN orbit.memberships m ON m.workspace_id = w.id
      WHERE c.id = ${current.id} AND c.revision = ${base.basedOn} AND wf.id = c.workflow_id AND wf.workspace_id = c.workspace_id
        AND w.id = ${workspaceId} AND m.user_id = ${actorId} AND ${tx.unsafe(SQL_MAY.editWorkflowDraft)}
      RETURNING c.revision`
    if (!saved) return { ok: false, reason: 'forbidden' }
    return { ok: true, changed: true, configuration: await readView(tx, actor, workspaceId, workflowId, stepId, step) }
  })
}

/**
 * Applies the step's Mapping draft, revision `basedOn` exactly (a newer one saved meanwhile: 'stale').
 * The server assesses it itself, inside the transaction, against the step's own Transform version, and
 * applies only what it finds applicable: the Mapping for exactly the draft's contracts (made with its
 * first version when it's new), a new version only when its properties differ from its latest (order is
 * presentation), and the step pointed at that exact version. Earlier versions stay exactly as they
 * were. Nothing to apply (it's exactly what's applied) changes nothing and succeeds.
 *
 * What a Workflow does changes with it, so it's a save of the Workflow: the draft's revision advances
 * and its Save history keeps exactly what's applied now, in the same transaction (migration 028).
 */
export async function applyMapping(
  db: Db, actorId: string, workspaceId: string, workflowId: string, stepId: string, input: { basedOn?: unknown },
): Promise<ApplyMappingResult> {
  const base = parseBase(input.basedOn, false)
  if ('error' in base) return { ok: false, reason: 'invalid_base', problems: [base.error] }
  if (!isOrbitId(stepId)) return { ok: false, reason: 'step_not_found' }
  const basedOn = base.basedOn!
  return db.begin(async (tx): Promise<ApplyMappingResult> => {
    const actor = await lockStanding(tx, actorId, workspaceId)
    if (!actor) return { ok: false, reason: 'not_found' }
    const step = await readStep(tx, workspaceId, workflowId, stepId, 'update')
    if ('ok' in step) return step
    if (!mayEditWorkflowDraft(actor, step.createdBy)) return { ok: false, reason: 'forbidden' }
    const current = await readConfiguration(tx, workspaceId, workflowId, stepId, true)
    if (!current) return { ok: false, reason: 'invalid_base', problems: ['This step has no saved Mapping draft to apply.'] }
    if (basedOn > current.revision) return { ok: false, reason: 'invalid_base', problems: [`This step’s Mapping draft has no revision ${basedOn}.`] }
    if (basedOn < current.revision) return { ok: false, reason: 'stale', latest: current.revision, problems: [staleWords(basedOn, current.revision)] }

    // The server's own assessment, in this transaction, of exactly what's saved: never a client's.
    const view = await readView(tx, actor, workspaceId, workflowId, stepId, step)
    const { assessment } = view
    if (assessment.state === 'unchanged') return { ok: true, changed: false, configuration: view }
    if (!mayApply(assessment) || !assessment.plan) {
      return { ok: false, reason: 'not_applicable', assessment, problems: assessment.problems.map((p) => p.words) }
    }
    const plan = assessment.plan
    const draft = draftOf(current)
    // Exactly the contracts assessed: anything else is a programming error, never a quiet substitution.
    if (!draft.input || !draft.output || draft.input.id !== plan.input.id || draft.input.version !== plan.input.version
      || draft.output.id !== plan.output.id || draft.output.version !== plan.output.version) {
      throw new Error('Apply reached contracts other than the ones assessed')
    }
    const may = tx.unsafe(SQL_MAY.editWorkflowDraft)
    let mappingId = view.mappings.find((m) => m.input.id === plan.input.id && m.input.version === plan.input.version && m.output.id === plan.output.id && m.output.version === plan.output.version)?.id
    if (!mappingId) {
      const [made] = await tx<{ id: string }[]>`
        INSERT INTO orbit.mappings (workspace_id, configuration_id, input_definition_id, input_version, output_definition_id, output_version, created_by)
        SELECT c.workspace_id, c.id, ${plan.input.id}, ${plan.input.version}, ${plan.output.id}, ${plan.output.version}, m.user_id
        FROM orbit.transform_configurations c
        JOIN orbit.workflows wf ON wf.id = c.workflow_id AND wf.workspace_id = c.workspace_id
        JOIN orbit.workspaces w ON w.id = wf.workspace_id JOIN orbit.memberships m ON m.workspace_id = w.id
        WHERE c.id = ${current.id} AND w.id = ${workspaceId} AND m.user_id = ${actorId} AND ${may}
        RETURNING id`
      if (!made) return { ok: false, reason: 'forbidden' }
      mappingId = made.id
    }
    if (plan.createsVersion) {
      const [made] = await tx<{ version: number }[]>`
        INSERT INTO orbit.mapping_versions (mapping_id, workspace_id, version, feature_id, feature_version, properties, applied_by)
        SELECT mp.id, mp.workspace_id, ${plan.version}, ${step.implementation.feature.id}, ${step.implementation.feature.version}, ${tx.json(JSON.parse(JSON.stringify(draft.properties)))}, m.user_id
        FROM orbit.mappings mp
        JOIN orbit.transform_configurations c ON c.id = mp.configuration_id AND c.workspace_id = mp.workspace_id
        JOIN orbit.workflows wf ON wf.id = c.workflow_id AND wf.workspace_id = c.workspace_id
        JOIN orbit.workspaces w ON w.id = wf.workspace_id JOIN orbit.memberships m ON m.workspace_id = w.id
        WHERE mp.id = ${mappingId} AND w.id = ${workspaceId} AND m.user_id = ${actorId} AND ${may}
        RETURNING version`
      if (!made) return { ok: false, reason: 'forbidden' }
    }
    const [pointed] = await tx<{ id: string }[]>`
      UPDATE orbit.transform_configurations c SET applied_mapping_id = ${mappingId}, applied_version = ${plan.version}
      FROM orbit.workflows wf JOIN orbit.workspaces w ON w.id = wf.workspace_id JOIN orbit.memberships m ON m.workspace_id = w.id
      WHERE c.id = ${current.id} AND c.revision = ${basedOn} AND wf.id = c.workflow_id AND wf.workspace_id = c.workspace_id
        AND w.id = ${workspaceId} AND m.user_id = ${actorId} AND ${may}
      RETURNING c.id`
    if (!pointed) return { ok: false, reason: 'forbidden' }
    const [advanced] = await tx<{ revision: number }[]>`
      UPDATE orbit.workflow_drafts d SET revision = d.revision + 1, updated_by = m.user_id
      FROM orbit.workflows wf JOIN orbit.workspaces w ON w.id = wf.workspace_id JOIN orbit.memberships m ON m.workspace_id = w.id
      WHERE d.workflow_id = ${workflowId} AND wf.id = d.workflow_id AND wf.workspace_id = d.workspace_id
        AND w.id = ${workspaceId} AND m.user_id = ${actorId} AND ${may}
      RETURNING d.revision`
    // (Everything above is already written: only undoing it all would do, and it was allowed a statement ago.)
    if (!advanced) throw new Error('Apply couldn’t be kept in the Workflow’s Save history')
    await keepSave(tx, workspaceId, workflowId)
    return { ok: true, changed: true, configuration: await readView(tx, actor, workspaceId, workflowId, stepId, step) }
  })
}
