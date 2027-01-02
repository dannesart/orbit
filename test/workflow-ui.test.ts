// Workflows in the app, apart from their components (no DOM in this repo's tests): the Library
// (states, search, grid or list), making a Workflow (one request at a time, failures keep what was
// typed), the Designer's draft (saved versus unsaved, readiness, stale and failed saves keep every
// edit, loading the latest), protection when leaving or signing out, and what the Designer and the
// Library don't offer or claim.
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { emptyGraph, stepCount } from '../shared/features/workflows'
import type { WorkflowDetail, WorkflowLibrary } from '../server/utils/workflows'
import { createLeaveGuard } from '../app/definitions/leaving'
import { setSignOutCheck, signOutWith } from '../app/utils/signOut'
import { createDraftEditor } from '../app/workflows/draftEditor'
import { newWorkflowPath, searchWorkflows, workflowPath, workflowsPath, workflowsState, workflowsViewOf } from '../app/workflows/library'
import { createNewWorkflowForm } from '../app/workflows/newWorkflow'
import { CARD, STEP_CHOICES, type StepLook, committedMoves, placeNewStep, stepCard, stepLinks, unavailable } from '../app/workflows/steps'
import { mappingStanding } from '../app/mappings/standing'
import { type WorkflowGraph, WORKFLOW_STEPS_MAX, addStep, configureInput, connect, isStepId, moveSteps, removeStep } from '../shared/features/workflowGraph'

const at = '2026-12-06T10:00:00.000Z'
const DETAIL: WorkflowDetail = {
  id: 'wf1',
  createdAt: at,
  createdBy: { you: true, name: 'Alex' },
  draft: { id: 'd1', revision: 3, name: 'Welcome a new employee', description: 'From offer to first day.', graph: emptyGraph(), updatedAt: at },
  mayEdit: true,
}
const refusal = (status: number, data: Record<string, unknown> = {}) => Object.assign(new Error(String(status)), { statusCode: status, data: { data } })
function deferred<T>() {
  let resolve!: (value: T) => void
  let reject!: (error: unknown) => void
  const promise = new Promise<T>((res, rej) => { resolve = res; reject = rej })
  return { promise, resolve, reject }
}
const withDraft = (change: Partial<WorkflowDetail['draft']>, base = DETAIL): WorkflowDetail => ({ ...base, draft: { ...base.draft, ...change } })

describe('The Workflows Library', () => {
  const library = (names: [string, string][]): WorkflowLibrary => ({
    mayCreate: true,
    workflows: names.map(([name, description], i) => ({ id: `w${i}`, name, description, steps: 0, revision: 1, createdAt: at, updatedAt: at })),
  })

  it('is empty only when the server says so: loading and failure are never an empty Library', () => {
    expect(workflowsState(true, null, undefined)).toBe('loading')
    expect(workflowsState(false, new Error('503'), undefined)).toBe('failed')
    expect(workflowsState(false, null, undefined)).toBe('failed')
    expect(workflowsState(false, new Error('503'), library([['A', '']]))).toBe('failed')
    expect(workflowsState(false, null, library([]))).toBe('empty')
    expect(workflowsState(false, null, library([['A', '']]))).toBe('listed')
  })

  it('searches names and descriptions, ignoring case and surrounding spaces, keeping the Library’s order', () => {
    const { workflows } = library([['Welcome a new employee', 'From offer to first day.'], ['Close the month', ''], ['Offboarding', 'When someone leaves.']])
    expect(searchWorkflows(workflows, '  OFFER ').map((w) => w.name)).toEqual(['Welcome a new employee'])
    expect(searchWorkflows(workflows, 'o').map((w) => w.name)).toEqual(['Welcome a new employee', 'Close the month', 'Offboarding'])
    expect(searchWorkflows(workflows, 'leaves').map((w) => w.name)).toEqual(['Offboarding'])
    expect(searchWorkflows(workflows, 'zzz')).toEqual([])
    expect(searchWorkflows(workflows, '   ')).toHaveLength(3)
  })

  it('shows a grid unless a list was chosen in this browser, apart from the Definitions Library’s choice', () => {
    expect(workflowsViewOf('list')).toBe('list')
    for (const stored of ['grid', null, undefined, 'tiles', 1]) expect(workflowsViewOf(stored)).toBe('grid')
  })

  it('says what a Workflow is, truthfully: a draft, and how many steps it has', () => {
    expect([0, 1, 4].map(stepCount)).toEqual(['No steps', '1 step', '4 steps'])
    const page = readFileSync(join(__dirname, '../app/pages/w/[id]/workflows/index.vue'), 'utf8')
    expect(page).toContain('`Draft · ${stepCount(w.steps)}`')
    const template = page.slice(page.indexOf('<template>'))
    for (const invented of [/health/i, /success/i, /\bruns?\b/i, /publish/i, /last run/i]) expect(template).not.toMatch(invented)
  })

  it('has its places in the workspace', () => {
    expect(workflowsPath('ws')).toBe('/w/ws/workflows')
    expect(newWorkflowPath('ws')).toBe('/w/ws/workflows/new')
    expect(workflowPath('ws', 'wf1')).toBe('/w/ws/workflows/wf1')
  })
})

