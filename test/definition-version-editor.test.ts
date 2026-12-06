// Making a Definition's next version, apart from its components (no DOM in this repo's tests): a draft
// that starts as an exact copy of the latest version, what changes from it (and what doesn't: order),
// what's sent, saving once, the server's refusals (unchanged, stale, failure) keeping the draft as
// written, the leave protection a draft gets, and how the page is wired to it.
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import type { Field } from '../shared/features/definitions'
import { sameFields } from '../shared/features/definitions'
import { unchangedFrom, unchangedWords } from '../shared/features/definitionVersions'
import type { DefinitionDetail, DefinitionVersionView } from '../server/utils/definitions'
import { addField, changeWords, changesFrom, draftFrom, fieldsOf, moveField, onlyReordered, removeField, updateField } from '../app/definitions/draft'
import { createLeaveGuard } from '../app/definitions/leaving'
import { askedVersion, versionPath } from '../app/definitions/library'
import { type NextVersionRequest, createVersionEditor } from '../app/definitions/versionEditor'

const at = '2026-12-06T10:00:00.000Z'
const V1: DefinitionVersionView = { version: 1, name: 'Person', createdAt: at, fields: [
  { name: 'email', type: 'string' }, { name: 'age', type: 'number', optional: true }, { name: 'subscribed', type: 'boolean' },
] }
const detail = (...fields: Field[][]): DefinitionDetail => ({
  id: 'd1', name: 'Person', description: '', icon: 'definition', color: 'slate', createdAt: at, mayCreateVersions: true,
  versions: fields.map((f, i) => ({ version: i + 1, name: 'Person', createdAt: at, fields: f })),
})

/** Deferred answers, so what happens while a save is with the server can be seen. */
function deferred<T>() {
  let resolve!: (value: T) => void
  let reject!: (error: unknown) => void
  const promise = new Promise<T>((res, rej) => { resolve = res; reject = rej })
  return { promise, resolve, reject }
}
function editorWith(publish: (r: NextVersionRequest) => Promise<DefinitionDetail> = async (r) => detail(V1.fields, r.fields), versions: DefinitionVersionView[] = [V1]) {
  const requests: NextVersionRequest[] = []
  const editor = createVersionEditor({ base: versions.at(-1)!, publish: async (r) => { requests.push(r); return publish(r) } })
  return { editor, requests }
}
const refusal = (status: number, data: Record<string, unknown> = {}, statusMessage?: string) =>
  Object.assign(new Error(String(status)), { statusCode: status, data: { statusMessage, data } })

describe('A draft of the next version', () => {
  it('starts as an exact copy of the version: every property, its type and whether it’s required', () => {
    const draft = draftFrom(V1)
    expect(draft.fields.map((f) => f.key)).toEqual([0, 1, 2])
    expect(draft.nextKey).toBe(3)
    expect(fieldsOf(draft)).toEqual(V1.fields)
    expect(draftFrom(V1)).toEqual(draft) // the same version always gives the same keys
  })

  it('says what changes, row by row: added, removed, renamed, retyped, made optional or required', () => {
    const base = draftFrom(V1)
    const added = addField(base, 'string', { name: 'phone' })
    expect(changesFrom(V1, added)).toEqual([{ kind: 'added', path: ['phone'], type: 'string' }])
    expect(changesFrom(V1, removeField(base, 1))).toEqual([{ kind: 'removed', path: ['age'] }])
    expect(changesFrom(V1, updateField(base, 0, { name: 'email address' }))).toEqual([{ kind: 'renamed', from: ['email'], path: ['email address'] }])
    expect(changesFrom(V1, updateField(base, 2, { type: 'string' }))).toEqual([{ kind: 'retyped', path: ['subscribed'], from: 'boolean', to: 'string' }])
    expect(changesFrom(V1, updateField(base, 0, { optional: true }))).toEqual([{ kind: 'requirement', path: ['email'], optional: true }])
    expect(changesFrom(V1, updateField(base, 1, { optional: false }))).toEqual([{ kind: 'requirement', path: ['age'], optional: false }])
    expect([
      changeWords({ kind: 'added', path: ['phone'], type: 'string' }),
      changeWords({ kind: 'removed', path: ['age'] }),
      changeWords({ kind: 'renamed', from: ['email'], path: ['email address'] }),
      changeWords({ kind: 'retyped', path: ['subscribed'], from: 'boolean', to: 'string' }),
      changeWords({ kind: 'requirement', path: ['email'], optional: true }),
    ]).toEqual(['Adds phone (text)', 'Removes age', 'Renames email to email address', 'Changes subscribed from yes or no to text', 'Makes email optional'])
  })

  it('treats reordering as no change: order is for people, not the contract', () => {
    const reordered = moveField(draftFrom(V1), 2, 0)
    expect(fieldsOf(reordered).map((f) => f.name)).toEqual(['subscribed', 'email', 'age'])
    expect(changesFrom(V1, reordered)).toEqual([])
    expect(onlyReordered(V1, reordered)).toBe(true)
    expect(onlyReordered(V1, draftFrom(V1))).toBe(false)
    expect(sameFields(fieldsOf(reordered), V1.fields)).toBe(true)
  })

  it('is unchanged only when exactly like the latest version, in any order', () => {
    expect(unchangedFrom(V1, [...V1.fields].reverse())).toBe(true)
    expect(unchangedFrom(V1, V1.fields.slice(0, 1))).toBe(false)
    expect(unchangedWords(2)).toBe('Nothing in the contract has changed from version 2, so there’s no new version to make. Changing only the order of properties doesn’t change it.')
  })
})

