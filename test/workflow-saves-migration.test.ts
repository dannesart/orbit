// Migration 028 on a database at 027 with Workflows, applied Mappings and runs, as the shared one is: each
// Draft's present content becomes the start of its history, truthfully unsigned; nothing that was there
// changes; recorded runs stay as they are, tied to no save; and everything works from there.
import { readFileSync } from 'node:fs'
import { randomUUID } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import { migrate } from '../server/db/migrate'
import { setName, upsertAccount } from '../server/utils/accounts'
import { createDefinition } from '../server/utils/definitions'
import { getExecution, startExecution } from '../server/utils/executions'
import { applyMapping, saveMappingDraft } from '../server/utils/mappings'
import { listWorkflowSaves } from '../server/utils/workflowSaves'
import { createWorkflow, saveWorkflowDraft } from '../server/utils/workflows'
import { createWorkspace } from '../server/utils/workspaces'
import type { WorkflowGraph } from '../shared/features/workflowGraph'
import { removeStandIn, standInForSaveHistory } from './before-save-history'
import { startTestDatabase } from './db'

describe('Migration 028: Save history starts', () => {
  it('keeps each Draft as it is now, changes nothing that was there, and goes on from it', async () => {
    const old = await startTestDatabase({ upTo: '027_knowledge_suggestions.sql' })
    try {
      const db = old.sql
      await standInForSaveHistory(db)
      const olive = await upsertAccount(db, 'auth-olive', 'olive@example.com')
      await setName(db, olive.id, 'Olive')
      const ws = (await createWorkspace(db, olive.id, 'Place')).id
      const define = async (name: string, fields: unknown) => {
        const r = await createDefinition(db, olive.id, ws, name, fields)
        if (!r.ok) throw new Error('not defined')
        return { id: r.definition.id, version: 1 }
      }
      const person = await define('Person', [{ name: 'firstName', type: 'string' }, { name: 'lastName', type: 'string' }])
      const badge = await define('Badge', [{ name: 'label', type: 'string' }])
      const make = async (name: string) => {
        const r = await createWorkflow(db, olive.id, ws, { name })
        if (!r.ok) throw new Error('not made')
        return r.workflow
      }
      const made = await make('Badges')
      await make('Untouched')
      const [start, transform] = [made.draft.graph.steps[0]!.id, randomUUID()]
      const graph = {
        steps: [
          { id: start, kind: 'input', position: { x: 0, y: 0 }, definition: person, sample: { firstName: 'Sampled' } },
          { id: transform, kind: 'feature', feature: { id: 'orbit.transform', version: 1 }, position: { x: 300, y: 0 } },
        ],
        connections: [{ source: start, target: transform }],
      } as WorkflowGraph
      expect((await saveWorkflowDraft(db, olive.id, ws, made.id, { basedOn: 1, name: 'Badges', description: 'For visitors', graph })).ok).toBe(true)
      const apply = async (basedOn: number | null, name: string) => {
        const saved = await saveMappingDraft(db, olive.id, ws, made.id, transform, { basedOn, input: person, output: badge, properties: [{ name: 'label', source: { kind: 'property', name } }], aside: [] })
        if (!saved.ok || !(await applyMapping(db, olive.id, ws, made.id, transform, { basedOn: saved.configuration.draft!.revision })).ok) throw new Error('not applied')
      }
      const run = async () => {
        const r = await startExecution(db, olive.id, ws, made.id, { definition: person, value: { firstName: 'Ada', lastName: 'Lovelace' }, source: 'manual' })
        if (!r.ok) throw new Error(JSON.stringify(r))
        return r.execution
      }
      await apply(null, 'firstName')
      const first = await run()
      await apply(1, 'lastName')
      // As before this migration, applying left the revision alone: another composition ran under the same number.
      await db`INSERT INTO orbit.executions (workspace_id, workflow_id, workflow_revision, workflow_name, started_by, outcome, composition, steps)
        SELECT workspace_id, workflow_id, workflow_revision, workflow_name, started_by, outcome,
          jsonb_set(composition, '{1,mapping,version}', '2'), steps FROM orbit.executions WHERE id = ${first.id}`
      await removeStandIn(db, readFileSync('server/db/migrations/012_workflows.sql', 'utf8'))

      const facts = async () => {
        const tables = (await db<{ t: string }[]>`SELECT c.relname AS t FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
          WHERE n.nspname = 'orbit' AND c.relkind = 'r' AND c.relname NOT IN ('schema_migrations', 'workflow_saves') ORDER BY 1`).map((r) => r.t)
        const rows: Record<string, unknown> = {}
        // (Without the columns it adds: what was there, exactly as it was.)
        for (const t of tables) {
          const added = t === 'workflow_drafts' ? `- 'id' - 'design_revision'` : ['executions', 'test_runs'].includes(t) ? `- 'save_id'` : ''
          rows[t] = (await db.unsafe(`SELECT (to_jsonb(x) ${added})::text AS r FROM orbit.${t} x ORDER BY 1`)).map((r) => r.r)
        }
        return rows
      }
      const before = await facts()
      expect(await migrate(db, { upTo: '028_workflow_saves.sql' })).toEqual(['028_workflow_saves.sql'])
      expect(await migrate(db, { upTo: '028_workflow_saves.sql' })).toEqual([])
      expect(await facts()).toEqual(before)

      // One checkpoint for each Draft: as it is now, with what's applied now, and nobody's.
      const saves = await db<{ name: string; description: string; graph: WorkflowGraph; mappings: unknown; saved_by: null; comment: null; ties: boolean }[]>`
        SELECT s.name, s.description, s.graph, s.mappings, s.saved_by, s.comment, (d.id = s.draft_id AND d.revision = s.draft_revision AND d.design_revision = d.revision) AS ties
        FROM orbit.workflow_saves s JOIN orbit.workflow_drafts d ON d.workflow_id = s.workflow_id ORDER BY s.name`
      expect(saves).toHaveLength(2)
      expect(saves[0]).toMatchObject({ name: 'Badges', description: 'For visitors', mappings: [{ stepId: transform, version: 2 }], saved_by: null, comment: null, ties: true })
      expect(JSON.stringify(saves)).not.toContain('Sampled')
      expect(saves[1]).toMatchObject({ name: 'Untouched', mappings: [], saved_by: null, ties: true })
      expect((await listWorkflowSaves(db, olive.id, ws, made.id))!.saves).toMatchObject([{ activity: 'History starts here', savedBy: null, comment: null }])

      // Runs from before are of no save it knows of: one number, two compositions, and it doesn't guess.
      const runs = await db<{ id: string; save_id: null; n: number }[]>`SELECT id, save_id, workflow_revision AS n FROM orbit.executions`
      expect(runs.map((r) => r.save_id)).toEqual([null, null])
      expect(new Set(runs.map((r) => r.n)).size).toBe(1)
      expect(await getExecution(db, olive.id, ws, first.id)).toMatchObject({ save: null, run: [{}, { mapping: { version: 1 } }] })

      // And from here on, everything is kept and tied.
      const after = await run()
      await apply(2, 'firstName')
      const later = (await listWorkflowSaves(db, olive.id, ws, made.id))!.saves
      expect(later.map((s) => s.activity)).toEqual(['Applied Mapping v3 to Transform', 'History starts here'])
      expect(after.save!.id).toBe(later[1]!.id)
      expect((await run()).save!.id).toBe(later[0]!.id)
    } finally {
      await old.close()
    }
  }, 60_000)
})