describe('Making a Workflow', () => {
  it('needs only a name: an untouched form shows no problems, and Create says what’s missing', async () => {
    const calls: unknown[] = []
    const form = createNewWorkflowForm({ create: async (r) => { calls.push(r); return DETAIL } })
    expect(form.shown.value).toEqual([])
    expect(form.dirty.value).toBe(false)
    expect(await form.submit()).toBeNull()
    expect(form.shown.value).toEqual(['Give it a name, such as Welcome a new employee.'])
    expect(calls).toEqual([])
    form.edit({ name: '  Welcome a new employee ', description: ' ' })
    expect(form.shown.value).toEqual([])
    expect(await form.submit()).toEqual(DETAIL)
    expect(calls).toEqual([{ name: 'Welcome a new employee', description: '' }])
  })

  it('sends once: pressing Create again while it’s with the server, or after it’s made, sends nothing', async () => {
    const answer = deferred<WorkflowDetail>()
    let calls = 0
    const form = createNewWorkflowForm({ create: () => { calls++; return answer.promise } })
    form.edit({ name: 'Once' })
    const first = form.submit()
    expect(form.saving.value).toBe(true)
    expect(await form.submit()).toBeNull()
    expect(await form.submit()).toBeNull()
    answer.resolve(DETAIL)
    expect(await first).toEqual(DETAIL)
    expect(await form.submit()).toBeNull()
    expect(calls).toBe(1)
    expect(form.dirty.value).toBe(false) // made: nothing left to lose
  })

  it('keeps everything typed when it fails or is refused, and says why', async () => {
    let fail: unknown = refusal(503)
    const form = createNewWorkflowForm({ create: async () => { throw fail } })
    form.edit({ name: 'Kept', description: 'Every word.' })
    expect(await form.submit()).toBeNull()
    expect(form.shown.value).toEqual(['That didn’t work, and nothing was made. Please try again.'])
    expect([form.name.value, form.description.value, form.dirty.value, form.saving.value]).toEqual(['Kept', 'Every word.', true, false])
    fail = refusal(422, { problems: ['Keep its name under 64 characters.'] })
    expect(await form.submit()).toBeNull()
    expect(form.shown.value).toEqual(['Keep its name under 64 characters.'])
    fail = refusal(401)
    await form.submit()
    expect(form.shown.value[0]).toContain('signed out')
    form.edit({ name: 'Kept!' })
    expect(form.shown.value).toEqual([]) // a change clears the refusal
  })

  it('is protected while there’s something typed, held while it’s with the server, and free once made', async () => {
    const answer = deferred<WorkflowDetail>()
    const form = createNewWorkflowForm({ create: () => answer.promise })
    const guard = createLeaveGuard(() => ({ dirty: form.dirty.value, saving: form.saving.value, saved: !!form.made.value }))
    expect(await guard.beforeLeave()).toBe(true)
    form.edit({ name: 'Half' })
    const leaving = guard.beforeLeave()
    expect(guard.asking.value).toBe(true)
    guard.answer(false)
    expect(await leaving).toBe(false)
    const creating = form.submit()
    expect(await guard.beforeLeave()).toBe(false)
    expect(guard.held.value).toBe(true)
    answer.resolve(DETAIL)
    await creating
    expect(await guard.beforeLeave()).toBe(true) // made: its Designer opens without asking
  })
})

