// Final expression editor polish (Mission #39B, Related to #39): the whole value's example result in
// the inspector footer, each outcome kept apart; compact summaries counted from the expression tree,
// the full description kept; the example's Record named; Adjust on fixed text too. Presentation only:
// nothing here changes a Mapping or what a Transform version can do.
import * as vue from 'vue'
import { renderToString } from 'vue/server-renderer'
import { describe, expect, it, vi } from 'vitest'
import { orbitTransformV2, orbitTransformV3, orbitTransformV4, resolverIn } from '../shared/features/features'
import type { Expression, Mapping, MappingFeature } from '../shared/features/mappings'
import { DEFINITIONS, INITIAL_MAPPING, WORKSPACE } from '../app/dev/features/experiment'
import { CANDIDATE_AMARA, CANDIDATE_TO_ACCOUNT, CANDIDATE_TOMASZ } from '../app/dev/features/realistic'
import { draftFrom, initialConfiguration } from '../app/dev/designer/config'
import type { Piece } from '../app/dev/designer/parts'
import { READING, readingOf } from '../app/dev/designer/reading'
import { placeResult } from '../app/dev/designer/result'
import { propertyRows } from '../app/dev/designer/rows'
import { findNode, howDetail, howWords, outputTree } from '../app/dev/designer/studio'
import { compactProperty, compactSource, compositionOf, describeSource } from '../app/dev/designer/summary'
import { transformView } from '../app/dev/designer/view'
import { renderSurface } from './surfaces'

vi.setConfig({ testTimeout: 60_000 })

const prop = (name: string): Expression => ({ kind: 'property', name })
const lit = (value: string): Expression => ({ kind: 'literal', value })
const call = (fn: string, ...args: unknown[]) => ({ kind: 'call', fn, args }) as unknown as Expression
const join = (items: Expression[], separator = '') => call('join', { kind: 'list', items }, lit(separator))
const sourceOf = (mapping: Mapping, name: string) => mapping.properties.find((p) => p.name === name)!.source
const viewOf = (feature: MappingFeature, mapping: Mapping, record: unknown) => {
  const config = initialConfiguration([], mapping)
  const draft = draftFrom(config)
  return { config, draft, view: transformView(config, draft, { feature, workspaceId: WORKSPACE }, JSON.stringify(record)) }
}

