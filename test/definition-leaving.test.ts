// Leaving a new Definition before it's saved (app/definitions/leaving.ts), apart from its page (no DOM
// in this repo's tests): what counts as unsaved work, and what leaving does in each state: go, ask
// (Keep editing or Discard), or hold while a Save is with the server. The page wires `beforeLeave`
// to the router and `beforeUnload` to the browser; both are exercised here as the page calls them.
import { describe, expect, it } from 'vitest'
import type { DefinitionDetail } from '../server/utils/definitions'
import { addField, blankDraft, removeField, updateField } from '../app/definitions/draft'
import { createDefinitionEditor } from '../app/definitions/editor'
import { createLeaveGuard, hasUnsavedWork, leaveDecision } from '../app/definitions/leaving'

const MADE: DefinitionDetail = { id: 'd1', name: 'Person', createdAt: '2026-12-02T10:00:00.000Z', versions: [{ version: 1, name: 'Person', fields: [{ name: 'email', type: 'string' }], createdAt: '2026-12-02T10:00:00.000Z' }] }

describe('unsaved work', () => {
  const blank = blankDraft()

  it('is nothing for an untouched form, or only spaces', () => {
    expect(hasUnsavedWork('', blank)).toBe(false)
    expect(hasUnsavedWork('   ', updateField(blank, 0, { name: '  ' }))).toBe(false)
  })

  it('is anything written: a name, a property’s name, type or requiredness, or another property', () => {
    expect(hasUnsavedWork('Person', blank)).toBe(true)
    expect(hasUnsavedWork('', updateField(blank, 0, { name: 'email' }))).toBe(true)
    expect(hasUnsavedWork('', updateField(blank, 0, { type: 'number' }))).toBe(true)
    expect(hasUnsavedWork('', updateField(blank, 0, { optional: true }))).toBe(true)
    expect(hasUnsavedWork('', addField(blank, 'boolean'))).toBe(true) // even an unnamed one: it was added
  })

  it('is nothing again once every change is undone', () => {
    let d = updateField(blank, 0, { name: 'email', type: 'boolean', optional: true })
    d = updateField(d, 0, { name: '', type: 'string', optional: false })
    expect(hasUnsavedWork('', d)).toBe(false)
    const added = addField(blank, 'number')
    expect(hasUnsavedWork('', removeField(added, added.fields[1]!.key))).toBe(false) // added, then removed
    expect(hasUnsavedWork('', removeField(added, added.fields[0]!.key))).toBe(true) // a number row is left, not the blank text one
  })
})

describe('leaving', () => {
  it('goes freely when nothing would be lost or it’s saved, asks with unsaved work, and holds while saving', () => {
    expect(leaveDecision({ dirty: false, saving: false, saved: false })).toBe('leave')
    expect(leaveDecision({ dirty: true, saving: false, saved: false })).toBe('ask')
    expect(leaveDecision({ dirty: true, saving: true, saved: false })).toBe('hold')
    expect(leaveDecision({ dirty: true, saving: false, saved: true })).toBe('leave')
  })
})

/** The page, without the page: the editor, its guard, and a browser event to try. */
function page(create: () => Promise<DefinitionDetail> = async () => MADE) {
  let calls = 0
  const editor = createDefinitionEditor({ create: () => { calls++; return create() }, workspaceName: () => 'Harbour', existingNames: () => [] })
  const guard = createLeaveGuard(() => ({ dirty: editor.dirty.value, saving: editor.saving.value, saved: !!editor.saved.value }))
  const unload = () => {
    const event = { prevented: false, returnValue: undefined as unknown, preventDefault() { this.prevented = true } }
    guard.beforeUnload(event)
    return event.prevented && event.returnValue === ''
  }
  const write = () => {
    editor.setName('Person')
    editor.setDraft(updateField(editor.draft.value, 0, { name: 'email' }))
  }
  return { editor, guard, unload, write, calls: () => calls }
}