describe('The Designer’s draft', () => {
  const editorWith = (save: (r: unknown) => Promise<{ changed: boolean; workflow: WorkflowDetail }>, saved = DETAIL) => createDraftEditor({ saved, save })

  it('starts as saved, with nothing to save', () => {
    const editor = editorWith(async () => { throw new Error('never') })
    expect([editor.status.value, editor.dirty.value, editor.ready.value, editor.shown.value]).toEqual(['saved', false, false, []])
  })

  it('tells unsaved edits from the draft as saved; changed back, there’s nothing to save', () => {
    const editor = editorWith(async () => { throw new Error('never') })
    editor.edit({ name: 'Welcome someone' })
    expect([editor.status.value, editor.dirty.value, editor.ready.value]).toEqual(['unsaved', true, true])
    editor.edit({ name: ' Welcome a new employee ' })
    expect([editor.status.value, editor.dirty.value, editor.ready.value]).toEqual(['saved', false, false])
    editor.edit({ description: 'Changed.' })
    editor.revert()
    expect(editor.dirty.value).toBe(false)
  })

  it('is never ready with a problem, and says it in the server’s words', () => {
    const editor = editorWith(async () => { throw new Error('never') })
    editor.edit({ name: '   ' })
    expect(editor.ready.value).toBe(false)
    expect(editor.shown.value).toEqual(['Give it a name, such as Welcome a new employee.'])
    editor.edit({ name: 'Fine', description: 'x'.repeat(281) })
    expect(editor.shown.value).toEqual(['Keep its description under 280 characters.'])
  })

  it('saves everything it holds, from the revision it started from: the graph exactly as saved', async () => {
    const sent: unknown[] = []
    const editor = editorWith(async (r) => { sent.push(r); return { changed: true, workflow: withDraft({ revision: 4, name: 'Welcome someone' }) } })
    editor.edit({ name: '  Welcome someone ' })
    const answer = await editor.submit()
    expect(sent).toEqual([{ basedOn: 3, name: 'Welcome someone', description: 'From offer to first day.', graph: { steps: [], connections: [] } }])
    expect(answer!.workflow.draft.revision).toBe(4)
    // What the server answered is what's saved now; nothing left unsaved.
    expect([editor.saved.value.draft.revision, editor.status.value, editor.ready.value]).toEqual([4, 'saved', false])
    expect(editor.request().basedOn).toBe(4)
  })

  it('sends a comment only with Save with comment, which there’s something to say about unless only the sample changed', async () => {
    const sent: unknown[] = []
    const PERSON = { id: '6f1d2c3b-4a59-4687-9a0b-1c2d3e4f5061', version: 1 }
    const input = (sample?: { name: string }) => ({ steps: [{ id: 'a1b2c3d4-0000-4000-8000-000000000001', kind: 'input' as const, position: { x: 0, y: 0 }, definition: PERSON, ...(sample ? { sample } : {}) }], connections: [] })
    const editor = createDraftEditor({ saved: withDraft({ graph: input() }), save: async (r) => { sent.push(r); return { changed: true, workflow: withDraft({ revision: 4, name: r.name, graph: r.graph }) } } })
    expect(editor.commentable.value).toBe(false) // nothing changed
    editor.edit({ graph: input({ name: 'Ada' }) })
    expect([editor.ready.value, editor.commentable.value]).toEqual([true, false])
    editor.edit({ name: 'Welcome someone' })
    expect(editor.commentable.value).toBe(true)
    await editor.submit('Shorter')
    expect(sent[0]).toMatchObject({ basedOn: 3, comment: 'Shorter' })
    editor.edit({ name: 'Again' })
    await editor.submit()
    expect(sent[1]).not.toHaveProperty('comment')
  })

  it('keeps edits made while a save is with the server, as unsaved changes to the revision it made', async () => {
    const answer = deferred<{ changed: boolean; workflow: WorkflowDetail }>()
    const editor = editorWith(() => answer.promise)
    editor.edit({ name: 'Sent' })
    const saving = editor.submit()
    editor.edit({ name: 'Sent, then more', description: 'Typed while saving.' })
    answer.resolve({ changed: true, workflow: withDraft({ revision: 4, name: 'Sent' }) })
    await saving
    expect([editor.saved.value.draft.revision, editor.saved.value.draft.name]).toEqual([4, 'Sent']) // what's saved: what was sent
    expect([editor.name.value, editor.description.value, editor.status.value, editor.ready.value]).toEqual(['Sent, then more', 'Typed while saving.', 'unsaved', true])
    expect(editor.request().basedOn).toBe(4) // the next save starts from the revision just made
  })

  it('takes what the server answered when nothing was edited while it answered (or an edit was undone)', async () => {
    const answer = deferred<{ changed: boolean; workflow: WorkflowDetail }>()
    const editor = editorWith(() => answer.promise)
    editor.edit({ name: '  Sent ' })
    const saving = editor.submit()
    editor.edit({ name: 'Briefly' })
    editor.edit({ name: '  Sent ' })
    answer.resolve({ changed: true, workflow: withDraft({ revision: 4, name: 'Sent' }) })
    await saving
    expect([editor.name.value, editor.status.value]).toEqual(['Sent', 'saved'])
  })

  it('keeps every edit when a save fails, and says nothing was saved', async () => {
    const editor = editorWith(async () => { throw refusal(503) })
    editor.edit({ name: 'Mine', description: 'All of it.' })
    expect(await editor.submit()).toBeNull()
    expect([editor.name.value, editor.description.value, editor.status.value, editor.ready.value]).toEqual(['Mine', 'All of it.', 'unsaved', true])
    expect(editor.shown.value).toEqual(['That didn’t work, and nothing was saved. Please try again.'])
    expect(editor.saved.value.draft.revision).toBe(3)
  })

  it('when someone else saved meanwhile: keeps every edit, merges nothing, and waits for the latest to be loaded', async () => {
    const editor = editorWith(async () => { throw refusal(409, { reason: 'stale', latest: 5, problems: ['Saved by someone else (revision 5).'] }) })
    editor.edit({ name: 'Mine' })
    expect(await editor.submit()).toBeNull()
    expect(editor.stale.value).toBe(5)
    expect([editor.name.value, editor.status.value, editor.ready.value]).toEqual(['Mine', 'unsaved', false]) // saving again would be refused again
    editor.edit({ name: 'Still mine' })
    expect(editor.shown.value).toEqual(['Saved by someone else (revision 5).']) // still true: said until the latest is loaded
    editor.reset(withDraft({ revision: 5, name: 'Theirs' }))
    expect([editor.stale.value, editor.name.value, editor.status.value, editor.shown.value]).toEqual([null, 'Theirs', 'saved', []])
  })

  it('is never ready for someone who may only look', () => {
    const editor = editorWith(async () => { throw new Error('never') }, { ...DETAIL, mayEdit: false })
    editor.edit({ name: 'Not mine' })
    expect(editor.ready.value).toBe(false)
  })

  it('protects unsaved edits when leaving and signing out, holds while saving, and lets go once saved', async () => {
    const answer = deferred<{ changed: boolean; workflow: WorkflowDetail }>()
    const editor = editorWith(() => answer.promise)
    const guard = createLeaveGuard(() => ({ dirty: editor.saved.value.mayEdit && editor.dirty.value, saving: editor.saving.value, saved: false }))
    const remove = setSignOutCheck(guard.beforeLeave)
    const steps = { ended: 0, endSession: async () => { steps.ended++ }, forget: () => {}, goToSignIn: async () => {} }
    try {
      expect(await guard.beforeLeave()).toBe(true) // nothing unsaved
      editor.edit({ name: 'Unsaved' })
      const signingOut = signOutWith(steps)
      await Promise.resolve()
      expect(guard.asking.value).toBe(true)
      guard.answer(false)
      expect(await signingOut).toBe(false)
      expect(steps.ended).toBe(0) // keep editing: the session stays too
      const saving = editor.submit()
      expect(await guard.beforeLeave()).toBe(false)
      expect(guard.held.value).toBe(true)
      answer.resolve({ changed: true, workflow: withDraft({ revision: 4, name: 'Unsaved' }) })
      await saving
      expect(await guard.beforeLeave()).toBe(true)
      expect(await signOutWith(steps)).toBe(true)
    } finally {
      remove()
    }
  })
})