describe('Saving the next version', () => {
  it('sends exactly { basedOn, fields }: the version it started from, and the properties as Orbit’s model has them', async () => {
    const { editor, requests } = editorWith()
    editor.setDraft(updateField(addField(editor.draft.value, 'string', { name: 'phone' }), 3, { optional: true }))
    const made = await editor.submit()
    expect(made!.versions.map((v) => v.version)).toEqual([1, 2])
    expect(requests).toEqual([{ basedOn: 1, fields: [...V1.fields, { name: 'phone', type: 'string', optional: true }] }])
    expect(editor.nextNumber.value).toBe(2)
  })

  it('treats an unchanged or reordered draft as nothing to publish yet: not ready, no error, no request', async () => {
    const { editor, requests } = editorWith()
    expect([editor.unchanged.value, editor.ready.value, editor.shown.value]).toEqual([true, false, []])
    expect(await editor.submit()).toBeNull()
    editor.setDraft(moveField(editor.draft.value, 2, 0))
    expect([editor.unchanged.value, editor.reordered.value, editor.ready.value, editor.shown.value]).toEqual([true, true, false, []])
    expect(await editor.submit()).toBeNull()
    expect(editor.shown.value).toEqual([])
    expect(requests).toEqual([])
  })

  it('A → B → A: a draft from version 2 exactly like version 1 is sent, as version 3', async () => {
    const v2: DefinitionVersionView = { ...V1, version: 2, fields: V1.fields.slice(0, 2) }
    const { editor, requests } = editorWith(undefined, [V1, v2])
    editor.setDraft(addField(editor.draft.value, 'boolean', { name: 'subscribed' }))
    expect(editor.problems.value).toEqual([])
    expect(editor.nextNumber.value).toBe(3)
    expect(await editor.submit()).not.toBeNull()
    expect(requests).toEqual([{ basedOn: 2, fields: V1.fields }])
  })

  it('A → B → B: a draft from version 2 exactly like version 2 is never sent', async () => {
    const v2: DefinitionVersionView = { ...V1, version: 2, fields: V1.fields.slice(0, 2) }
    const { editor, requests } = editorWith(undefined, [V1, v2])
    editor.setDraft(moveField(editor.draft.value, 1, 0)) // only reordered
    expect([editor.unchanged.value, editor.ready.value]).toEqual([true, false])
    expect(await editor.submit()).toBeNull()
    expect(editor.shown.value).toEqual([])
    expect(requests).toEqual([])
  })

  it('shows Orbit’s own problems as they arise, and isn’t ready while there are any', async () => {
    const { editor, requests } = editorWith()
    editor.setDraft(addField(editor.draft.value))
    expect(editor.shown.value).toEqual(['Every property needs a name.'])
    expect([editor.unchanged.value, editor.ready.value]).toEqual([false, false])
    expect(await editor.submit()).toBeNull()
    editor.setDraft(updateField(editor.draft.value, 3, { name: 'phone' }))
    expect([editor.shown.value, editor.ready.value]).toEqual([[], true])
    expect(requests).toEqual([])
  })

  it('is ready only with a sound change to the contract, and stops being ready when it’s reverted', () => {
    const { editor } = editorWith()
    const untouched = editor.draft.value
    expect(editor.ready.value).toBe(false)
    for (const change of [
      addField(untouched, 'string', { name: 'phone' }), removeField(untouched, 1), updateField(untouched, 0, { name: 'email address' }),
      updateField(untouched, 2, { type: 'string' }), updateField(untouched, 0, { optional: true }), updateField(untouched, 1, { optional: false }),
    ]) {
      editor.setDraft(change)
      expect(editor.ready.value, JSON.stringify(fieldsOf(change))).toBe(true)
      editor.setDraft(untouched)
      expect(editor.ready.value).toBe(false)
    }
    // Renamed and renamed back: nothing to publish.
    editor.setDraft(updateField(updateField(untouched, 0, { name: 'mail' }), 0, { name: 'email' }))
    expect(editor.ready.value).toBe(false)
    // Removed and added again exactly as it was: listed row by row, but the contract (Orbit’s comparison) is the same.
    const readded = addField(removeField(untouched, 1), 'number', { name: 'age' })
    editor.setDraft(updateField(readded, readded.nextKey - 1, { optional: true }))
    expect(editor.changes.value.length).toBeGreaterThan(0)
    expect([editor.unchanged.value, editor.ready.value]).toEqual([true, false])
  })

  it('isn’t ready while saving, once saved, or once known to be stale', async () => {
    const answer = deferred<DefinitionDetail>()
    const { editor } = editorWith(() => answer.promise)
    editor.setDraft(removeField(editor.draft.value, 1))
    expect(editor.ready.value).toBe(true)
    const saving = editor.submit()
    expect(editor.ready.value).toBe(false)
    answer.resolve(detail(V1.fields, V1.fields.filter((f) => f.name !== 'age')))
    await saving
    expect(editor.ready.value).toBe(false)

    const stale = editorWith(async () => { throw refusal(409, { reason: 'stale', latest: 2, problems: ['…'] }) }).editor
    stale.setDraft(removeField(stale.draft.value, 1))
    await stale.submit()
    expect([stale.stale.value, stale.ready.value]).toEqual([2, false])
  })

  it('saves once, however often Save is pressed', async () => {
    const answer = deferred<DefinitionDetail>()
    const { editor, requests } = editorWith(() => answer.promise)
    editor.setDraft(removeField(editor.draft.value, 1))
    const first = editor.submit()
    expect(await editor.submit()).toBeNull()
    answer.resolve(detail(V1.fields, V1.fields.filter((f) => f.name !== 'age')))
    expect((await first)!.versions).toHaveLength(2)
    expect(await editor.submit()).toBeNull() // and never again once it's made
    expect(requests).toHaveLength(1)
    expect(editor.saved.value).not.toBeNull()
  })

  it('keeps the draft exactly as written when a save fails, says why, and can be tried again', async () => {
    let fail = true
    const { editor, requests } = editorWith(async (r) => { if (fail) throw refusal(503); return detail(V1.fields, r.fields) })
    const changed = updateField(editor.draft.value, 0, { name: 'email address' })
    editor.setDraft(changed)
    expect(await editor.submit()).toBeNull()
    expect(editor.draft.value).toEqual(changed)
    expect(editor.shown.value).toEqual(['That didn’t work, and nothing was published. Please try again.'])
    expect(editor.dirty.value).toBe(true)
    fail = false
    expect(await editor.submit()).not.toBeNull()
    expect(requests).toHaveLength(2)
  })

  it('says each refusal in the server’s words, or plainly when it gave none', async () => {
    const cases: [unknown, string[]][] = [
      [refusal(422, { reason: 'unchanged', version: 1, problems: [unchangedWords(1)] }), [unchangedWords(1)]],
      [refusal(403, {}, 'Only the owner and stewards can make new versions here.'), ['Only the owner and stewards can make new versions here.']],
      [refusal(401), ['You’ve been signed out. Sign in again to save it; nothing was published.']],
      [refusal(404), ['This Definition can’t be found any more. Nothing was published.']],
    ]
    for (const [error, words] of cases) {
      const { editor } = editorWith(async () => { throw error })
      editor.setDraft(removeField(editor.draft.value, 0))
      expect(await editor.submit()).toBeNull()
      expect(editor.shown.value).toEqual(words)
      expect(editor.stale.value).toBeNull()
    }
  })
})

