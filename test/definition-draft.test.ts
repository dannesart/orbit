// A Definition being written, before it becomes its first version (app/definitions/draft.ts). The
// assertions about names and problems are the approved Orbit Studio experiment's (d166c65,
// test/definitions-experiment.test.ts, "Creating a Definition"), unchanged; the experiment tested
// the operations through its in-browser shelf, so they're tested directly here.
import { describe, expect, it } from 'vitest'
import { type FieldType, defineVersion } from '../shared/features/definitions'
import {
  type Draft, addField, blankDraft, childrenOf, draftProblems, fieldsOf, findField, matchesQuery, moveField, nameNotes,
  nameProblem, removeField, updateField,
} from '../app/definitions/draft'

const empty: Draft = { fields: [], nextKey: 0 }
/** A draft with these properties, in order: [name, type], each required. */
const draftOf = (...rows: [string, FieldType][]): Draft =>
  rows.reduce((d, [name, type]) => updateField(addField(d, type), d.nextKey, { name }), empty)
const names = (d: Draft) => d.fields.map((f) => f.name)

describe('Writing a first version', () => {
  it('starts with one unnamed, required text property, which isn’t a version yet', () => {
    expect(blankDraft()).toEqual({ fields: [{ key: 0, name: '', type: 'string', optional: false }], nextKey: 1 })
    expect(draftProblems(blankDraft())).toEqual(['Every property needs a name.'])
  })

  it('needs a name and sound properties, and says so plainly', () => {
    expect(nameProblem('  ')).toBe('Give it a name, such as Person or Invoice.')
    expect(nameProblem('Person')).toBeNull()
    expect(draftProblems(draftOf())).toEqual(['Add at least one property.'])
    expect(draftProblems(draftOf(['', 'string']))).toEqual(['Every property needs a name.'])
    // Orbit's one naming rule (shared with the Designer): refused, never tidied.
    expect(draftProblems(draftOf(['Email', 'string'], ['email', 'string']))).toEqual(['“Email” and “email” differ only in capital letters. Use one name, or two clearly different ones.'])
    expect(draftProblems(draftOf(['Email', 'string'], ['email ', 'string']))).toEqual(['Property names can’t start or end with a space.'])
    expect(draftProblems(draftOf(['a', 'string'], ['a', 'number']))).toEqual(['Two properties are called “a”.'])
    expect(fieldsOf(draftOf([' First name ', 'string']))).toEqual([{ name: ' First name ', type: 'string' }])
    expect(draftProblems(draftOf([' First name ', 'string']))).toEqual(['Property names can’t start or end with a space.'])
  })

  it('warns (never blocks) when a name repeats another or reads like the workspace’s People', () => {
    expect(nameNotes('person', ['Invoice', 'Person'], 'Acme')).toEqual([
      'Another Definition here is called person. They would be two different Definitions with the same name.',
      'This describes information about people. It doesn’t change who belongs to Acme: that’s People.',
    ])
    expect(nameNotes('Invoice line', ['Invoice'], 'Acme')).toEqual([])
  })

  it('becomes exactly the properties Orbit’s model has: optional only when true, nothing else', () => {
    let d = draftOf(['email', 'string'], ['age', 'number'], ['subscribed', 'boolean'])
    d = updateField(d, 1, { optional: true })
    expect(fieldsOf(d)).toEqual([
      { name: 'email', type: 'string' },
      { name: 'age', type: 'number', optional: true },
      { name: 'subscribed', type: 'boolean' },
    ])
    expect(draftProblems(d)).toEqual([])
    // And Orbit makes a version of exactly that.
    expect(defineVersion({ id: 'd', version: 1, name: 'Person', workspaceId: 'w', fields: fieldsOf(d) }).fields).toEqual(fieldsOf(d))
  })
})

describe('Editing the properties', () => {
  it('adds required properties at the end, or at a place, each with its own key', () => {
    const d = addField(draftOf(['a', 'string'], ['c', 'string']), 'number', { index: 1, name: 'b' })
    expect(names(d)).toEqual(['a', 'b', 'c'])
    expect(d.fields[1]).toEqual({ key: 2, name: 'b', type: 'number', optional: false })
    expect(d.nextKey).toBe(3)
  })

  it('changes one property by its key, wherever it is: name, type or requiredness', () => {
    const d = draftOf(['a', 'string'], ['b', 'string'])
    expect(updateField(d, 1, { name: 'bb', type: 'boolean', optional: true }).fields[1]).toEqual({ key: 1, name: 'bb', type: 'boolean', optional: true })
    expect(updateField(d, 1, { name: 'bb' }).fields[0]).toBe(d.fields[0])
  })

  it('removes one property and keeps the rest in order', () => {
    expect(names(removeField(draftOf(['a', 'string'], ['b', 'string'], ['c', 'string']), 1))).toEqual(['a', 'c'])
  })

  it('reorders: the same properties, so the same contract', () => {
    const d = draftOf(['a', 'string'], ['b', 'number'], ['c', 'boolean'])
    const moved = moveField(d, 2, 0)
    expect(names(moved)).toEqual(['c', 'a', 'b'])
    expect(findField(moved, 2)).toMatchObject({ parent: null, index: 0 })
    // Order is for people: Orbit's own comparison sees the same properties.
    expect(new Set(fieldsOf(moved).map((f) => JSON.stringify(f)))).toEqual(new Set(fieldsOf(d).map((f) => JSON.stringify(f))))
  })

  it('finds properties by name, ignoring case, without changing anything', () => {
    const d = draftOf(['firstName', 'string'], ['age', 'number'])
    expect(childrenOf(d, null).filter((f) => matchesQuery(f, 'NAME')).map((f) => f.name)).toEqual(['firstName'])
    expect(childrenOf(d, null).filter((f) => matchesQuery(f, '  ')).length).toBe(2)
  })
})
