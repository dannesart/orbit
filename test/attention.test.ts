// Attention (Mission 11.1, docs/domain/attention.md): what's waiting for a person in the workspace they're in,
// derived afresh from Orbit's data (on its real migrations, PGlite, as orbit_app), and how the page keeps it:
// the newest question decides, answers never cross workspaces, and what isn't known is never "nothing".
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { nextTick, ref } from 'vue'
import { answerSuggestionCalls, callSuggestions, isThisPage, type SuggestionsCall } from '../app/attention/follow'
import { createAttention, RETURN_MERGE_MS, type AttentionEntry } from '../app/attention/store'
import { badgeText, bellLabel, homeSummary, itemKey, itemWords, knowledgeWaiting, panelSections, unknownWaiting, unknownWords, waitingTotal } from '../app/attention/words'
import { readAttention, type AttentionItem, type AttentionView } from '../server/utils/attention'
import { dismissTestCaseSuggestion, getTestCaseSuggestion, listTestCaseSuggestions } from '../server/utils/testCaseSuggestions'
import { createTestCase } from '../server/utils/testCases'
import { saveWorkflowDraft } from '../server/utils/workflows'
import { ISSUER, attentionWorld } from './attention-world'
import { startTestDatabase } from './db'

let db: Awaited<ReturnType<typeof startTestDatabase>>
beforeAll(async () => { db = await startTestDatabase({ asApp: true }) }, 60_000)
afterAll(async () => { await db?.close() })

/** What a row is about: its Workflow's name, or its document's title. */
const place = (i: AttentionItem) => (i.kind === 'test_case_suggestions' ? i.workflow.name : i.document.title)
const kinds = (view: AttentionView | null) => view?.items.map((i) => [place(i), i.count, i.kind === 'test_case_suggestions' ? i.canAdd : i.canSave])