describe('compact summaries are counted from the expression tree', () => {
  it('initials: 2 values · 6 adjustments; username: 2 values · 3 adjustments (the separator isn’t a part)', () => {
    expect(compactSource(sourceOf(CANDIDATE_TO_ACCOUNT, 'initials')).words).toBe('2 values · 6 adjustments')
    expect(compactSource(sourceOf(CANDIDATE_TO_ACCOUNT, 'username')).words).toBe('2 values · 3 adjustments')
    expect(compositionOf(sourceOf(CANDIDATE_TO_ACCOUNT, 'username'))).toEqual({ values: 2, texts: 0, adjustments: 3, other: false })
  })

  it('simple mappings keep their words, and the detail is always the full description', () => {
    for (const source of [prop('legalFirstName'), call('trim', prop('firstName')), sourceOf(INITIAL_MAPPING, 'fullName'), sourceOf(CANDIDATE_TO_ACCOUNT, 'displayName')]) {
      const c = compactSource(source)
      expect(c).toEqual({ words: describeSource(source), detail: describeSource(source), compact: false })
    }
    const initials = compactSource(sourceOf(CANDIDATE_TO_ACCOUNT, 'initials'))
    expect(initials.detail).toBe(describeSource(sourceOf(CANDIDATE_TO_ACCOUNT, 'initials')))
    expect(initials.compact).toBe(true)
  })

  it('fixed texts are counted, and many parts are compact too; anything the counts can’t say stays described', () => {
    const many = join([prop('a'), lit(' '), prop('b'), lit(' '), prop('c')])
    expect(compactSource(many).words).toBe('3 values · 2 fixed texts')
    expect(compactSource(call('uppercase', call('lowercase', call('trim', lit(' x '))))).words).toBe('0 values · 1 fixed text · 3 adjustments')
    const odd = call('concat', prop('a'), prop('b'), prop('c'), prop('d'))
    expect(compositionOf(odd).other).toBe(true)
    expect(compactSource(odd).compact).toBe(false)
  })

  it('the Output tree, an object’s rows and the Designer’s rows show the counts, with the full description beside them', () => {
    const { draft, view } = viewOf(orbitTransformV4, CANDIDATE_TO_ACCOUNT, CANDIDATE_AMARA)
    const tree = outputTree(view.target.definition, draft.properties, view.review, view.reading.resolve)
    const initials = findNode(tree, ['initials'])!
    expect(howWords(initials)).toBe('2 values · 6 adjustments')
    expect(howDetail(initials)).toBe(describeSource(sourceOf(CANDIDATE_TO_ACCOUNT, 'initials')))
    expect(howWords(findNode(tree, ['givenName'])!)).toBe('legalFirstName')
    const rows = propertyRows(draft, view.review, { output: view.output, example: view.example })
    const row = rows.find((r) => r.name === 'username')!
    expect(row.summary).toBe('2 values · 3 adjustments')
    expect(row.detail).toBe(describeSource(sourceOf(CANDIDATE_TO_ACCOUNT, 'username')))
    expect(row.label).toContain(row.detail) // a screen reader hears it in full
  })

  it('problems are never hidden by a count: a v3 draft keeps its problem beside the compact words', () => {
    const { draft, view } = viewOf(orbitTransformV3, CANDIDATE_TO_ACCOUNT, CANDIDATE_AMARA)
    const node = findNode(outputTree(view.target.definition, draft.properties, view.review, view.reading.resolve), ['initials'])!
    expect(howWords(node)).toBe('2 values · 6 adjustments')
    expect(node.status).toBe('problem')
    expect(node.problem).toMatch(/Transform v3 doesn’t support/)
  })
})

describe('the whole value’s example result: each outcome kept apart', () => {
  const resolve = resolverIn(DEFINITIONS, WORKSPACE)
  const v4 = readingOf(orbitTransformV4, resolve)
  const setup = (record: unknown) => viewOf(orbitTransformV4, CANDIDATE_TO_ACCOUNT, record).view
  const pieceOf = (draft: ReturnType<typeof draftFrom>, name: string) => draft.properties.find((p) => p.name === name)!.piece

  it('AO and TW; amara.okafor-lindqvist and tomasz.wiśniewski', () => {
    const { draft } = viewOf(orbitTransformV4, CANDIDATE_TO_ACCOUNT, CANDIDATE_AMARA)
    for (const [record, initials, username] of [[CANDIDATE_AMARA, 'AO', 'amara.okafor-lindqvist'], [CANDIDATE_TOMASZ, 'TW', 'tomasz.wiśniewski']] as const) {
      const view = setup(record)
      expect(placeResult(pieceOf(draft, 'initials'), ['initials'], view.review, view.input, view.example, v4)).toEqual({ kind: 'value', value: initials })
      expect(placeResult(pieceOf(draft, 'username'), ['username'], view.review, view.input, view.example, v4)).toEqual({ kind: 'value', value: username })
    }
  })

  it('empty text is a value; absent is none; no example and an invalid expression say so', () => {
    const view = setup(CANDIDATE_TOMASZ)
    const empty: Piece = { kind: 'text', value: '', steps: [] }
    expect(placeResult(empty, ['displayName'], view.review, view.input, view.example, v4)).toEqual({ kind: 'value', value: '' })
    // Tomasz has no offer at all, so a value read from inside it is absent (left out), not empty: what's missing is the offer
    const fromOffer: Piece = { kind: 'nested', path: ['offer', 'hiringManagerFullName'], steps: ['trim'] }
    expect(placeResult(fromOffer, ['displayName'], view.review, view.input, view.example, v4)).toEqual({ kind: 'absent', what: ['offer'] })
    expect(placeResult(empty, ['displayName'], view.review, view.input, { problem: 'Candidate: Tomasz’s data isn’t valid JSON, so there’s no example to preview with.', details: [] }, v4))
      .toEqual({ kind: 'no_example', why: 'Candidate: Tomasz’s data isn’t valid JSON, so there’s no example to preview with.' })
    const unknown: Piece = { kind: 'field', name: 'noSuchField', steps: ['uppercase'] }
    expect(placeResult(unknown, ['displayName'], view.review, view.input, view.example, v4)).toEqual({ kind: 'invalid', why: 'The input has no field “noSuchField”.' })
    expect(placeResult(null, ['displayName'], view.review, view.input, view.example, v4)).toEqual({ kind: 'not_set' })
  })

  it('a version that can’t run the expression: the review’s finding at that place, so no result', () => {
    const { draft, view } = viewOf(orbitTransformV3, CANDIDATE_TO_ACCOUNT, CANDIDATE_AMARA)
    const r = placeResult(pieceOf(draft, 'initials'), ['initials'], view.review, view.input, view.example, view.reading)
    expect(r.kind).toBe('invalid')
    expect('why' in r && r.why).toMatch(/Transform v3 doesn’t support/)
  })
})