describe('A stale draft', () => {
  const STALE = refusal(409, { reason: 'stale', latest: 2, problems: ['Version 2 was published while you were editing…'] })

  it('is refused, kept exactly as written, and never saved onto the newer version', async () => {
    const { editor, requests } = editorWith(async () => { throw STALE })
    const changed = addField(editor.draft.value, 'string', { name: 'fax' })
    editor.setDraft(changed)
    expect(await editor.submit()).toBeNull()
    expect(editor.stale.value).toBe(2)
    expect(editor.draft.value).toEqual(changed)
    expect(editor.dirty.value).toBe(true) // still protected
    // The draft still starts from version 1, and Save stays refused.
    expect(editor.base.version).toBe(1)
    expect(editor.request()).toEqual({ basedOn: 1, fields: fieldsOf(changed) })
    expect(await editor.submit()).toBeNull()
    expect(requests).toHaveLength(1)
  })

  it('starts the next draft from the version just saved: what a save returns is plain, and a draft starts from it', async () => {
    const { editor } = editorWith()
    editor.setDraft(addField(editor.draft.value, 'string', { name: 'phone' }))
    const made = (await editor.submit())!
    expect(() => structuredClone(made)).not.toThrow() // never a reactive proxy
    const next = createVersionEditor({ base: made.versions.at(-1)!, publish: async () => made })
    expect(next.base.version).toBe(2)
    // Even from a reactive version (as a page may hold one), the draft starts as a plain copy.
    const fromReactive = createVersionEditor({ base: editor.saved.value!.versions.at(-1)!, publish: async () => made })
    expect(fieldsOf(fromReactive.draft.value).map((f) => f.name)).toEqual(['email', 'age', 'subscribed', 'phone'])
  })

  it('starts from a snapshot of its version: refreshing what’s known never moves it', () => {
    const base = structuredClone(V1)
    const editor = createVersionEditor({ base, publish: async () => detail(V1.fields) })
    ;(base.fields as Field[]).push({ name: 'later', type: 'string' })
    expect(fieldsOf(editor.draft.value)).toEqual(V1.fields)
    expect(editor.dirty.value).toBe(false)
  })
})

