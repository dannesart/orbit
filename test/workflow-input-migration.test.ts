// Migration 022 (M9.2): every Workflow draft that starts with Example data starts with the Input it has
// become, exactly as Orbit's model turns it (inputFromExample): the same identity, place and
// connections; its Definition version; its values as the sample. Each changed draft moves to its next
// revision, so a save from before is refused as stale. Nothing else changes: recorded runs (Example
// data's included), Mappings, and every other table. Run on a database at 021, as the shared one is.
import { randomUUID } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import { migrate } from '../server/db/migrate'
import { setName, upsertAccount } from '../server/utils/accounts'
import { createDefinition } from '../server/utils/definitions'
import { getExecution } from '../server/utils/executions'
import { applyMapping, saveMappingDraft } from '../server/utils/mappings'
import { createWorkflow, saveWorkflowDraft } from '../server/utils/workflows'
import { createWorkspace } from '../server/utils/workspaces'
import { type WorkflowGraph, withInput } from '../shared/features/workflowGraph'
import { standInForSaveHistory } from './before-save-history'
import { startTestDatabase } from './db'

describe('Migration 022: Example data becomes the Input', () => {
  it('turns each Example data step into its Input exactly, moves only those drafts on, and changes nothing else', async () => {
    const old = await startTestDatabase({ upTo: '021_knowledge_appearance.sql' })
    try {
      const db = old.sql
      await standInForSaveHistory(db)
      const account = await upsertAccount(db, 'auth-olive', 'olive@example.com')
      await setName(db, account.id, 'Olive')
      const ws = (await createWorkspace(db, account.id, 'Place')).id
      const defined = await createDefinition(db, account.id, ws, 'Person', [
        { name: 'name', type: 'string' }, { name: 'age', type: 'number', optional: true },
        { name: 'home', type: 'object', optional: true, fields: [{ name: 'city', type: 'string' }] },
      ])
      const badge = await createDefinition(db, account.id, ws, 'Badge', [{ name: 'label', type: 'string' }])
      if (!defined.ok || !badge.ok) throw new Error('not defined')
      const person = { id: defined.definition.id, version: 1 }
      const at = (x: number) => ({ x, y: 0 })

      // Drafts as Workflows were saved before the Input: Example data with values (nested and as typed),
      // with none, unconfigured, and a Workflow already starting with an Input (untouched).
      const saved: Record<string, { id: string; graph: WorkflowGraph; revision: number }> = {}
      // Written as the previous release wrote them: this release's save keeps Example data as its Input.
      const save = async (key: string, graph: WorkflowGraph) => {
        const made = await createWorkflow(db, account.id, ws, { name: key })
        if (!made.ok) throw new Error('not made')
        const [r] = await db<{ revision: number }[]>`UPDATE orbit.workflow_drafts SET graph = ${db.json(graph as never)}, revision = revision + 1 WHERE workflow_id = ${made.workflow.id} RETURNING revision`
        saved[key] = { id: made.workflow.id, graph, revision: r!.revision }
      }
      const [a, t, c] = [randomUUID(), randomUUID(), randomUUID()]
      await save('values', {
        steps: [
          { id: t, kind: 'feature', feature: { id: 'orbit.transform', version: 1 }, position: at(300) },
          { id: a, kind: 'example', position: { x: -40, y: 12 }, example: { definition: person, values: { name: 'Ada', age: '36a', home: { city: 'London' } } } },
          { id: c, kind: 'feature', feature: { id: 'orbit.console', version: 1 }, position: at(600) },
        ],
        connections: [{ source: a, target: t }, { source: t, target: c }],
      })
      await save('none', { steps: [{ id: randomUUID(), kind: 'example', position: at(0), example: { definition: person, values: {} } }], connections: [] })
      await save('unconfigured', { steps: [{ id: randomUUID(), kind: 'example', position: at(0) }], connections: [] })
      await save('input', { steps: [{ id: randomUUID(), kind: 'input', position: at(0), definition: person, sample: { name: 'Sam' } }], connections: [] })
      // A Transform step's applied Mapping (keyed by its step) and a run recorded from Example data.
      const mapping = await saveMappingDraft(db, account.id, ws, saved.values!.id, t, { basedOn: null, input: person, output: { id: badge.definition.id, version: 1 }, properties: [{ name: 'label', source: { kind: 'property', name: 'name' } }], aside: [] })
      if (!mapping.ok) throw new Error(JSON.stringify(mapping))
      expect((await applyMapping(db, account.id, ws, saved.values!.id, t, { basedOn: mapping.configuration.draft!.revision })).ok).toBe(true)
      const [run] = await db<{ id: string }[]>`INSERT INTO orbit.executions (workspace_id, workflow_id, workflow_revision, workflow_name, started_by, outcome, composition, steps)
        VALUES (${ws}, ${saved.values!.id}, 2, 'values', ${account.id}, 'succeeded',
          ${db.json([{ id: a, kind: 'example', title: 'Example data', example: person }] as never)},
          ${db.json([{ stepId: a, outcome: { kind: 'succeeded' }, output: person, present: [['name']] }] as never)}) RETURNING id`

      const tables = async () => {
        const names = (await db<{ t: string }[]>`SELECT c.relname AS t FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace WHERE n.nspname = 'orbit' AND c.relkind = 'r' AND c.relname NOT IN ('schema_migrations', 'workflow_drafts') ORDER BY 1`).map((r) => r.t)
        const rows: Record<string, unknown> = {}
        for (const name of names) rows[name] = (await db.unsafe(`SELECT to_jsonb(x)::text AS r FROM orbit.${name} x ORDER BY 1`)).map((r) => r.r)
        return rows
      }
      const drafts = async () => Object.fromEntries((await db<{ id: string; revision: number; graph: WorkflowGraph; name: string; updatedBy: string }[]>`
        SELECT workflow_id AS id, revision, graph, name, updated_by AS "updatedBy" FROM orbit.workflow_drafts`).map((d) => [d.name, d]))
      const before = { tables: await tables(), drafts: await drafts() }

      expect(await migrate(db, { upTo: '022_workflow_input.sql' })).toEqual(['022_workflow_input.sql'])
      const after = await drafts()

      // Exactly what Orbit's model makes of each, and only those with Example data move on a revision.
      for (const key of ['values', 'none', 'unconfigured']) {
        expect(after[key]!.graph, key).toEqual(withInput(saved[key]!.graph))
        expect(after[key]!.revision, key).toBe(before.drafts[key]!.revision + 1)
        expect(after[key]!.updatedBy).toBe(before.drafts[key]!.updatedBy)
      }
      expect(after.values!.graph.steps[1]).toEqual({ id: a, kind: 'input', position: { x: -40, y: 12 }, definition: person, sample: { name: 'Ada', age: '36a', home: { city: 'London' } } })
      expect(after.values!.graph.connections).toEqual(saved.values!.graph.connections)
      expect(after.none!.graph.steps[0]).not.toHaveProperty('sample')
      expect(after.unconfigured!.graph.steps[0]).toEqual({ id: saved.unconfigured!.graph.steps[0]!.id, kind: 'input', position: at(0) })
      expect(after.input).toEqual(before.drafts.input)
      expect(Object.values(after).every((d) => !JSON.stringify(d.graph).includes('"example"'))).toBe(true)

      // Nothing else changed: runs (Example data's, readable as recorded), Mappings, everything.
      expect(await tables()).toEqual(before.tables)
      expect((await getExecution(db, account.id, ws, run!.id))!.run[0]).toMatchObject({ kind: 'example', title: 'Example data', example: person })

      // A save from before the change is stale: refused, never written over it.
      const stale = await saveWorkflowDraft(db, account.id, ws, saved.values!.id, { basedOn: saved.values!.revision, name: 'values', description: '', graph: saved.values!.graph })
      expect(stale).toMatchObject({ ok: false, reason: 'stale', latest: saved.values!.revision + 2 }) // (Applying its Mapping was one; the migration, the other.)

      // Applied once: again, nothing happens.
      expect(await migrate(db, { upTo: '022_workflow_input.sql' })).toEqual([])
      expect(await drafts()).toEqual(after)
    } finally {
      await old.close()
    }
  }, 60_000)
})