describe('the creation page’s protection', () => {
  it('never asks for an untouched form, or one changed back', async () => {
    const p = page()
    expect(await p.guard.beforeLeave()).toBe(true)
    expect(p.unload()).toBe(false)
    p.editor.setName('Person')
    p.editor.setName('')
    expect(await p.guard.beforeLeave()).toBe(true)
    expect(p.unload()).toBe(false)
    expect(p.guard.asking.value).toBe(false)
  })

  it('asks before leaving with unsaved work: Keep editing stays with everything as it was', async () => {
    const p = page()
    p.write()
    expect(p.unload()).toBe(true) // reload or closing the tab: the browser asks
    const leaving = p.guard.beforeLeave()
    expect(p.guard.asking.value).toBe(true)
    p.guard.answer(false)
    expect(await leaving).toBe(false)
    expect(p.guard.asking.value).toBe(false)
    expect(p.editor.request()).toEqual({ name: 'Person', fields: [{ name: 'email', type: 'string' }] })
  })

  it('leaves only by an explicit Discard', async () => {
    const p = page()
    p.write()
    const leaving = p.guard.beforeLeave()
    p.guard.answer(true)
    expect(await leaving).toBe(true)
    expect(p.guard.asking.value).toBe(false)
    expect(p.unload()).toBe(false) // discarded: a reload as the page goes doesn't ask about it again
  })

  it('keeps the first question when leaving is tried twice (Back, then Back again): it stays', async () => {
    const p = page()
    p.write()
    const first = p.guard.beforeLeave()
    const second = p.guard.beforeLeave()
    expect(await first).toBe(false)
    expect(p.guard.asking.value).toBe(true)
    p.guard.answer(true)
    expect(await second).toBe(true)
  })

  it('never asks after saving, so the way back to the Library is free, and never saves twice', async () => {
    const p = page()
    p.write()
    expect(await p.editor.submit()).toEqual(MADE)
    expect(await p.guard.beforeLeave()).toBe(true)
    expect(p.guard.asking.value).toBe(false)
    expect(p.unload()).toBe(false)
    expect(await p.editor.submit()).toBeNull() // pressed again before the Library opens
    expect(p.calls()).toBe(1)
  })

  it('keeps the draft exactly after a failed Save, and still asks before it’s lost', async () => {
    const p = page(async () => { throw Object.assign(new Error('503'), { statusCode: 503 }) })
    p.write()
    const before = p.editor.draft.value
    expect(await p.editor.submit()).toBeNull()
    expect(p.editor.shown.value).toEqual(['That didn’t work, and nothing was saved. Please try again.'])
    expect(p.editor.name.value).toBe('Person')
    expect(p.editor.draft.value).toBe(before)
    expect(p.unload()).toBe(true)
    const leaving = p.guard.beforeLeave()
    expect(p.guard.asking.value).toBe(true)
    p.guard.answer(false)
    expect(await leaving).toBe(false)
  })

  it('stays while a Save is with the server, never offering Discard, then follows what the server said', async () => {
    let answer!: { resolve: (d: DefinitionDetail) => void; reject: (e: unknown) => void }
    const p = page(() => new Promise((resolve, reject) => { answer = { resolve, reject } }))
    p.write()
    const saving = p.editor.submit()
    expect(await p.guard.beforeLeave()).toBe(false) // held: it may well be saved
    expect(p.guard.held.value).toBe(true)
    expect(p.guard.asking.value).toBe(false) // nothing suggests it was discarded
    expect(p.unload()).toBe(true) // the browser's own question is all a reload allows
    answer.resolve(MADE)
    expect(await saving).toEqual(MADE)
    expect(await p.guard.beforeLeave()).toBe(true) // saved: on to the Library

    const refused = page(() => new Promise((resolve, reject) => { answer = { resolve, reject } }))
    refused.write()
    const trying = refused.editor.submit()
    expect(await refused.guard.beforeLeave()).toBe(false)
    answer.reject(Object.assign(new Error('422'), { statusCode: 422, data: { data: { problems: ['Two properties are called “a”.'] } } }))
    expect(await trying).toBeNull()
    const leaving = refused.guard.beforeLeave() // not saved: the work is still here, so it asks
    expect(refused.guard.asking.value).toBe(true)
    refused.guard.answer(false)
    expect(await leaving).toBe(false)
  })
})