describe('Leaving a draft', () => {
  const guarded = (editor: ReturnType<typeof createVersionEditor>) =>
    createLeaveGuard(() => ({ dirty: editor.dirty.value, saving: editor.saving.value, saved: !!editor.saved.value }))

  it('leaves without asking when nothing in the contract changed, reordering included', async () => {
    const { editor } = editorWith()
    const guard = guarded(editor)
    expect(await guard.beforeLeave()).toBe(true)
    editor.setDraft(moveField(editor.draft.value, 0, 2))
    expect(await guarded(editor).beforeLeave()).toBe(true)
    const changed = updateField(editor.draft.value, 0, { name: 'other' })
    editor.setDraft(updateField(changed, 0, { name: 'email' })) // changed back
    expect(editor.dirty.value).toBe(false)
  })

  it('asks when the contract changed: Keep editing keeps it, Discard lets go', async () => {
    const { editor } = editorWith()
    editor.setDraft(addField(editor.draft.value, 'number', { name: 'score' }))
    const guard = guarded(editor)
    const leaving = guard.beforeLeave()
    expect(guard.asking.value).toBe(true)
    guard.answer(false)
    expect(await leaving).toBe(false)
    expect(fieldsOf(editor.draft.value).at(-1)).toEqual({ name: 'score', type: 'number' })
    const again = guard.beforeLeave()
    guard.answer(true)
    expect(await again).toBe(true)
  })

  it('holds while a save is with the server, and lets go once it’s made', async () => {
    const answer = deferred<DefinitionDetail>()
    const { editor } = editorWith(() => answer.promise)
    editor.setDraft(removeField(editor.draft.value, 2))
    const guard = guarded(editor)
    const saving = editor.submit()
    expect(await guard.beforeLeave()).toBe(false)
    expect(guard.held.value).toBe(true)
    expect(guard.asking.value).toBe(false) // Discard is never offered while it may be saved
    answer.resolve(detail(V1.fields, V1.fields.slice(0, 2)))
    await saving
    expect(await guard.beforeLeave()).toBe(true)
  })
})

describe('The Definition’s page', () => {
  const root = join(import.meta.dirname, '..')
  const source = (f: string) => readFileSync(join(root, f), 'utf8')

  it('addresses each version, the latest without one', () => {
    expect(versionPath('w1', 'd1', 2)).toBe('/w/w1/definitions/d1?version=2')
    expect([askedVersion('2'), askedVersion(['3']), askedVersion(undefined), askedVersion('0'), askedVersion('two'), askedVersion('1.5'), askedVersion('-1')])
      .toEqual([2, 3, null, null, null, null, null])
  })

  it('gives each draft its own protection: leaving, another version, reload, close and sign-out all ask', () => {
    const draft = source('app/definitions/NextVersion.vue')
    for (const wiring of ['onBeforeRouteLeave(guard.beforeLeave)', 'onBeforeRouteUpdate(', "addEventListener('beforeunload'", "removeEventListener('beforeunload'", 'setSignOutCheck(guard.beforeLeave)', 'stopAskingAtSignOut()']) {
      expect(draft, wiring).toContain(wiring)
    }
    // Save follows readiness; an unchanged draft is said in the change summary, never as a problem.
    expect(draft).toMatch(/<button type="submit"[^>]*:disabled="!ready"/)
    expect(draft).toContain('<p v-if="unchanged"')
    expect(draft).not.toContain('unchangedWords')
    const page = source('app/pages/w/[id]/definitions/[definitionId].vue')
    expect(page).toMatch(/<NextVersion\s+v-if="drafting"\s+:key="draftKey"/) // a new draft is a new component, with a new guard
    expect(page).toContain(':base="latest"') // always from the latest
    expect(page).toContain('v-if="definition.mayCreateVersions"') // only the owner and stewards are offered it
  })
})