describe('Editing the graph in the Designer', () => {
  const ID = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
  const CONSOLE = STEP_CHOICES[1]!.step
  const TRANSFORM = STEP_CHOICES[2]!.step
  function built(): WorkflowGraph {
    let g = addStep(emptyGraph(), { kind: 'input' }, ID(1), { x: 0, y: 0 })
    g = addStep(g, CONSOLE, ID(2), { x: 300, y: 0 })
    g = addStep(g, TRANSFORM, ID(3), { x: 600, y: 0 })
    const r = connect(g, { source: ID(1), target: ID(2) })
    if (!r.ok) throw new Error(r.reason)
    return r.graph
  }
  const editorWith = (save: (r: { graph: WorkflowGraph }) => Promise<{ changed: boolean; workflow: WorkflowDetail }>, saved = DETAIL) =>
    createDraftEditor({ saved, save: save as never })

  it('offers three kinds of step, by exact identity, and only one Input', () => {
    expect(STEP_CHOICES.map((c) => [c.title, c.step])).toEqual([
      ['Input', { kind: 'input' }],
      ['Console', { kind: 'feature', feature: { id: 'orbit.console', version: 1 } }],
      ['Transform', { kind: 'feature', feature: { id: 'orbit.transform', version: 1 } }],
    ])
    const g = built()
    expect(unavailable(g, STEP_CHOICES[0]!)).toBe('This Workflow already has its Input.')
    expect(unavailable(g, STEP_CHOICES[1]!)).toBeNull()
    const full = { steps: Array.from({ length: WORKFLOW_STEPS_MAX }, (_, i) => ({ id: ID(i + 1), kind: 'feature' as const, feature: { id: 'orbit.console' as const, version: 1 as const }, position: { x: i * 300, y: 0 } })), connections: [] }
    expect(unavailable(full, STEP_CHOICES[1]!)).toContain('at most')
  })

  it('gives each new step its own random identity, and a place where it overlaps nothing', async () => {
    const { newStepId } = await import('../app/workflows/steps')
    const ids = new Set(Array.from({ length: 50 }, newStepId))
    expect(ids.size).toBe(50)
    for (const id of ids) expect(isStepId(id)).toBe(true)
    const g = built()
    const p = placeNewStep(g, { x: 300 + CARD.width / 2, y: CARD.height / 2 }) // right on top of the Console
    expect(g.steps.some((s) => Math.abs(s.position.x - p.x) < CARD.width && Math.abs(s.position.y - p.y) < CARD.height)).toBe(false)
    expect(Number.isInteger(p.x) && Number.isInteger(p.y)).toBe(true)
  })

  it('shows a card for what a step is, its place on the path, and nothing invented', () => {
    const g = built()
    expect(g.steps.map((s) => stepCard(g, s))).toEqual([
      { badge: 'Start', icon: 'input', title: 'Input', kind: 'Where it begins', identity: null, note: 'What are we starting with?', tone: 'quiet', contract: null },
      { badge: '1', icon: 'console', title: 'Console', kind: 'Feature v1', identity: 'orbit.console@1', note: 'Nothing to set up', tone: 'quiet', contract: null },
      // Nothing looked up yet: how its Mapping stands isn't known, so it's never "Not set up yet".
      { badge: '–', icon: 'transform', title: 'Transform', kind: 'Feature v1', identity: 'orbit.transform@1', note: 'Loading its Mapping…', tone: 'quiet', contract: null },
    ])
    expect(stepLinks(g, ID(2))).toEqual({ from: { key: `${ID(1)}->${ID(2)}`, label: 'Input' }, to: null, count: 1 })
  })

  it('says a Transform step is loading until its Mapping’s standing is known, and “Not set up yet” only when the summary says so', () => {
    const g = built()
    const transform = g.steps[2]!
    const look = (mapping: StepLook['mapping'], extra: Partial<StepLook> = {}): StepLook => ({ resolve: () => null, label: (r) => `v${r.version}`, appearance: () => null, mapping, ...extra })
    expect(stepCard(g, transform, look(undefined)).note).toBe('Loading its Mapping…')
    expect(stepCard(g, transform, look(() => null)).note).toBe('Loading its Mapping…') // on its way
    expect(stepCard(g, transform, look(() => mappingStanding(null))).note).toBe('Not set up yet') // the summary says nothing exists
    expect(stepCard(g, transform, look(() => ({ note: 'Its Mapping couldn’t be loaded', tone: 'problem', draft: null, builds: null, started: true })))).toMatchObject({ note: 'Its Mapping couldn’t be loaded', tone: 'problem' })
    // A Console has nothing to set up, whatever is or isn't known.
    expect(stepCard(g, g.steps[1]!, look(() => null)).note).toBe('Nothing to set up')
  })

  it('says an Input’s Definition couldn’t be loaded when the Definitions couldn’t be, never that it can’t be found', () => {
    let g = built()
    g = configureInput(g, ID(1), { definition: { id: '10000000-0000-4000-8000-000000000001', version: 2 } })
    const failed: StepLook = { failed: true, resolve: () => null, label: (r) => `v${r.version}`, appearance: () => null, mapping: () => mappingStanding(null) }
    expect(stepCard(g, g.steps[0]!, failed)).toMatchObject({ note: 'Its Definition couldn’t be loaded', tone: 'problem', contract: { label: 'v2' } })
    expect(stepCard(g, g.steps[0]!, undefined).note).toBe('Loading its Definition…')
    // Mappings still stand as their own summary says.
    expect(stepCard(g, g.steps[2]!, failed).note).toBe('Not set up yet')
  })

  it('keeps a move only once it ends, in whole units, and only when it’s really somewhere else', () => {
    const g = built()
    expect(committedMoves([{ type: 'position', id: ID(2), position: { x: 410.4, y: 19.6 }, dragging: true }], g).size).toBe(0) // mid-drag
    expect(committedMoves([{ type: 'select', id: ID(2) }, { type: 'dimensions', id: ID(2) }], g).size).toBe(0)
    expect(committedMoves([{ type: 'position', id: ID(2), position: { x: 300.2, y: -0.3 }, dragging: false }], g).size).toBe(0) // back where it was
    expect([...committedMoves([{ type: 'position', id: ID(2), position: { x: 410.4, y: 19.6 }, dragging: false }], g)]).toEqual([[ID(2), { x: 410, y: 20 }]])
    expect([...committedMoves([{ type: 'position', id: ID(2), position: { x: 310, y: 0 } }], g)]).toEqual([[ID(2), { x: 310, y: 0 }]]) // an arrow key
  })

  it('makes the draft unsaved with any graph edit, and saved again when everything is back as it was', () => {
    const saved = { ...DETAIL, draft: { ...DETAIL.draft, graph: built() } }
    const editor = editorWith(async () => { throw new Error('never') }, saved)
    expect(editor.status.value).toBe('saved')
    editor.edit({ graph: moveSteps(editor.graph.value, new Map([[ID(3), { x: 640, y: 80 }]])) })
    expect([editor.status.value, editor.ready.value]).toEqual(['unsaved', true])
    editor.edit({ graph: moveSteps(editor.graph.value, new Map([[ID(3), { x: 600, y: 0 }]])) }) // moved back
    expect(editor.status.value).toBe('saved')
    editor.edit({ graph: removeStep(editor.graph.value, ID(2)) })
    editor.edit({ graph: addStep(editor.graph.value, CONSOLE, ID(9), { x: 0, y: 400 }) })
    expect(editor.dirty.value).toBe(true)
    editor.revert()
    expect([editor.status.value, editor.graph.value]).toEqual(['saved', saved.draft.graph])
  })

  it('never holds what isn’t draft content: selection, panels and the view are the page’s', () => {
    const editor = editorWith(async () => { throw new Error('never') })
    expect(Object.keys(editor.request()).sort()).toEqual(['basedOn', 'description', 'graph', 'name'])
    const designer = readFileSync(join(__dirname, '../app/workflows/WorkflowDesigner.vue'), 'utf8')
    expect(designer).toContain('const selected = ref<string | null>(null)')
    expect(designer).not.toMatch(/editor\.edit\(\{[^}]*selected/)
  })

  it('sends the whole graph, and keeps all of it when a save fails or someone else saved meanwhile', async () => {
    const sent: { graph: WorkflowGraph }[] = []
    let fail: unknown = Object.assign(new Error('503'), { statusCode: 503, data: { data: {} } })
    const editor = editorWith(async (r) => { sent.push(r); throw fail })
    const g = built()
    editor.edit({ graph: g })
    expect(await editor.submit()).toBeNull()
    expect(sent[0]!.graph).toEqual(g)
    expect(editor.graph.value).toEqual(g)
    expect(editor.status.value).toBe('unsaved')
    fail = Object.assign(new Error('409'), { statusCode: 409, data: { data: { reason: 'stale', latest: 7, problems: ['Saved by someone else.'] } } })
    expect(await editor.submit()).toBeNull()
    expect([editor.stale.value, editor.graph.value]).toEqual([7, g])
  })

  it('refuses in the browser what the server would: a graph broken by any means is never ready to save', () => {
    const editor = editorWith(async () => { throw new Error('never') })
    const g = built()
    editor.edit({ graph: { steps: g.steps, connections: [...g.connections, { source: ID(2), target: ID(1) }] } })
    expect(editor.ready.value).toBe(false)
    expect(editor.shown.value).toEqual(['Connection 2: Input is where the flow starts. Nothing hands on to it.'])
  })

  it('protects unsaved graph edits when leaving and signing out', async () => {
    const editor = editorWith(async () => { throw new Error('never') })
    const guard = createLeaveGuard(() => ({ dirty: editor.saved.value.mayEdit && editor.dirty.value, saving: editor.saving.value, saved: false }))
    expect(await guard.beforeLeave()).toBe(true)
    editor.edit({ graph: built() })
    const leaving = guard.beforeLeave()
    expect(guard.asking.value).toBe(true)
    guard.answer(false)
    expect(await leaving).toBe(false)
    const remove = setSignOutCheck(guard.beforeLeave)
    try {
      const signingOut = signOutWith({ endSession: async () => { throw new Error('must not end') }, forget: () => {}, goToSignIn: async () => {} })
      await Promise.resolve()
      guard.answer(false)
      expect(await signingOut).toBe(false)
    } finally {
      remove()
    }
  })

  it('lets someone who may only look move around and inspect, never change the graph', () => {
    const canvas = readFileSync(join(__dirname, '../app/workflows/WorkflowCanvas.vue'), 'utf8')
    for (const gate of [':nodes-draggable="editable"', ':nodes-connectable="editable"', ':edges-updatable="editable"', 'if (!props.editable) return']) expect(canvas).toContain(gate)
    const inspector = readFileSync(join(__dirname, '../app/workflows/StepInspector.vue'), 'utf8')
    for (const guarded of [
      /<div v-if="editable"[^>]*>\s*<button[^>]*data-remove-step/,
      /<form v-if="editable[^"]*"[^>]*data-connect-form/,
      /v-if="editable && links\.from"[^>]*data-disconnect="from"/,
      /v-if="editable && links\.to"[^>]*data-disconnect="to"/,
    ]) expect(inspector).toMatch(guarded)
    // Its connections are still drawn: the canvas draws each arrow between two dots, so view-only cards keep theirs, unusable.
    const card = readFileSync(join(__dirname, '../app/workflows/StepNode.vue'), 'utf8')
    expect(card).not.toMatch(/<Handle[^>]*v-if="[^"]*editable/)
    expect(card.match(/<Handle[^>]*:connectable="editable"/g)).toHaveLength(2)
    // The library checks the arrows it's given too: an existing connection must always pass, editing or not.
    expect(canvas).toContain('exists(c) || (props.editable && checkConnection(')
    const viewOnly = createDraftEditor({ saved: { ...DETAIL, mayEdit: false }, save: async () => { throw new Error('never') } })
    viewOnly.edit({ graph: built() })
    expect(viewOnly.ready.value).toBe(false)
  })
})

