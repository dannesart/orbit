// A Definition's personality in the app, apart from its components (no DOM in this repo's tests): its
// appearance (Orbit's icons and colours, drawn for every identifier, with a safe default), changing its
// metadata (readiness, revert, failure keeps edits, protection), the Library (search, grid or list),
// making one with its metadata, the Preview (illustrative, judged by Orbit's own validation, never
// sent), signing out with several pieces of unsaved work, and how the Studio keeps metadata and
// versions apart.
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { type Field, sameFields } from '../shared/features/definitions'
import { DEFAULT_APPEARANCE, DEFINITION_COLORS, DEFINITION_ICONS, appearanceOf } from '../shared/features/definitionAppearance'
import type { DefinitionCatalogue, DefinitionDetail } from '../server/utils/definitions'
import { COLOR_STYLES, ICONS, findIcons } from '../app/definitions/appearance'
import { definitionCatalogue } from '../app/definitions/catalogue'
import { addField, draftFrom, fieldsOf, removeField, updateField } from '../app/definitions/draft'
import { createDefinitionEditor } from '../app/definitions/editor'
import { exampleTree, previewResult, reconcile, resetEntries } from '../app/definitions/example'
import { createLeaveGuard } from '../app/definitions/leaving'
import { libraryViewOf, searchDefinitions } from '../app/definitions/library'
import { createMetadataEditor, metadataProblems } from '../app/definitions/metadataEditor'
import { setSignOutCheck, signOutWith } from '../app/utils/signOut'

const at = '2026-12-06T10:00:00.000Z'
const ABOUT = { name: 'Person', description: 'Someone we stay in touch with.', icon: 'person' as const, color: 'purple' as const }
const DETAIL: DefinitionDetail = { id: 'd1', ...ABOUT, createdAt: at, mayCreateVersions: true, versions: [{ version: 1, name: 'Contact', createdAt: at, fields: [{ name: 'email', type: 'string' }] }] }
const refusal = (status: number, data: Record<string, unknown> = {}) => Object.assign(new Error(String(status)), { statusCode: status, data: { data } })
function deferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((res) => { resolve = res })
  return { promise, resolve }
}

describe('A Definition’s appearance', () => {
  it('draws every icon and colour Orbit offers, and nothing else', () => {
    expect(Object.keys(ICONS)).toEqual([...DEFINITION_ICONS])
    expect(Object.keys(COLOR_STYLES)).toEqual([...DEFINITION_COLORS])
    expect(DEFINITION_ICONS).toHaveLength(56)
    expect(DEFINITION_COLORS).toEqual(['pink', 'purple', 'blue', 'cyan', 'green', 'yellow', 'orange', 'slate'])
  })

  it('keeps every icon it ever offered, first and in the same order: people’s choices are stored by them (#466)', () => {
    expect(DEFINITION_ICONS.slice(0, 24)).toEqual([
      'definition', 'person', 'group', 'building', 'receipt', 'document', 'folder', 'box', 'cart', 'tag', 'card', 'money',
      'calendar', 'clock', 'mail', 'phone', 'pin', 'globe', 'truck', 'star', 'heart', 'flag', 'key', 'chart',
    ])
    for (const icon of ['compass', 'fingerprint', 'message-circle', 'boxes', 'brain', 'target', 'layers', 'network', 'lightbulb', 'sparkles'])
      expect(DEFINITION_ICONS).toContain(icon)
  })

  it('only offers identifiers the database already accepts, each once, with a name of its own and an outline', () => {
    // migrations 011 and 021: icon ~ '^[a-z][a-z0-9-]{0,31}$', so a new icon needs no migration.
    for (const icon of DEFINITION_ICONS) {
      expect(icon).toMatch(/^[a-z][a-z0-9-]{0,31}$/)
      expect(ICONS[icon].paths.length).toBeGreaterThan(0)
    }
    expect(new Set(DEFINITION_ICONS).size).toBe(DEFINITION_ICONS.length)
    const labels = DEFINITION_ICONS.map((icon) => ICONS[icon].label)
    expect(new Set(labels).size).toBe(labels.length)
    for (const icon of DEFINITION_ICONS) expect(appearanceOf({ icon, color: 'blue' })).toEqual({ icon, color: 'blue' })
  })

  it('finds icons by name, identifier or meaning, in the order offered; nothing typed shows them all', () => {
    expect(findIcons('')).toEqual([...DEFINITION_ICONS])
    expect(findIcons('  ')).toEqual([...DEFINITION_ICONS])
    expect(findIcons('idea')).toEqual(['lightbulb'])
    expect(findIcons('Direction')).toEqual(['compass', 'signpost'])
    expect(findIcons('message-circle')).toEqual(['message-circle'])
    expect(findIcons('ai')).toEqual(['brain', 'sparkles'])
    expect(findIcons('light')).toEqual(['lightbulb'])
    expect(findIcons('people')).toEqual(['person', 'group'])
    expect(findIcons('team people')).toEqual(['group'])
    expect(findIcons('zebra')).toEqual([])
  })

  it('starts neutral, and shows anything it doesn’t know as the default', () => {
    expect(DEFAULT_APPEARANCE).toEqual({ icon: 'definition', color: 'slate' })
    expect(appearanceOf(null)).toEqual(DEFAULT_APPEARANCE)
    expect(appearanceOf({ icon: 'rocket', color: 'blue' })).toEqual({ icon: 'definition', color: 'blue' })
    expect(appearanceOf({ icon: 'person', color: '#f0f' })).toEqual({ icon: 'person', color: 'slate' })
  })

  it('follows a Definition into the catalogue, so references show it', () => {
    const answer: DefinitionCatalogue = { mayCreate: true, definitions: [{ id: 'a', name: 'Address', description: 'Where.', icon: 'pin', color: 'green', versions: [{ version: 1, name: 'Address', fields: [{ name: 'street', type: 'string' }] }] }] }
    expect(definitionCatalogue('ws', answer).find('a')).toMatchObject({ description: 'Where.', appearance: { icon: 'pin', color: 'green' } })
  })
})

