// The Definitions Library's behaviour, apart from its components (no DOM in this repo's tests): what
// the Library shows while it asks, and making a Definition (what's sent, what's in the way, saving
// once, and saying truthfully what the server answered).
import { describe, expect, it } from 'vitest'
import type { DefinitionDetail } from '../server/utils/definitions'
import { addField, updateField } from '../app/definitions/draft'
import { createDefinitionEditor } from '../app/definitions/editor'
import { definitionPath, libraryPath, libraryState, newDefinitionPath, propertyCount } from '../app/definitions/library'

const LIBRARY = { definitions: [{ id: 'd1', name: 'Person', description: '', icon: 'definition' as const, color: 'slate' as const, version: 1, properties: 2, createdAt: '2026-12-02T10:00:00.000Z' }], mayCreate: true }
const MADE: DefinitionDetail = { id: 'd1', name: 'Person', description: '', icon: 'definition' as const, color: 'slate' as const, createdAt: '2026-12-02T10:00:00.000Z', versions: [{ version: 1, name: 'Person', fields: [{ name: 'email', type: 'string' }], createdAt: '2026-12-02T10:00:00.000Z' }], mayCreateVersions: true }

describe('the Library’s states', () => {
  it('is loading, failed, empty or listed: an empty list only ever as the server’s answer', () => {
    expect(libraryState(true, null, undefined)).toBe('loading')
    expect(libraryState(false, null, undefined)).toBe('failed') // finished without an answer: not "empty"
    expect(libraryState(false, new Error('503'), undefined)).toBe('failed')
    expect(libraryState(false, new Error('503'), { definitions: [], mayCreate: true })).toBe('failed') // an error is never shown as empty
    expect(libraryState(false, null, { definitions: [], mayCreate: false })).toBe('empty')
    expect(libraryState(true, null, LIBRARY)).toBe('listed') // refreshing keeps what's shown
    expect(libraryState(false, null, LIBRARY)).toBe('listed')
  })

  it('has its own places in the workspace, and counts properties in words', () => {
    expect(libraryPath('w1')).toBe('/w/w1/definitions')
    expect(newDefinitionPath('w1')).toBe('/w/w1/definitions/new')
    expect(definitionPath('w1', 'd1')).toBe('/w/w1/definitions/d1')
    expect([propertyCount(1), propertyCount(3)]).toEqual(['1 property', '3 properties'])
  })
})

function editorWith(create: (r: unknown) => Promise<DefinitionDetail> = async () => MADE, existing: string[] = []) {
  const requests: unknown[] = []
  const editor = createDefinitionEditor({
    create: async (request) => { requests.push(request); return create(request) },
    workspaceName: () => 'Harbour',
    existingNames: () => existing,
  })
  return { editor, requests }
}

describe('making a Definition', () => {
  it('sends exactly { name, description, icon, color, fields }: the name trimmed, the properties as Orbit’s model has them', async () => {
    const { editor, requests } = editorWith()
    editor.setName('  Person ')
    let d = updateField(editor.draft.value, 0, { name: 'email' })
    d = updateField(addField(d, 'boolean'), 1, { name: 'subscribed', optional: true })
    editor.setDraft(d)
    expect(await editor.submit()).toEqual(MADE)
    expect(requests).toEqual([{ name: 'Person', description: '', icon: 'definition', color: 'slate', fields: [{ name: 'email', type: 'string' }, { name: 'subscribed', type: 'boolean', optional: true }] }])
    expect(Object.keys(requests[0] as object)).toEqual(['name', 'description', 'icon', 'color', 'fields'])
  })

  it('says nothing is wrong until Save is pressed, then what is, in Orbit’s words, and sends nothing', async () => {
    const { editor, requests } = editorWith()
    expect(editor.shown.value).toEqual([])
    expect(await editor.submit()).toBeNull()
    expect(editor.shown.value).toEqual(['Give it a name, such as Person or Invoice.', 'Every property needs a name.'])
    editor.setName('Person')
    editor.setDraft(updateField(addField(updateField(editor.draft.value, 0, { name: 'Email' }), 'string'), 1, { name: 'email' }))
    expect(editor.shown.value).toEqual(['“Email” and “email” differ only in capital letters. Use one name, or two clearly different ones.'])
    expect(requests).toEqual([])
  })

  it('saves once however often Save is pressed, and is saving until the server answers', async () => {
    let finish!: (d: DefinitionDetail) => void
    const { editor, requests } = editorWith(() => new Promise((resolve) => { finish = resolve }))
    editor.setName('Person')
    editor.setDraft(updateField(editor.draft.value, 0, { name: 'email' }))
    const first = editor.submit()
    expect(editor.saving.value).toBe(true)
    expect(await editor.submit()).toBeNull()
    finish(MADE)
    expect(await first).toEqual(MADE)
    expect(requests).toHaveLength(1)
    expect(editor.saving.value).toBe(false)
  })

  it('shows the server’s own words when it refuses, and never reports a failure as saved', async () => {
    const refusal = Object.assign(new Error('422'), { statusCode: 422, data: { statusMessage: 'Two properties are called “a”.', data: { reason: 'invalid_fields', problems: ['Two properties are called “a”.'] } } })
    const cases: [unknown, string[]][] = [
      [refusal, ['Two properties are called “a”.']],
      [Object.assign(new Error('403'), { statusCode: 403, data: { statusMessage: 'Only the owner and stewards can make Definitions here.' } }), ['Only the owner and stewards can make Definitions here.']],
      [Object.assign(new Error('401'), { statusCode: 401 }), ['You’ve been signed out. Sign in again to make it; nothing was saved.']],
      [Object.assign(new Error('404'), { statusCode: 404 }), ['This workspace can’t be found any more. Nothing was saved.']],
      [new TypeError('Failed to fetch'), ['That didn’t work, and nothing was saved. Please try again.']],
    ]
    for (const [error, words] of cases) {
      const { editor } = editorWith(async () => { throw error })
      editor.setName('Person')
      editor.setDraft(updateField(editor.draft.value, 0, { name: 'a' }))
      expect(await editor.submit()).toBeNull()
      expect(editor.shown.value).toEqual(words)
      expect(editor.saving.value).toBe(false)
      // Any change clears what the server said: it was about what was sent then.
      editor.setName('Person 2')
      expect(editor.shown.value).toEqual([])
    }
  })

  it('notes, never blocks, a name another Definition here already has', () => {
    const { editor } = editorWith(undefined, ['Person'])
    editor.setName('person')
    expect(editor.notes.value).toEqual([
      'Another Definition here is called person. They would be two different Definitions with the same name.',
      'This describes information about people. It doesn’t change who belongs to Harbour: that’s People.',
    ])
  })
})