describe('Attention: what waits for the person here', () => {
  it('is their own Test case suggestions only, by Workflow, newest first, in this workspace only', async () => {
    const w = await attentionWorld(db.sql)
    expect(await readAttention(db.sql, w.maker.id, w.ws, ISSUER)).toEqual({ workspaceId: w.ws, items: [], total: 0 }) // nothing yet: known, and empty
    await w.suggest(w.maker, w.welcome, 'One')
    await w.suggest(w.maker, w.welcome, 'Two')
    await w.suggest(w.steward, w.welcome, 'The steward’s') // someone else's: never counted for the maker
    await w.suggest(w.steward, w.badges, 'Later, elsewhere')
    const elsewhere = await attentionWorld(db.sql, 'Elsewhere') // another workspace's: never counted here
    await elsewhere.suggest(elsewhere.maker, elsewhere.welcome, 'Theirs')

    const maker = await readAttention(db.sql, w.maker.id, w.ws, ISSUER)
    expect(maker).toMatchObject({ workspaceId: w.ws, total: 2 })
    expect(maker!.items).toEqual([{ kind: 'test_case_suggestions', workflow: { id: w.welcome, name: 'Welcome' }, count: 2, latestAt: expect.any(String), canAdd: true }])
    expect(kinds(await readAttention(db.sql, w.steward.id, w.ws, ISSUER))).toEqual([['Badges', 1, true], ['Welcome', 1, true]]) // newest first
    expect(await readAttention(db.sql, w.member.id, w.ws, ISSUER)).toEqual({ workspaceId: w.ws, items: [], total: 0 })
    expect(JSON.stringify(maker)).not.toMatch(/One|Two|Ada|firstName/) // where and how many, never what they say
  })

  it('is for members only: anyone else is answered as if there were no such workspace', async () => {
    const w = await attentionWorld(db.sql)
    await w.suggest(w.maker, w.welcome, 'One')
    expect(await readAttention(db.sql, w.outsider.id, w.ws, ISSUER)).toBeNull()
    expect(await readAttention(db.sql, w.maker.id, 'not-an-id', ISSUER)).toBeNull()
    expect(await readAttention(db.sql, 'not-an-id', w.ws, ISSUER)).toBeNull()
    // Leaving takes their suggestions with them, and their Attention here with it.
    await db.sql`DELETE FROM orbit.memberships WHERE user_id = ${w.maker.id} AND workspace_id = ${w.ws}`
    expect(await readAttention(db.sql, w.maker.id, w.ws, ISSUER)).toBeNull()
  })

  it('stops counting a suggestion when it’s added to the suite or dismissed: never when it’s looked at', async () => {
    const w = await attentionWorld(db.sql)
    const first = await w.suggest(w.maker, w.welcome, 'First')
    const second = await w.suggest(w.maker, w.welcome, 'Second')
    // Looked at, as the suite and the review do: nothing changes.
    await listTestCaseSuggestions(db.sql, w.maker.id, w.ws, w.welcome)
    await getTestCaseSuggestion(db.sql, w.maker.id, w.ws, w.welcome, first)
    await readAttention(db.sql, w.maker.id, w.ws, ISSUER)
    expect((await readAttention(db.sql, w.maker.id, w.ws, ISSUER))!.total).toBe(2)
    // Dismissed: one fewer.
    expect(await dismissTestCaseSuggestion(db.sql, w.maker.id, w.ws, w.welcome, first)).toEqual({ ok: true })
    expect(kinds(await readAttention(db.sql, w.maker.id, w.ws, ISSUER))).toEqual([['Welcome', 1, true]])
    // Added to the suite: nothing left waiting.
    const added = await createTestCase(db.sql, w.maker.id, w.ws, w.welcome, { name: 'Second', input: { definition: w.definition, value: { firstName: 'Ada' } }, expectation: { kind: 'succeeds' }, suggestion: second })
    expect(added).toMatchObject({ ok: true })
    expect(await readAttention(db.sql, w.maker.id, w.ws, ISSUER)).toEqual({ workspaceId: w.ws, items: [], total: 0 })
  })

  it('counts suggestions the person can no longer add, as still theirs to open and dismiss', async () => {
    const w = await attentionWorld(db.sql)
    const id = await w.suggest(w.steward, w.welcome, 'Made as a steward') // the maker's Workflow: a steward may write its Test cases
    await db.sql`UPDATE orbit.memberships SET role = 'member' WHERE user_id = ${w.steward.id} AND workspace_id = ${w.ws}`
    expect(kinds(await readAttention(db.sql, w.steward.id, w.ws, ISSUER))).toEqual([['Welcome', 1, false]])
    expect((await getTestCaseSuggestion(db.sql, w.steward.id, w.ws, w.welcome, id))!.mayAdd).toBe(false) // as its own page says
    expect(await dismissTestCaseSuggestion(db.sql, w.steward.id, w.ws, w.welcome, id)).toEqual({ ok: true })
    expect((await readAttention(db.sql, w.steward.id, w.ws, ISSUER))!.total).toBe(0)
  })

  it('names each Workflow as it’s called now', async () => {
    const w = await attentionWorld(db.sql)
    await w.suggest(w.maker, w.welcome, 'One')
    const renamed = await saveWorkflowDraft(db.sql, w.maker.id, w.ws, w.welcome, { basedOn: 2, name: 'Welcome aboard', description: '', graph: { steps: [], connections: [] } })
    expect(renamed).toMatchObject({ ok: true })
    expect(kinds(await readAttention(db.sql, w.maker.id, w.ws, ISSUER))).toEqual([['Welcome aboard', 1, true]])
  })
})

// --- On the page: app/attention/store.ts ---

const view = (workspaceId: string, total = 0): AttentionView => ({
  workspaceId,
  total,
  items: total ? [{ kind: 'test_case_suggestions', workflow: { id: 'wf', name: 'Welcome' }, count: total, latestAt: '2026-12-23T10:00:00.000Z', canAdd: true }] : [],
})