describe('The Input in the Designer', () => {
  const STEP = '00000000-0000-4000-8000-000000000001'
  const PERSON = '0b6f7f5e-3c9a-4c1e-9b1a-2d6c1f8e9a10'
  const configured = (values: Record<string, unknown>) =>
    configureInput(addStep(emptyGraph(), { kind: 'input' }, STEP, { x: 0, y: 0 }), STEP, { definition: { id: PERSON, version: 1 }, sample: values as never })
  const root = join(__dirname, '..')
  const source = (file: string) => readFileSync(join(root, file), 'utf8')

  it('opens a Workflow saved with Example data as the Input it has become, without calling that an unsaved change', () => {
    const example = { steps: [{ id: STEP, kind: 'example' as const, position: { x: 0, y: 0 }, example: { definition: { id: PERSON, version: 1 }, values: { name: 'Ada' } } }], connections: [] }
    const editor = createDraftEditor({ saved: { ...DETAIL, draft: { ...DETAIL.draft, graph: example } }, save: async () => { throw new Error('never') } })
    expect(editor.graph.value).toEqual(configured({ name: 'Ada' }))
    expect(editor.status.value).toBe('saved')
    // The next save sends it as the Input it is.
    editor.edit({ name: 'Renamed' })
    expect(editor.request().graph).toEqual(configured({ name: 'Ada' }))
  })

  it('keeps every authored value when someone else saved meanwhile, and Revert brings back what was saved', async () => {
    const saved = { ...DETAIL, draft: { ...DETAIL.draft, graph: configured({ name: 'Ada' }) } }
    const editor = createDraftEditor({ saved, save: async () => { throw Object.assign(new Error('409'), { statusCode: 409, data: { data: { reason: 'stale', latest: 9, problems: ['Saved by someone else.'] } } }) } })
    const edited = configured({ name: 'Grace', age: '12a' })
    editor.edit({ graph: edited })
    expect(await editor.submit()).toBeNull()
    expect([editor.stale.value, editor.graph.value]).toEqual([9, edited])
    editor.revert()
    expect([editor.status.value, editor.graph.value]).toEqual(['saved', saved.draft.graph])
  })

  it('makes the draft unsaved with any change to the sample, and saved again once it’s back as it was', () => {
    const saved = { ...DETAIL, draft: { ...DETAIL.draft, graph: configured({ name: 'Ada' }) } }
    const editor = createDraftEditor({ saved, save: async () => { throw new Error('never') } })
    editor.edit({ graph: configured({ name: 'Ada', subscribed: false }) })
    expect(editor.dirty.value).toBe(true)
    editor.edit({ graph: configured({ name: 'Ada' }) })
    expect(editor.dirty.value).toBe(false)
  })

  it('keeps the card compact, edits in a panel, asks before a changed Definition clears anything, and shows no run', () => {
    const card = source('app/workflows/StepNode.vue')
    expect(card).not.toMatch(/<input|<textarea|<select/) // never a form on the canvas
    const designer = source('app/workflows/WorkflowDesigner.vue')
    expect(designer).toContain('<SamplePanel')
    expect(designer).toContain('if (selectedInput.value?.sample) return (replacing.value = ref)')
    expect(designer).toContain('confirm="Use it and clear the sample"')
    for (const file of ['app/workflows/SamplePanel.vue', 'app/workflows/ExampleValues.vue', 'app/workflows/StepInspector.vue', 'app/workflows/DefinitionPicker.vue']) {
      const shown = source(file).slice(source(file).indexOf('<template>'))
      for (const claim of [/\bRun\b/, /Executed/i, /passed through/i, /Succe/i, /Received\b/]) expect(shown, file).not.toMatch(claim)
    }
    expect(source('app/workflows/StepInspector.vue')).toContain('Nothing has run.')
  })

  it('lets someone who may only look read the sample, never change it', () => {
    const panel = source('app/workflows/SamplePanel.vue')
    expect(panel).toContain('if (!props.editable) return')
    const values = source('app/workflows/ExampleValues.vue')
    expect((values.match(/:disabled="!editable"/g) ?? []).length).toBeGreaterThanOrEqual(3)
    expect(source('app/workflows/StepInspector.vue')).toMatch(/<div v-if="editable"[^>]*>\s*<button[^>]*data-change-definition/)
  })
})