describe('Changing metadata', () => {
  const editorWith = (save: (r: unknown) => Promise<DefinitionDetail> = async (r) => ({ ...DETAIL, ...(r as object) })) => {
    const requests: unknown[] = []
    const editor = createMetadataEditor({ saved: DETAIL, save: async (r) => { requests.push(r); return save(r) } })
    return { editor, requests }
  }

  it('has nothing to save while unchanged, or changed back', () => {
    const { editor } = editorWith()
    expect([editor.dirty.value, editor.ready.value]).toEqual([false, false])
    editor.edit({ name: 'Contact' })
    expect([editor.dirty.value, editor.ready.value]).toEqual([true, true])
    editor.edit({ name: ' Person ' }) // spaces around it aren't a change
    expect([editor.dirty.value, editor.ready.value]).toEqual([false, false])
    editor.edit({ appearance: { icon: 'star', color: 'purple' } })
    expect(editor.ready.value).toBe(true)
    editor.revert()
    expect([editor.dirty.value, editor.name.value, editor.appearance.value]).toEqual([false, 'Person', { icon: 'person', color: 'purple' }])
  })

  it('isn’t ready while the name or description can’t be saved, and says so in the server’s words', () => {
    const { editor } = editorWith()
    editor.edit({ name: '  ' })
    expect([editor.ready.value, editor.shown.value]).toEqual([false, ['Give it a name, such as Person or Invoice.']])
    editor.edit({ name: 'Person', description: 'x'.repeat(281) })
    expect([editor.ready.value, editor.shown.value]).toEqual([false, ['Keep its description under 280 characters.']])
    expect(metadataProblems('P', 'x'.repeat(280))).toEqual([])
  })

  it('sends exactly { name, description, icon, color }, trimmed, and once saved has nothing left to lose', async () => {
    const { editor, requests } = editorWith()
    editor.edit({ name: ' Contact ', description: ' Anyone we write to. ', appearance: { icon: 'mail', color: 'blue' } })
    const made = await editor.submit()
    expect(requests).toEqual([{ name: 'Contact', description: 'Anyone we write to.', icon: 'mail', color: 'blue' }])
    expect(made).toMatchObject({ name: 'Contact', versions: DETAIL.versions })
    expect([editor.dirty.value, editor.ready.value]).toEqual([false, false])
  })

  it('keeps every edit when a save fails, says why, and can try again', async () => {
    let fail = true
    const { editor, requests } = editorWith(async (r) => { if (fail) throw refusal(403); return { ...DETAIL, ...(r as object) } })
    editor.edit({ name: 'Contact', appearance: { icon: 'mail', color: 'blue' } })
    expect(await editor.submit()).toBeNull()
    expect([editor.name.value, editor.appearance.value, editor.dirty.value]).toEqual(['Contact', { icon: 'mail', color: 'blue' }, true])
    expect(editor.shown.value).toEqual(['Only the owner and stewards can change Definitions here. Nothing was changed.'])
    fail = false
    expect(await editor.submit()).not.toBeNull()
    expect(requests).toHaveLength(2)
  })

  it('is protected while it has unsaved changes, held while saving, and protected again after a discard', async () => {
    const answer = deferred<DefinitionDetail>()
    const { editor } = editorWith(() => answer.promise)
    const guard = createLeaveGuard(() => ({ dirty: editor.dirty.value, saving: editor.saving.value, saved: false }))
    expect(await guard.beforeLeave()).toBe(true)
    editor.edit({ name: 'Contact' })
    const leaving = guard.beforeLeave()
    expect(guard.asking.value).toBe(true)
    guard.answer(true)
    expect(await leaving).toBe(true)
    editor.revert()
    // A form that stays open: new changes are protected again.
    guard.rearm()
    editor.edit({ name: 'Contact' })
    const again = guard.beforeLeave()
    expect(guard.asking.value).toBe(true)
    guard.answer(false)
    expect(await again).toBe(false)
    const saving = editor.submit()
    expect(await guard.beforeLeave()).toBe(false)
    expect(guard.held.value).toBe(true)
    answer.resolve({ ...DETAIL, name: 'Contact' })
    await saving
    expect(await guard.beforeLeave()).toBe(true)
  })
})