/** A store whose answers the test gives, one question at a time, at a time the test sets. */
function harness() {
  const state: Record<string, AttentionEntry> = {}
  const asked: { workspaceId: string; answer: (v: AttentionView) => void; fail: () => void }[] = []
  let clock = 1_000_000
  const store = createAttention({
    state,
    now: () => clock,
    fetch: (workspaceId) => new Promise((resolve, reject) => asked.push({ workspaceId, answer: resolve, fail: () => reject(new Error('down')) })),
  })
  const settle = () => new Promise((r) => setTimeout(r, 0))
  return { state, store, asked, settle, later: (ms: number) => { clock += ms } }
}

describe('Attention on the page: honest, newest first, never across workspaces', () => {
  it('is unknown until answered, never shown as nothing waiting; a failure is unknown too', async () => {
    const h = harness()
    expect(h.store.entry('A')).toEqual({ status: 'loading', view: null })
    const asking = h.store.refresh('A', 'arrive')
    expect(h.store.entry('A').status).toBe('loading')
    h.asked[0]!.fail()
    await asking
    expect(h.store.entry('A')).toEqual({ status: 'failed', view: null })
    const again = h.store.refresh('A', 'retry')
    h.asked[1]!.answer(view('A', 0))
    await again
    expect(h.store.entry('A')).toEqual({ status: 'ready', view: view('A', 0) })
    // Known, then failing: unknown again, not the old count.
    const third = h.store.refresh('A', 'open')
    h.asked[2]!.fail()
    await third
    expect(h.store.entry('A').status).toBe('failed')
  })

  it('takes the newest question’s answer: one asked earlier, answering later, is dropped', async () => {
    const h = harness()
    const before = h.store.refresh('A', 'arrive') // asked before the person dismissed something...
    h.later(5_000)
    const after = h.store.refresh('A', 'resolved') // ...and after
    h.asked[1]!.answer(view('A', 1))
    await after
    expect(h.store.entry('A')).toMatchObject({ status: 'ready', view: { total: 1 } })
    h.asked[0]!.answer(view('A', 2)) // the earlier one arrives last: it saw the old count
    await before
    expect(h.store.entry('A')).toMatchObject({ status: 'ready', view: { total: 1 } })
  })

  it('never lets merging swallow an important question: only a return to the tab is merged, and only just after another', async () => {
    const h = harness()
    void h.store.refresh('A', 'arrive')
    for (const reason of ['open', 'resolved', 'retry', 'arrive'] as const) void h.store.refresh('A', reason) // all at once: each asked
    expect(h.asked).toHaveLength(5)
    void h.store.refresh('A', 'return') // focus and visibility, together, just after: answered by those
    void h.store.refresh('A', 'return')
    expect(h.asked).toHaveLength(5)
    h.later(RETURN_MERGE_MS)
    void h.store.refresh('A', 'return') // back later: asked
    expect(h.asked).toHaveLength(6)
    void h.store.refresh('A', 'resolved') // and resolving right after a return is still asked
    expect(h.asked).toHaveLength(7)
    h.asked.at(-1)!.answer(view('A', 0))
    await h.settle()
    expect(h.store.entry('A')).toMatchObject({ status: 'ready', view: { total: 0 } })
  })

  it('drops an answer no longer waited for (the server’s render moved on without it), until asked again', async () => {
    const h = harness()
    const slow = h.store.refresh('A', 'arrive')
    h.store.stopWaiting('A')
    h.asked[0]!.answer(view('A', 4))
    await slow
    expect(h.store.entry('A')).toEqual({ status: 'loading', view: null }) // as rendered: still checking
    const again = h.store.refresh('A', 'arrive') // the page asks again itself
    h.asked[1]!.answer(view('A', 4))
    await again
    expect(h.store.entry('A')).toMatchObject({ status: 'ready', view: { total: 4 } })
    h.store.stopWaiting('B') // nothing asked about B: nothing changes
    expect(h.store.entry('B').status).toBe('loading')
  })

  it('keeps each workspace’s answers to itself: switching never shows another’s, and a mislabelled answer is refused', async () => {
    const h = harness()
    const a = h.store.refresh('A', 'arrive') // the person moves on before A answers
    const b = h.store.refresh('B', 'arrive')
    h.asked[1]!.answer(view('B', 0))
    await b
    h.asked[0]!.answer(view('A', 3))
    await a
    expect(h.store.entry('B')).toMatchObject({ status: 'ready', view: { workspaceId: 'B', total: 0 } })
    expect(h.store.entry('A')).toMatchObject({ status: 'ready', view: { workspaceId: 'A', total: 3 } })
    // An answer that says it's about another workspace is never taken for this one.
    const wrong = h.store.refresh('B', 'open')
    h.asked[2]!.answer(view('A', 3))
    await wrong
    expect(h.store.entry('B').status).toBe('failed')
    // A question about B never stands in for A's: A's newest answer is still A's.
    expect(h.store.entry('A')).toMatchObject({ view: { workspaceId: 'A' } })
  })
})

