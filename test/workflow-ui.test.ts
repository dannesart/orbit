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

const at = '2026-12-06T10:00:00.000Z'
const DETAIL: WorkflowDetail = {
  id: 'wf1',
  createdAt: at,
  createdBy: { you: true, name: 'Alex' },
  draft: { revision: 3, name: 'Welcome a new employee', description: 'From offer to first day.', graph: emptyGraph(), updatedAt: at },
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

describe('What the Designer offers, and doesn’t', () => {
  const root = join(__dirname, '..')
  const source = (f: string) => readFileSync(join(root, f), 'utf8')

  it('is immersive, and the workspace still decides first who may see it', () => {
    expect(source('app/pages/w/[id]/workflows/[workflowId].vue')).toContain('definePageMeta({ immersive: true })')
    const layout = source('app/pages/w/[id].vue')
    expect(layout).toContain('const context = await useWorkspace(String(route.params.id))')
    expect(layout).toMatch(/<NuxtPage v-if="immersive" \/>/)
  })

  it('offers only what works: Details and Save draft; no steps, connections, running or publishing', () => {
    const designer = source('app/workflows/WorkflowDesigner.vue')
    const template = designer.slice(designer.indexOf('<template>'))
    expect(template).toContain('data-save-draft')
    expect(template).toContain('data-open-details')
    expect(template).toContain('data-back-to-workflows')
    for (const absent of [/>\s*Run\b/, /Add (a )?step/i, /Publish/, /Connect/, /data-feature/, /@xyflow/]) expect(designer).not.toMatch(absent)
    expect(template).toContain('No steps yet')
  })
})