describe('The Library', () => {
  const DEFS = [
    { name: 'Address', description: 'Where post reaches someone.' },
    { name: 'Invoice', description: 'A bill.' },
    { name: 'Person', description: 'Someone to reach.' },
  ]
  it('searches names and descriptions, ignoring case and spaces, keeping the Library’s order', () => {
    expect(searchDefinitions(DEFS, '  REACH ').map((d) => d.name)).toEqual(['Address', 'Person'])
    expect(searchDefinitions(DEFS, 'inv').map((d) => d.name)).toEqual(['Invoice'])
    expect(searchDefinitions(DEFS, '').map((d) => d.name)).toEqual(['Address', 'Invoice', 'Person'])
    expect(searchDefinitions(DEFS, 'nothing like it')).toEqual([])
  })
  it('shows a grid unless a list was chosen', () => {
    expect([libraryViewOf('list'), libraryViewOf('grid'), libraryViewOf(null), libraryViewOf('cards')]).toEqual(['list', 'grid', 'grid', 'grid'])
  })
})

describe('Making a Definition with its metadata', () => {
  it('sends its description and appearance with version 1, and counts them as work to protect', async () => {
    const requests: unknown[] = []
    const editor = createDefinitionEditor({ create: async (r) => { requests.push(r); return DETAIL }, workspaceName: () => 'Harbour', existingNames: () => [] })
    expect(editor.dirty.value).toBe(false)
    editor.setAppearance({ icon: 'receipt', color: 'orange' })
    expect(editor.dirty.value).toBe(true)
    editor.setAppearance(DEFAULT_APPEARANCE)
    editor.setDescription('  A bill. ')
    expect(editor.dirty.value).toBe(true)
    editor.setName('Invoice')
    editor.setDraft(updateField(editor.draft.value, 0, { name: 'total', type: 'number' }))
    await editor.submit()
    expect(requests).toEqual([{ name: 'Invoice', description: 'A bill.', icon: 'definition', color: 'slate', fields: [{ name: 'total', type: 'number' }] }])
  })

  it('says where each problem can be fixed', async () => {
    const editor = createDefinitionEditor({ create: async () => DETAIL, workspaceName: () => '', existingNames: () => [] })
    editor.setDescription('x'.repeat(281))
    await editor.submit()
    expect(editor.located.value).toEqual([
      { part: 'general', text: 'Give it a name, such as Person or Invoice.' },
      { part: 'general', text: 'Keep its description under 280 characters.' },
      { part: 'model', text: 'Every property needs a name.' },
    ])
  })
})