// --- Words: app/attention/words.ts ---

describe('Attention’s words: the bell, the panel and Home', () => {
  it('caps the badge at 9+, with the exact count in the bell’s name, and never claims nothing when it doesn’t know', () => {
    expect([0, 1, 9, 10, 23].map(badgeText)).toEqual(['', '1', '9', '9+', '9+'])
    expect(bellLabel({ status: 'ready', view: view('A', 23) })).toBe('Waiting for you: 23')
    expect(bellLabel({ status: 'ready', view: view('A', 0) })).toBe('Waiting for you: nothing')
    expect(bellLabel({ status: 'loading', view: null })).toBe('Waiting for you: checking')
    expect(bellLabel({ status: 'failed', view: null })).toBe('Waiting for you: couldn’t check')
  })

  it('summarises on Home in a sentence, and leads each row to its suite with the suggestions opened', () => {
    expect(homeSummary(view('A', 1))).toBe('A Test case suggestion to review.')
    expect(homeSummary(view('A', 3))).toBe('3 Test case suggestions to review.')
    const v: AttentionView = {
      workspaceId: 'A', total: 3,
      items: [
        { kind: 'test_case_suggestions', workflow: { id: 'w1', name: 'Welcome' }, count: 2, latestAt: '2026-12-23T10:00:00.000Z', canAdd: true },
        { kind: 'test_case_suggestions', workflow: { id: 'w2', name: 'Badges' }, count: 1, latestAt: '2026-12-22T10:00:00.000Z', canAdd: false },
      ],
    }
    expect(panelSections(v).map((s) => [s.title, s.items.map(place)])).toEqual([['Test case suggestions', ['Welcome', 'Badges']]])
    expect(itemWords('A', v.items[0]!)).toEqual({ place: 'Welcome', count: '2', detail: null, to: '/w/A/workflows/w1/tests?suggestions=open', label: 'Welcome: 2 Test case suggestions' })
    expect(itemWords('A', v.items[1]!)).toMatchObject({ detail: 'You can no longer add it here: open it to dismiss it.', label: 'Badges: 1 Test case suggestion' })
    expect(itemWords('A', { ...v.items[1]!, count: 2 }).detail).toBe('You can no longer add these here: open them to dismiss them.')
  })
})

