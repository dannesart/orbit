// A workspace where Test case suggestions wait (for test/attention.test.ts and the HTTP suite), made through
// Orbit's own domain functions as orbit_app: an owner, a steward, a Workflow's maker (a member), another member and
// an outsider, each with a live Claude connection given access here; Person v1; two Workflows starting with it,
// "Welcome" made by the maker and "Badges" made by the owner; Suggest Test cases permitted.
import { randomUUID } from 'node:crypto'
import { createConnection } from '../server/assistant/connections'
import { setName, upsertAccount } from '../server/utils/accounts'
import { allowWorkspace, setAssistantPolicy } from '../server/utils/assistant-authority'
import type { Db } from '../server/utils/db'
import { createDefinition } from '../server/utils/definitions'
import { suggestTestCase } from '../server/utils/testCaseSuggestions'
import { createWorkflow, saveWorkflowDraft } from '../server/utils/workflows'
import { createWorkspace } from '../server/utils/workspaces'
import { WORKSPACE_ACCESS_TERMS } from '../shared/features/assistantAccess'

export const ISSUER = 'https://orbi-t.netlify.app'
const CLAUDE = 'https://claude.ai/oauth/mcp-oauth-client-metadata'

export type Person = { id: string; connectionId: string; who: { issuer: string; grantId: string; userId: string } }

export async function attentionWorld(db: Db, name = 'Place') {
  const person = async (label: string): Promise<Person> => {
    const tag = `${label}-${randomUUID().slice(0, 8)}`
    const account = await upsertAccount(db, tag, `${tag}@x.test`)
    await setName(db, account.id, label)
    const grantId = `grant-${randomUUID()}`
    const connectionId = await db.begin((tx) => createConnection(tx, { userId: account.id, issuer: ISSUER, clientId: CLAUDE, clientHost: 'claude.ai', grantId, scope: 'orbit:connect' }))
    return { id: account.id, connectionId, who: { issuer: ISSUER, grantId, userId: account.id } }
  }
  const [owner, steward, maker, member, outsider] = [await person('Olive'), await person('Sam'), await person('Mia'), await person('Oscar'), await person('Stan')]
  const ws = (await createWorkspace(db, owner.id, name)).id
  await db`INSERT INTO orbit.memberships (user_id, workspace_id, role) VALUES (${steward.id}, ${ws}, 'admin'), (${maker.id}, ${ws}, 'member'), (${member.id}, ${ws}, 'member')`
  const made = await createDefinition(db, owner.id, ws, 'Person', [{ name: 'firstName', type: 'string' }])
  if (!made.ok) throw new Error(JSON.stringify(made))
  const definition = { id: made.definition.id, version: 1 }
  const workflow = async (by: Person, wfName: string) => {
    const wf = await createWorkflow(db, by.id, ws, { name: wfName })
    if (!wf.ok) throw new Error(JSON.stringify(wf))
    const saved = await saveWorkflowDraft(db, by.id, ws, wf.workflow.id, { basedOn: 1, name: wfName, description: '', graph: { steps: [{ id: randomUUID(), kind: 'input', position: { x: 0, y: 0 }, definition }], connections: [] } })
    if (!saved.ok) throw new Error(JSON.stringify(saved))
    return wf.workflow.id
  }
  const welcome = await workflow(maker, 'Welcome')
  const badges = await workflow(owner, 'Badges')
  if (!(await setAssistantPolicy(db, owner.id, ws, 'suggest_test_cases', true)).ok) throw new Error('policy')
  for (const p of [owner, steward, maker, member]) {
    if (!(await allowWorkspace(db, p.id, p.connectionId, ws, ISSUER, WORKSPACE_ACCESS_TERMS)).ok) throw new Error('access')
  }
  /** One suggestion by `p`'s assistant in Workflow `wf`, named `testName`; its id. */
  const suggest = async (p: Person, wf: string, testName: string) => {
    const result = await suggestTestCase(db, p.who, ws, wf, { name: testName, input: { definition, value: { firstName: 'Ada' } }, expectation: { kind: 'succeeds' } })
    if (!result.ok) throw new Error(JSON.stringify(result))
    return result.suggestion.id
  }
  return { ws, owner, steward, maker, member, outsider, definition, welcome, badges, suggest }
}