describe('The Preview', () => {
  const ADDRESS: DefinitionCatalogue = { mayCreate: true, definitions: [{ id: 'a', name: 'Address', description: '', icon: 'pin', color: 'green', versions: [{ version: 1, name: 'Address', fields: [{ name: 'city', type: 'string' }] }] }] }
  const catalogue = definitionCatalogue('ws', ADDRESS)
  const FIELDS: Field[] = [
    { name: 'name', type: 'string' },
    { name: 'age', type: 'number', optional: true },
    { name: 'home', type: 'reference', definition: { id: 'a', version: 1 } },
  ]
  const draft = draftFrom({ fields: FIELDS })

  it('makes a neutral example of the whole contract, through references, that fits it', () => {
    const entries = resetEntries(draft.fields, catalogue.resolve)
    const result = previewResult(draft.fields, entries, null, catalogue.context)
    expect(result.data).toEqual({ name: 'Example text', age: 1, home: { city: 'Example text' } })
    expect([result.issues, result.unavailable]).toEqual([[], []])
    expect(exampleTree(draft.fields, catalogue.resolve).map((n) => n.kind)).toEqual(['value', 'value', 'reference'])
  })

  it('shows what Orbit refuses: a required property left out, a wrong type, something extra', () => {
    let entries = resetEntries(draft.fields, catalogue.resolve)
    entries = { ...entries, 0: { ...entries[0]!, given: false }, 1: { ...entries[1]!, value: 'twelve', edited: true } }
    const result = previewResult(draft.fields, entries, { name: 'nickname', text: 'Al' }, catalogue.context)
    expect(result.issues).toEqual(['name is missing, and it’s required.', 'age should be a number, not text.', 'nickname isn’t one of its properties, so it isn’t accepted.'])
    expect(result.data).not.toHaveProperty('name') // left out is absent, never empty
  })

  it('keeps what was typed as the contract changes, and says when a reference can’t be checked', () => {
    let entries = resetEntries(draft.fields, catalogue.resolve)
    entries = { ...entries, 0: { ...entries[0]!, value: 'Ada', edited: true } }
    const renamed = updateField(draft, 0, { name: 'full name' })
    expect(reconcile(entries, renamed.fields, catalogue.resolve)[0]).toMatchObject({ value: 'Ada' })
    const missing = updateField(draft, 2, { definition: { id: 'a', version: 9 } })
    expect(previewResult(missing.fields, resetEntries(missing.fields, catalogue.resolve), null, catalogue.context).unavailable).toEqual(['home refers to a · v9, which can’t be found here.'])
    expect(sameFields(fieldsOf(removeField(draft, 1)), FIELDS)).toBe(false)
  })

  it('is never sent, kept or needed to publish: no request or storage in the Preview', () => {
    const root = join(import.meta.dirname, '..')
    for (const file of ['app/definitions/LivePreview.vue', 'app/definitions/ExampleInputs.vue', 'app/definitions/ResultTree.vue', 'app/definitions/example.ts']) {
      const source = readFileSync(join(root, file), 'utf8')
      expect(source, file).not.toMatch(/\$fetch|useFetch|localStorage|sessionStorage|indexedDB/)
    }
    // Neither editor waits for it: submitting never looks at an example.
    for (const file of ['app/definitions/editor.ts', 'app/definitions/versionEditor.ts']) {
      expect(readFileSync(join(root, file), 'utf8'), file).not.toMatch(/example/i)
    }
  })
})

describe('Signing out with unsaved work in more than one place', () => {
  it('asks each in turn, and stops at the first that says not yet', async () => {
    const asked: string[] = []
    const steps = { endSession: async () => { asked.push('ended') }, forget: () => {}, goToSignIn: async () => {} }
    const stopA = setSignOutCheck(async () => { asked.push('metadata'); return true })
    let model = false
    const stopB = setSignOutCheck(async () => { asked.push('model'); return model })
    expect(await signOutWith(steps)).toBe(false)
    expect(asked).toEqual(['metadata', 'model'])
    model = true
    expect(await signOutWith(steps)).toBe(true)
    expect(asked.slice(2)).toEqual(['metadata', 'model', 'ended'])
    stopA()
    stopB()
    asked.length = 0
    expect(await signOutWith(steps)).toBe(true)
    expect(asked).toEqual(['ended'])
  })
})

describe('The Studio', () => {
  const root = join(import.meta.dirname, '..')
  const source = (f: string) => readFileSync(join(root, f), 'utf8')

  it('keeps metadata and versions apart: their own forms, requests and Save', () => {
    const general = source('app/definitions/DefinitionGeneral.vue')
    expect(general).toContain("method: 'PATCH'")
    expect(general).not.toContain('/versions') // never publishes a version
    expect(general).toContain(':disabled="!ready"')
    const draft = source('app/definitions/NextVersion.vue')
    expect(draft).toContain('/versions')
    expect(draft).not.toContain("'PATCH'")
    const page = source('app/pages/w/[id]/definitions/[definitionId].vue')
    for (const part of ["key: 'general'", "key: 'model'", "key: 'preview'"]) expect(page).toContain(part)
    expect(page).toContain('<DefinitionGeneral')
    expect(page).toContain('<LivePreview')
  })

  it('shows a Definition’s identity wherever it appears, through one tile', () => {
    for (const file of ['app/pages/w/[id]/definitions/index.vue', 'app/pages/w/[id]/definitions/[definitionId].vue', 'app/definitions/PropertyToolbox.vue', 'app/definitions/PropertyTree.vue', 'app/definitions/ContractTree.vue', 'app/definitions/ExampleInputs.vue']) {
      expect(source(file), file).toContain('<DefinitionTile')
    }
  })
})