describe('Knowledge suggestions in Attention', () => {
  const one: AttentionItem = { kind: 'knowledge_suggestions', document: { id: 'd1', title: 'Principles' }, count: 1, latestAt: '2026-12-31T10:00:00.000Z', suggestionId: 's1', from: ['Claude'], canSave: true }
  const two: AttentionItem = { ...one, document: { id: 'd2', title: 'Heart' }, count: 2, suggestionId: 's2', from: ['ChatGPT', 'Claude'] }
  const tests: AttentionItem = { kind: 'test_case_suggestions', workflow: { id: 'd1', name: 'Welcome' }, count: 2, latestAt: '2026-12-23T10:00:00.000Z', canAdd: true }
  const answer = (...items: AttentionItem[]): AttentionView => ({ workspaceId: 'A', items, total: items.reduce((n, i) => n + i.count, 0) })

  it('have their own section, by document, each leading to its newest suggestion’s review', () => {
    expect(panelSections(answer(one, tests, two)).map((s) => [s.title, s.items.map(place)])).toEqual([['Knowledge suggestions', ['Principles', 'Heart']], ['Test case suggestions', ['Welcome']]])
    expect(itemWords('A', one)).toEqual({ place: 'Principles', count: '1', detail: 'From Claude', to: '/w/A/knowledge/d1/suggestions/s1', label: 'Principles: 1 Knowledge suggestion, from Claude' })
    expect(itemWords('A', two)).toEqual({ place: 'Heart', count: '2', detail: 'From ChatGPT and Claude', to: '/w/A/knowledge/d2/suggestions/s2', label: 'Heart: 2 Knowledge suggestions, from ChatGPT and Claude' })
    expect(itemWords('A', { ...one, canSave: false }).detail).toBe('From Claude. You can no longer save it here: open it to dismiss.')
    expect(new Set([one, two, tests].map(itemKey)).size).toBe(3) // a document and a Workflow are never taken for one another
  })

  it('are found again on their own document: suggestions counted, never another document’s, nor a Workflow’s', () => {
    const entry: AttentionEntry = { status: 'ready', view: answer(tests, one, two) }
    expect(knowledgeWaiting(entry, 'd1')).toEqual(one) // not the Workflow with the same id
    expect(knowledgeWaiting(entry, 'd2')).toMatchObject({ count: 2, suggestionId: 's2' })
    expect(knowledgeWaiting(entry, 'd3')).toBeNull()
    expect(knowledgeWaiting({ status: 'ready', view: answer() }, 'd1')).toBeNull()
    expect(knowledgeWaiting({ status: 'loading', view: null }, 'd1')).toBeNull() // not known: nothing is claimed
    expect(knowledgeWaiting({ status: 'failed', view: null }, 'd1')).toBeNull()
  })

  it('are summarised on Home on their own, and together with Test case suggestions as things waiting', () => {
    expect(homeSummary(answer(one))).toBe('A Knowledge suggestion to review.')
    expect(homeSummary(answer(one, two))).toBe('3 Knowledge suggestions to review.')
    expect(homeSummary(answer(one, tests))).toBe('3 things are waiting for you.')
    expect(unknownWaiting(answer(one, two, tests))).toBe(0)
  })
})

describe('A page older than the Orbit that answers it', () => {
  // As a page loaded before a release would be told of a kind that release brought: nothing it can name or lead to.
  const known: AttentionItem = { kind: 'test_case_suggestions', workflow: { id: 'w1', name: 'Welcome' }, count: 2, latestAt: '2026-12-23T10:00:00.000Z', canAdd: true }
  const stranger = { kind: 'a_later_kind', place: { id: 'p1' }, count: 3, latestAt: '2026-12-24T10:00:00.000Z' } as unknown as AttentionItem
  const answer = (items: AttentionItem[], total: number): AttentionView => ({ workspaceId: 'A', items, total })

  it('keeps what it knows, and says how much more waits, without breaking', () => {
    const v = answer([stranger, known], 5)
    expect(panelSections(v).map((s) => [s.title, s.items])).toEqual([['Test case suggestions', [known]]])
    expect([unknownWaiting(v), waitingTotal(v)]).toEqual([3, 5])
    expect(homeSummary(v)).toBe('5 things are waiting for you.')
    expect(unknownWords(3, true)).toBe('3 more things are waiting. Refresh Orbit to see them.')
    expect(unknownWords(1, true)).toBe('One more thing is waiting. Refresh Orbit to see it.')
  })

  it('never takes something it doesn’t know for nothing waiting, whatever shape it has', () => {
    const only = answer([stranger], 3)
    expect(panelSections(only)).toEqual([])
    expect(bellLabel({ status: 'ready', view: only })).toBe('Waiting for you: 3')
    expect(homeSummary(only)).toBe('3 things are waiting for you.')
    expect(unknownWords(3, false)).toBe('3 things are waiting. Refresh Orbit to see them.')
    expect(unknownWords(1, false)).toBe('Something is waiting. Refresh Orbit to see it.')
    // Not counted by the answer, or counted without being listed: something still waits.
    const bare = { kind: 'toString' } as unknown as AttentionItem
    expect(waitingTotal(answer([bare], 0))).toBe(1)
    expect(waitingTotal(answer([known], 6))).toBe(6)
    expect(homeSummary(answer([known], 6))).toBe('6 things are waiting for you.')
  })

  it('changes nothing for a page that knows every kind', () => {
    const v = answer([known], 2)
    expect([unknownWaiting(v), waitingTotal(v), homeSummary(v)]).toEqual([0, 2, '2 Test case suggestions to review.'])
    expect(waitingTotal(answer([], 0))).toBe(0)
  })
})