describe('the inspector', () => {
  async function inspector(feature: MappingFeature, mapping: Mapping, at: string[], record: unknown = CANDIDATE_AMARA, draftOf = (d: ReturnType<typeof draftFrom>) => d) {
    const StudioInspector = (await import('../app/dev/designer/StudioInspector.vue')).default
    const config = initialConfiguration([], mapping)
    const draft = draftOf(draftFrom(config))
    const view = transformView(config, draft, { feature, workspaceId: WORKSPACE }, JSON.stringify(record))
    const node = findNode(outputTree(view.target.definition, draft.properties, view.review, view.reading.resolve), at)!
    const app = vue.createSSRApp(StudioInspector, {
      node, field: view.review.fields.find((f) => f.name === at[0])!, draft, review: view.review, input: view.input, example: view.example, output: view.target.definition,
      label: (ref: { id: string; version: number }) => `${ref.id} · v${ref.version}`,
    })
    app.provide(READING, vue.ref(view.reading))
    const problems: string[] = []
    app.config.warnHandler = (message) => { problems.push(message) }
    const html = (await renderToString(app)).replace(/<!--[\s\S]*?-->|<wbr>/g, '')
    if (problems.length) throw new Error(problems.join(' | '))
    return html
  }
  const footer = (html: string) => html.slice(html.indexOf('<footer'))

  it('keeps the whole value’s example result in the footer, beside Done', async () => {
    const html = footer(await inspector(orbitTransformV4, CANDIDATE_TO_ACCOUNT, ['initials']))
    expect(html).toMatch(/data-inspector-result="value"/)
    expect(html).toContain('Example result')
    expect(html).toMatch(/>AO</)
    expect(html).toContain('Nothing is run')
    expect(html).toContain('data-editor-done')
  })

  it('a nested value has its own result; an object has none (its properties are its rows)', async () => {
    expect(footer(await inspector(orbitTransformV4, CANDIDATE_TO_ACCOUNT, ['manager', 'initials']))).toMatch(/data-inspector-result="value"[\s\S]*>I</)
    expect(footer(await inspector(orbitTransformV4, CANDIDATE_TO_ACCOUNT, ['manager']))).not.toContain('data-inspector-result')
  })

  it('says absent, empty and not set apart', async () => {
    // Tomasz has no offer: the manager's initials read it, so they're absent (as the manager is)
    expect(footer(await inspector(orbitTransformV4, CANDIDATE_TO_ACCOUNT, ['manager', 'initials'], CANDIDATE_TOMASZ))).toMatch(/data-inspector-result="absent"[\s\S]*Absent: the example has no offer</)
    const emptied = (d: ReturnType<typeof draftFrom>) => ({ ...d, properties: d.properties.map((p) => (p.name === 'displayName' ? { ...p, piece: { kind: 'text', value: '', steps: [] } as Piece } : p)) })
    expect(footer(await inspector(orbitTransformV4, CANDIDATE_TO_ACCOUNT, ['displayName'], CANDIDATE_AMARA, emptied))).toMatch(/data-inspector-result="value"[\s\S]*Empty text/)
    const cleared = (d: ReturnType<typeof draftFrom>) => ({ ...d, properties: d.properties.filter((p) => p.name !== 'displayName') })
    expect(footer(await inspector(orbitTransformV4, CANDIDATE_TO_ACCOUNT, ['displayName'], CANDIDATE_AMARA, cleared))).toMatch(/data-inspector-result="not_set"/)
    // A required property read from what may be missing: the review's problem, so no result
    const risky = (d: ReturnType<typeof draftFrom>) => ({ ...d, properties: d.properties.map((p) => (p.name === 'displayName' ? { ...p, piece: { kind: 'nested', path: ['offer', 'hiringManagerFullName'], steps: [] } as Piece } : p)) })
    expect(footer(await inspector(orbitTransformV4, CANDIDATE_TO_ACCOUNT, ['displayName'], CANDIDATE_TOMASZ, risky))).toMatch(/data-inspector-result="invalid"[\s\S]*None: offer may be missing/)
    // An optional property read from the offer Tomasz doesn't have: absent, left out
    const absent = (d: ReturnType<typeof draftFrom>) => ({ ...d, properties: [...d.properties, { name: 'middleInitials', piece: { kind: 'nested', path: ['offer', 'hiringManagerFullName'], steps: ['firstCharacter'] } as Piece }] })
    expect(footer(await inspector(orbitTransformV4, CANDIDATE_TO_ACCOUNT, ['middleInitials'], CANDIDATE_TOMASZ, absent))).toMatch(/data-inspector-result="absent"[\s\S]*Absent: the example has no offer</)
  })

  it('offers Adjust on fixed text as well as on an incoming value', async () => {
    const fixed = (d: ReturnType<typeof draftFrom>) => ({ ...d, properties: d.properties.map((p) => (p.name === 'displayName' ? { ...p, piece: { kind: 'text', value: 'ada', steps: [] } as Piece } : p)) })
    const html = await inspector(orbitTransformV4, CANDIDATE_TO_ACCOUNT, ['displayName'], CANDIDATE_AMARA, fixed)
    expect(html).toMatch(/data-adjust/)
    // Only what the version has: v2 offers Remove spaces on fixed text, too
    const v2 = await inspector(orbitTransformV2, INITIAL_MAPPING, ['fullName'], { firstName: 'Ada', lastName: 'Lovelace' }, (d) => ({ ...d, properties: d.properties.map((p) => (p.name === 'fullName' ? { ...p, piece: { kind: 'text', value: ' Ada ', steps: [] } as Piece } : p)) }))
    expect(v2).toMatch(/data-adjust/)
  })
})

