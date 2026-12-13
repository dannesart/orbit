// Composing Definitions in the editors, apart from their components (no DOM in this repo's tests): the
// workspace's catalogue (exact resolution, labels, nothing foreign), Orbit's checks of a draft with
// local objects and references, what changes between versions (nested, moved, repointed) and what
// doesn't (order at any level), what's sent, Save readiness, leave protection, and how the builder
// and pages are wired to the catalogue.
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { type Field, MAX_OBJECT_LEVELS } from '../shared/features/definitions'
import type { DefinitionCatalogue, DefinitionDetail, DefinitionVersionView } from '../server/utils/definitions'
import { definitionCatalogue } from '../app/definitions/catalogue'
import {
  addField, changeWords, changesFrom, draftFrom, draftProblems, fieldsOf, findField, moveField, onlyReordered, placesFor, removeField, updateField,
} from '../app/definitions/draft'
import { createDefinitionEditor } from '../app/definitions/editor'
import { hasUnsavedWork } from '../app/definitions/leaving'
import { createVersionEditor } from '../app/definitions/versionEditor'

const WS = 'ws-1'
const ADDRESS = 'a0000000-0000-4000-8000-000000000001'
const PHONE = 'a0000000-0000-4000-8000-000000000002'
const ANSWER: DefinitionCatalogue = {
  mayCreate: true,
  definitions: [
    { id: ADDRESS, name: 'Address', description: '', icon: 'definition' as const, color: 'slate' as const, versions: [
      { version: 1, name: 'Address', fields: [{ name: 'street', type: 'string' }, { name: 'city', type: 'string' }] },
      { version: 2, name: 'Postal address', fields: [{ name: 'street', type: 'string' }, { name: 'city', type: 'string' }] },
    ] },
    { id: PHONE, name: 'Phone', description: '', icon: 'definition' as const, color: 'slate' as const, versions: [{ version: 1, name: 'Phone', fields: [{ name: 'number', type: 'string' }] }] },
  ],
}
const catalogue = definitionCatalogue(WS, ANSWER)
const at = '2026-12-06T10:00:00.000Z'
const PERSON: DefinitionVersionView = { version: 1, name: 'Person', createdAt: at, fields: [
  { name: 'email', type: 'string' },
  { name: 'contact', type: 'object', fields: [
    { name: 'phone', type: 'string', optional: true },
    { name: 'address', type: 'reference', definition: { id: ADDRESS, version: 1 } },
  ] },
] }
const detail = (...fields: Field[][]): DefinitionDetail => ({
  id: 'p', name: 'Person', description: '', icon: 'definition', color: 'slate', createdAt: at, mayCreateVersions: true, versions: fields.map((f, i) => ({ version: i + 1, name: 'Person', createdAt: at, fields: f })),
})
/** The key of the property at `path` in a draft. */
const keyAt = (draft: ReturnType<typeof draftFrom>, ...path: string[]) => {
  let parent: number | null = null
  let key = -1
  for (const name of path) {
    const level: readonly { key: number; name: string; fields?: unknown }[] = parent === null ? draft.fields : findField(draft, parent)!.field.fields ?? []
    key = level.find((f) => f.name === name)!.key
    parent = key
  }
  return key
}

describe('The workspace’s catalogue', () => {
  it('resolves exactly the version named, never another, and names it by that version’s own name', () => {
    expect(catalogue.resolve({ id: ADDRESS, version: 2 })).toMatchObject({ id: ADDRESS, version: 2, name: 'Postal address', workspaceId: WS })
    expect(catalogue.resolve({ id: ADDRESS, version: 3 })).toBeNull()
    expect(catalogue.label({ id: ADDRESS, version: 1 })).toBe('Address · v1')
    expect(catalogue.label({ id: ADDRESS, version: 2 })).toBe('Postal address · v2')
    // Anything the server didn't send (another workspace's, or nothing) is named only by what's held.
    expect(catalogue.label({ id: 'b0000000-0000-4000-8000-000000000009', version: 1 })).toBe('b0000000-0000-4000-8000-000000000009 · v1')
    expect(catalogue.find(PHONE)?.versions.map((v) => v.version)).toEqual([1])
    expect(definitionCatalogue(WS, null).blocks).toEqual([])
  })
})

