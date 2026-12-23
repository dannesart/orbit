// The assistant's suggestion tool (Mission 10.2): suggest_test_case, under Suggest Test cases. It prepares one
// Test case for a Workflow, for the person the assistant acts for to review in Orbit: a suggestion, never a
// Test case. Nothing joins a Test suite, runs or is judged until that person adds it there themselves, in
// Orbit's own Test case editor. Authority is decided at every call, in the transaction that makes it
// (server/utils/testCaseSuggestions.ts): the person's workspace access, including Test case suggestions (its
// consent record), the workspace's policy, and the person's own authority to write that Workflow's Test
// cases. Nothing relies on the assistant asking its person first: Orbit decides every call itself.
//
// Safe to retry: the same suggestion sent again answers with the one already waiting. Access evidence, as
// for every tool: one content-free log line per call.
import { type McpServer } from '@modelcontextprotocol/server'
import { z } from 'zod'
import type { Db } from '../utils/db'
import { SUGGESTIONS_WAITING_MAX, SUGGESTION_MAX_BYTES, suggestTestCase } from '../utils/testCaseSuggestions'
import { isOrbitId } from '../utils/workspaces'
import { type AssistantPrincipal, evidence, notAvailable, ok, refused } from './tools'

const CAPABILITY = 'suggest_test_cases' as const
const KIB = SUGGESTION_MAX_BYTES / 1024

/** What every assistant connected to Orbit is told about suggesting Test cases, once, up front. */
export const SUGGESTION_INSTRUCTIONS = `In a workspace where list_workspaces gives you suggest_test_cases, you may prepare Test cases for a Workflow with suggest_test_case, one per call, for the person you act for to review in Orbit.
- A suggestion is not a Test case. It isn't in the Workflow's Test suite, it can't run, and nothing about it has been tested until the person adds it to the suite themselves; they may change it or dismiss it. Say so, and give them its review link.
- A Test case states what it tests (its name), what it gives the Workflow (an exact Definition version of the workspace's own, and a Value) and what should happen (success, or a refusal for named reasons or for size). Usually it gives the Definition version the Workflow's Input starts with (get_workflow), whose structure get_definition_version shows. Read the suite first (get_test_suite) and don't suggest what it already covers.
- Use illustrative Values only: made up for the test, never real or personal information. Once the person adds a suggestion, its Values are kept in every revision and visible to everyone in the workspace.
- At most ${SUGGESTIONS_WAITING_MAX} suggestions wait for the person in one Workflow, each at most ${KIB} KiB. Sending the same suggestion again makes nothing new: it answers with the one already waiting.`

const SuggestOut = z.object({
  suggestionId: z.string(),
  name: z.string(),
  alreadyWaiting: z.boolean().describe('an identical suggestion was already waiting: this is it, and nothing new was made'),
  waitingInWorkflow: z.number().int().describe(`how many of your person's suggestions now wait in this Workflow (at most ${SUGGESTIONS_WAITING_MAX})`),
  reviewAt: z.string().describe('where your person reviews it in Orbit: give them this link'),
  status: z.string(),
})

/** Registers suggest_test_case on `server`, for the assistant `who` (one MCP request). */
export function registerSuggestionTools(server: McpServer, db: Db, who: AssistantPrincipal) {
  const NOT_AVAILABLE = notAvailable(CAPABILITY)
  server.registerTool('suggest_test_case', {
    title: 'Suggest a Test case',
    description: `Prepares one Test case for a Workflow as a suggestion for the person you act for, who reviews it in Orbit and decides whether to add it to the Workflow's Test suite (they may change it first, or dismiss it). It is not added, run or tested by this. Its name says what it tests (1-64 characters); given names an exact Definition version of this workspace's and an illustrative Value (never real or personal information); expectation says what should happen. Returns its suggestionId and the link where your person reviews it. At most ${SUGGESTIONS_WAITING_MAX} wait per Workflow, each at most ${KIB} KiB; the same suggestion sent again answers with the one already waiting.`,
    inputSchema: z.object({
      workspaceId: z.string().describe('a workspaceId from list_workspaces with suggest_test_cases'),
      workflowId: z.string().describe('the Workflow it challenges (list_workflows)'),
      name: z.string().describe('what we are testing: 1-64 characters, e.g. "A newcomer without a first name"'),
      given: z.object({
        definitionId: z.string().describe('an exact Definition version of this workspace’s: usually the one the Workflow’s Input starts with'),
        version: z.number().int(),
        value: z.unknown().describe('the Value it is given: any JSON (an object, usually; deliberately wrong ones test refusals). Illustrative only: never real or personal information'),
      }),
      expectation: z.record(z.string(), z.unknown()).describe('what should happen: {"kind":"succeeds"}; or {"kind":"refused","reason":"invalid_value","issues":[{"problem":"missing"|"unexpected"|"wrong_type"|"not_an_object","path":["property", ...]}, ...]} (1-50 reasons, each a problem at a place: a path of property names, none for not_an_object); or {"kind":"refused","reason":"too_large","limit":"text"|"properties"}'),
    }),
    outputSchema: SuggestOut,
    // It makes something (for the person to review), changes nothing else, and the same call twice makes it once.
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  }, async ({ workspaceId, workflowId, name, given, expectation }) => {
    if (!isOrbitId(workspaceId)) {
      evidence('suggest_test_case', CAPABILITY, who, null, 'invalid')
      return refused(NOT_AVAILABLE)
    }
    const result = await suggestTestCase(db, who, workspaceId, workflowId, {
      name,
      input: { definition: { id: given.definitionId, version: given.version }, value: given.value },
      expectation,
    })
    if (!result.ok) {
      evidence('suggest_test_case', CAPABILITY, who, workspaceId, result.reason === 'not_available' || result.reason === 'not_found' ? 'not_available' : 'invalid')
      switch (result.reason) {
        case 'not_available': return refused(NOT_AVAILABLE)
        case 'not_found': return refused('Not found, or the person you act for can’t write this Workflow’s Test cases, so you can’t suggest any. Use list_workflows to see its Workflows.')
        case 'invalid_test_case': return refused(`That can’t be a Test case: ${result.problems.join(' ')}`)
        case 'too_large': return refused(`That suggestion is larger than ${KIB} KiB. Suggest a smaller, illustrative Value.`)
        case 'too_many': return refused(`${result.waiting} suggestions already wait for your person in this Workflow, the most there can be. Ask them to review those in Orbit first.`)
      }
    }
    evidence('suggest_test_case', CAPABILITY, who, workspaceId, 'allowed')
    const reviewAt = `${who.issuer}/w/${workspaceId}/workflows/${workflowId}/tests/suggestions/${result.suggestion.id}`
    return ok({
      suggestionId: result.suggestion.id,
      name: result.suggestion.name,
      alreadyWaiting: result.alreadyWaiting,
      waitingInWorkflow: result.waiting,
      reviewAt,
      status: result.alreadyWaiting
        ? 'This suggestion was already waiting for your person; nothing new was made. It is not a Test case until they add it to the suite in Orbit.'
        : 'Waiting for your person to review in Orbit. It is not a Test case, and nothing has run, until they add it to the suite.',
    })
  })
}