describe('Mapping Studio names the Record the examples come from', () => {
  it('by name, or says there’s no example and why', async () => {
    const config = initialConfiguration()
    const step = { feature: orbitTransformV3, workspaceId: WORKSPACE }
    const named = await renderSurface('Mapping Studio', config, draftFrom(config), step, JSON.stringify({ firstName: 'Ada', lastName: 'Lovelace' }), { exampleRecord: 'Record A' })
    expect(named).toMatch(/data-example-source[^>]*>Examples from Record A</)
    const broken = await renderSurface('Mapping Studio', config, draftFrom(config), step, '{ not json', { exampleRecord: 'Record A' })
    expect(broken).toMatch(/data-example-source="none"[^>]*>No example from Record A<span class="sr-only">: Record A’s data isn’t valid JSON/)
  })
})

describe('other compact Mapping overviews', () => {
  it('a property in a list of a version’s properties is counted too, and named; in full as its detail', () => {
    const initials = CANDIDATE_TO_ACCOUNT.properties.find((p) => p.name === 'initials')!
    expect(compactProperty(initials)).toEqual({ words: 'initials ← 2 values · 6 adjustments', detail: `initials ← ${describeSource(initials.source)}` })
    const given = CANDIDATE_TO_ACCOUNT.properties.find((p) => p.name === 'givenName')!
    expect(compactProperty(given)).toEqual({ words: 'givenName ← legalFirstName', detail: 'givenName ← legalFirstName' })
  })
})