describe('Orbit’s checks of a composed draft', () => {
  it('accepts local objects and references that resolve here', () => {
    expect(draftProblems(draftFrom(PERSON), catalogue.context)).toEqual([])
  })

  it('says when a reference can’t be found here, or a contract would go too deep, in Orbit’s words', () => {
    const missing = updateField(draftFrom(PERSON), keyAt(draftFrom(PERSON), 'contact', 'address'), { definition: { id: ADDRESS, version: 9 } })
    expect(draftProblems(missing, catalogue.context)).toEqual([`contact › address refers to ${ADDRESS} · v9, which can’t be found here.`])
    // Without the catalogue, no reference resolves: the editors always pass it.
    expect(draftProblems(draftFrom(PERSON))).toHaveLength(1)
    const deep: Field[] = [{ name: 'leaf', type: 'string' }]
    let nested = deep
    for (let i = 0; i < MAX_OBJECT_LEVELS - 1; i++) nested = [{ name: `l${i}`, type: 'object', fields: nested }]
    const deepAnswer: DefinitionCatalogue = { mayCreate: true, definitions: [{ id: PHONE, name: 'Deep', description: '', icon: 'definition' as const, color: 'slate' as const, versions: [{ version: 1, name: 'Deep', fields: nested }] }] }
    const draft = addField(draftFrom({ fields: [{ name: 'x', type: 'string' }] }), 'reference', { name: 'deep', definition: { id: PHONE, version: 1 } })
    expect(draftProblems(draft, definitionCatalogue(WS, deepAnswer).context)).toEqual([expect.stringContaining('would nest 17 levels deep')])
  })

  it('applies the naming rule within each object', () => {
    let draft = draftFrom(PERSON)
    draft = addField(draft, 'string', { parent: keyAt(draft, 'contact'), name: 'Phone' })
    expect(draftProblems(draft, catalogue.context)).toEqual(['In contact: “phone” and “Phone” differ only in capital letters. Use one name, or two clearly different ones.'])
  })
})

describe('What changes in a composed contract', () => {
  it('lists nested additions, removals, moves and a repointed reference, in words naming exact versions', () => {
    const base = draftFrom(PERSON)
    const contact = keyAt(base, 'contact')
    const address = keyAt(base, 'contact', 'address')
    expect(changesFrom(PERSON, addField(base, 'number', { parent: contact, name: 'ext' }))).toEqual([{ kind: 'added', path: ['contact', 'ext'], type: 'number' }])
    expect(changesFrom(PERSON, removeField(base, keyAt(base, 'contact', 'phone')))).toEqual([{ kind: 'removed', path: ['contact', 'phone'] }])
    expect(changesFrom(PERSON, moveField(base, keyAt(base, 'email'), 0, contact))).toEqual([{ kind: 'moved', from: ['email'], path: ['contact', 'email'] }])
    const repointed = changesFrom(PERSON, updateField(base, address, { definition: { id: ADDRESS, version: 2 } }))
    expect(repointed).toEqual([{ kind: 'repointed', path: ['contact', 'address'], from: { id: ADDRESS, version: 1 }, to: { id: ADDRESS, version: 2 } }])
    expect(changeWords(repointed[0]!, catalogue.label)).toBe('Changes contact › address from Address · v1 to Postal address · v2')
    expect(changeWords({ kind: 'added', path: ['contact', 'home'], type: 'reference' })).toBe('Adds contact › home (definition)')
    expect(changeWords({ kind: 'added', path: ['meta'], type: 'object' })).toBe('Adds meta (object)')
  })

  it('treats reordering at any level as no change', () => {
    const base = draftFrom(PERSON)
    const nested = moveField(base, keyAt(base, 'contact', 'address'), 0)
    expect(changesFrom(PERSON, nested)).toEqual([])
    expect(onlyReordered(PERSON, nested)).toBe(true)
    expect(onlyReordered(PERSON, base)).toBe(false)
  })

  it('offers every object a property could move into, never itself or what’s inside it', () => {
    const base = draftFrom(PERSON)
    expect(placesFor(base, keyAt(base, 'email')).map((p) => p.path)).toEqual([[], ['contact']])
    expect(placesFor(base, keyAt(base, 'contact')).map((p) => p.path)).toEqual([[]])
  })
})