describe('What the Designer offers, and doesn’t', () => {
  const root = join(__dirname, '..')
  const source = (f: string) => readFileSync(join(root, f), 'utf8')

  it('is immersive, and the workspace still decides first who may see it', () => {
    expect(source('app/pages/w/[id]/workflows/[workflowId]/designer.vue')).toContain('definePageMeta({ immersive: true })')
    const layout = source('app/pages/w/[id].vue')
    expect(layout).toContain('const workspaceId = String(route.params.id)')
    expect(layout).toContain('const context = await useWorkspace(workspaceId)')
    expect(layout).toMatch(/<NuxtPage v-if="immersive" \/>/)
  })

  it('offers only what works: adding and arranging steps, Details and Save draft; no running or publishing', () => {
    const designer = source('app/workflows/WorkflowDesigner.vue')
    const template = designer.slice(designer.indexOf('<template>'))
    expect(template).toContain('<SaveDraftButton v-if="mayEdit"')
    expect(template).toContain('data-open-details')
    expect(template).toContain('data-back-to-overview') // the way back leads to the Workflow's overview, its home
    expect(template).toContain('data-empty-add-step')
    const tools = source('app/workflows/CanvasToolbar.vue')
    for (const tool of ['data-canvas-add-step', 'data-zoom-in', 'data-zoom-out', 'data-fit-view']) expect(tools).toContain(tool)
    expect(template).toContain('<CanvasToolbar')
    expect(template).not.toContain('data-toolbar-add-step') // Add step lives with the canvas tools, not Workflow management
    expect(source('app/workflows/WorkflowCanvas.vue')).not.toMatch(/<Controls\b/) // one set of viewport controls
    for (const file of ['app/workflows/WorkflowDesigner.vue', 'app/workflows/StepInspector.vue', 'app/workflows/StepNode.vue', 'app/workflows/StepCatalogue.vue', 'app/workflows/WorkflowCanvas.vue']) {
      const text = source(file)
      const shown = text.slice(text.indexOf('<template>'))
      for (const absent of [/>\s*Run\b/, /Publish/, /Execut/i, /\bhealth/i, /compatib/i]) expect(shown, file).not.toMatch(absent)
    }
    expect(template).toContain('No steps yet')
  })

  it('holds still while the latest is on its way, then asks again for its Definitions and Mappings', () => {
    const designer = source('app/workflows/WorkflowDesigner.vue').replace(/\r\n/g, '\n')
    expect(designer).toContain('const editable = computed(() => mayEdit.value && !loadingLatest.value)')
    const template = designer.slice(designer.indexOf('<template>'))
    expect(template).not.toContain(':editable="mayEdit"') // the canvas, inspector, sample and canvas tools all hold still
    expect(template.match(/:editable="editable"/g)).toHaveLength(4)
    expect(template.match(/:readonly="loadingLatest"/g)).toHaveLength(2)
    expect(designer).toContain('if (!editable.value) return // (the Designer holds still')
    expect(designer).toContain("editor.reset(await $fetch<WorkflowDetail>(url))\n    clearNuxtData([catalogueKey(props.workspace.id), `workflow-mappings:${props.workflow.id}`])\n    void Promise.all([refreshCatalogue(), refreshMappings()])")
    // The keys cleared are the ones its fetches use.
    expect(designer).toContain('key: catalogueKey(props.workspace.id),')
    expect(designer).toContain('key: `workflow-mappings:${props.workflow.id}`,')
  })

  it('says the Definitions couldn’t be loaded, rather than nothing or “can’t be found”', () => {
    const designer = source('app/workflows/WorkflowDesigner.vue')
    expect(designer).toContain("if (catalogueError.value) return { failed: true, resolve: () => null, label: (ref) => `v${ref.version}`, appearance: () => null, mapping: standingOf }")
  })
})