// --- Following a row: app/attention/follow.ts ---

describe('Following a row: to its suite, or, already there, its suggestions opened and read again', () => {
  const welcome: AttentionItem = { kind: 'test_case_suggestions', workflow: { id: 'w1', name: 'Welcome' }, count: 2, latestAt: '2026-12-23T10:00:00.000Z', canAdd: true }
  const badges: AttentionItem = { ...welcome, workflow: { id: 'w2', name: 'Badges' } }
  const to = (item: AttentionItem) => itemWords('A', item).to
  const source = (f: string) => readFileSync(join(__dirname, '..', f), 'utf8')

  it('knows when a row leads to the page already on screen, whatever its query says', () => {
    const suite = '/w/A/workflows/w1/tests'
    expect(isThisPage(suite, to(welcome))).toBe(true) // its suggestions closed: the link would only add ?suggestions=open
    expect(isThisPage(`${suite}?suggestions=open`, to(welcome))).toBe(true) // already open: the link goes nowhere at all
    expect(isThisPage(`${suite}/`, to(welcome))).toBe(true)
    expect(isThisPage(suite, to(badges))).toBe(false) // another Workflow's suite: the link moves
    expect(isThisPage(`${suite}/suggestions/s1`, to(welcome))).toBe(false) // one of its suggestions: the link leads back
    expect(isThisPage('/w/A', to(welcome))).toBe(false)
    expect(isThisPage('/w/B/workflows/w1/tests', to(welcome))).toBe(false)
  })

  it('opens and reads the suite on screen again at every call, the same call twice too, and never another Workflow’s', async () => {
    const call = ref<SuggestionsCall | null>(null)
    const answered: string[] = []
    const welcomeSuite = answerSuggestionCalls(call, () => 'w1', () => answered.push('Welcome'))
    const badgesSuite = answerSuggestionCalls(call, () => 'w2', () => answered.push('Badges'))
    callSuggestions(call, 'w1')
    await nextTick()
    callSuggestions(call, 'w1') // followed again from the same suite (?suggestions=open already in its address)
    await nextTick()
    expect(answered).toEqual(['Welcome', 'Welcome'])
    callSuggestions(call, 'w2')
    await nextTick()
    expect(answered).toEqual(['Welcome', 'Welcome', 'Badges'])
    welcomeSuite() // left: a suite no longer on screen answers nothing
    badgesSuite()
    callSuggestions(call, 'w1')
    await nextTick()
    expect(answered).toHaveLength(3)
  })

  it('is wired: a plain click on a row calls the suite on screen, which opens its suggestions and reads them again', () => {
    const bell = source('app/components/AttentionBell.vue')
    expect(bell).toContain('@click="follow($event, item)"')
    expect(bell).toContain('if (item.kind === \'test_case_suggestions\' && here && isThisPage(route.path, itemWords(props.workspaceId, item).to)) callSuggestions(suggestionsCall, item.workflow.id)')
    const suite = source('app/pages/w/[id]/workflows/[workflowId]/tests/index.vue').replace(/\r\n/g, '\n')
    expect(suite).toContain('answerSuggestionCalls(useSuggestionsCall(), () => id.value, () => {\n  showingSuggestions.value = true\n  void refreshSuggestions()\n})')
  })
})