describe('Making and versioning composed Definitions', () => {
  it('sends a new Definition’s local objects and exact references as Orbit’s model has them', async () => {
    const requests: unknown[] = []
    const editor = createDefinitionEditor({
      create: async (r) => { requests.push(r); return detail(r.fields) },
      workspaceName: () => 'Harbour', existingNames: () => [], context: () => catalogue.context,
    })
    editor.setName('Person')
    let d = updateField(editor.draft.value, 0, { name: 'email' })
    d = addField(d, 'object', { name: 'contact' })
    d = addField(d, 'reference', { parent: d.nextKey - 1, name: 'home', definition: { id: PHONE, version: 1 } })
    editor.setDraft(d)
    expect(editor.problems.value).toEqual([])
    expect(await editor.submit()).not.toBeNull()
    expect(requests).toEqual([{ name: 'Person', description: '', icon: 'definition', color: 'slate', fields: [
      { name: 'email', type: 'string' },
      { name: 'contact', type: 'object', fields: [{ name: 'home', type: 'reference', definition: { id: PHONE, version: 1 } }] },
    ] }])
  })

  it('isn’t ready until something in the contract changes: repointing a reference is a change, nested reordering isn’t', async () => {
    const requests: unknown[] = []
    const editor = createVersionEditor({ base: PERSON, publish: async (r) => { requests.push(r); return detail(PERSON.fields, r.fields) }, context: () => catalogue.context })
    const base = editor.draft.value
    editor.setDraft(moveField(base, keyAt(base, 'contact', 'address'), 0))
    expect([editor.unchanged.value, editor.reordered.value, editor.ready.value, editor.dirty.value]).toEqual([true, true, false, false])
    editor.setDraft(updateField(base, keyAt(base, 'contact', 'address'), { definition: { id: ADDRESS, version: 2 } }))
    expect([editor.unchanged.value, editor.ready.value, editor.dirty.value]).toEqual([false, true, true])
    expect(await editor.submit()).not.toBeNull()
    expect((requests[0] as { fields: Field[] }).fields[1]).toEqual({ name: 'contact', type: 'object', fields: [
      { name: 'phone', type: 'string', optional: true }, { name: 'address', type: 'reference', definition: { id: ADDRESS, version: 2 } },
    ] })
  })

  it('isn’t ready while a reference can’t be found here, whatever else changed', () => {
    const editor = createVersionEditor({ base: PERSON, publish: async () => detail(PERSON.fields), context: () => catalogue.context })
    const base = editor.draft.value
    editor.setDraft(updateField(base, keyAt(base, 'contact', 'address'), { definition: { id: ADDRESS, version: 7 } }))
    expect(editor.ready.value).toBe(false)
    expect(editor.shown.value).toEqual([`contact › address refers to ${ADDRESS} · v7, which can’t be found here.`])
  })

  it('protects a new Definition with only a reference or an object in it', () => {
    const blank = createDefinitionEditor({ create: async () => detail([]), workspaceName: () => '', existingNames: () => [] }).draft.value
    expect(hasUnsavedWork('', blank)).toBe(false)
    expect(hasUnsavedWork('', addField(blank, 'reference', { definition: { id: ADDRESS, version: 1 } }))).toBe(true)
    expect(hasUnsavedWork('', addField(blank, 'object'))).toBe(true)
  })
})

describe('The builder and pages', () => {
  const root = join(import.meta.dirname, '..')
  const source = (f: string) => readFileSync(join(root, f), 'utf8')

  it('builds with the workspace’s catalogue everywhere a model is made, and checks drafts against it', () => {
    const newPage = source('app/pages/w/[id]/definitions/new.vue')
    expect(newPage).toContain('definitions/catalogue')
    expect(newPage).toContain(':catalogue="catalogue"')
    expect(newPage).toContain('<DefinitionCreator')
    const creator = source('app/definitions/DefinitionCreator.vue')
    expect(creator).toContain(':catalogue="catalogue"')
    expect(creator).toContain('context: () => props.catalogue.context')
    // Mapping Studio makes a Definition the same way, never another.
    expect(source('app/mappings/CreateDefinition.vue')).toContain('<DefinitionCreator')
    const draft = source('app/definitions/NextVersion.vue')
    expect(draft).toContain(':catalogue="catalogue"')
    expect(draft).toContain('context: () => props.catalogue.context')
    expect(draft).toContain('changeWords(c, catalogue.label)')
    const page = source('app/pages/w/[id]/definitions/[definitionId].vue')
    expect(page).toContain('<ContractTree')
    expect(page).toContain(':catalogue="catalogue"')
  })

  it('offers objects and exact versions of the workspace’s own Definitions, and never upgrades a reference by itself', () => {
    const toolbox = source('app/definitions/PropertyToolbox.vue')
    expect(toolbox).toContain("const BASIC: PropertyType[] = ['string', 'number', 'boolean', 'object']")
    expect(toolbox).toContain('data-block-version')
    const tree = source('app/definitions/PropertyTree.vue')
    // Another version only on purpose ("Use version N"), and opening a referenced version never leaves the draft.
    expect(tree).toContain('data-use-version')
    expect(tree).toMatch(/data-open-reference|target="_blank"/)
    expect(tree).toMatch(/:href="b\.versionHref\(f\.definition!\)" target="_blank"/)
    // References unfold read-only, through the contract tree.
    expect(tree).toContain('<ContractTree')
  })
})
