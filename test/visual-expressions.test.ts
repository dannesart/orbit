// Visual expression editing (Mission #39B, Related to #39): operations on a value are its ordered
// steps in the parts editor, an exact view of the nested call tree; Mapping Studio offers only what
// the step's Transform version owns, shows each step's result and problems, and summarises steps in
// words. Opening or navigating never changes a Mapping.
import * as vue from 'vue'
import { renderToString } from 'vue/server-renderer'
import { describe, expect, it, vi } from 'vitest'
import { deepFreeze, refOf } from '../shared/features/definitions'
import {
  type MappingFeature, invoke, orbitTransformV2, orbitTransformV3, orbitTransformV4, resolverIn, transformData,
} from '../shared/features/features'
import { type Expression, type FunctionTable, type Mapping, FUNCTIONS_V4, sameMappingProperties } from '../shared/features/mappings'
import { DEFINITIONS, INITIAL_MAPPING, WORKSPACE } from '../app/dev/features/experiment'
import {
  CANDIDATE, CANDIDATE_AMARA, CANDIDATE_CONTACT_MAPPING, CANDIDATE_TO_ACCOUNT, CANDIDATE_TO_EMPLOYEE, CANDIDATE_TOMASZ, DIRECTORY_ACCOUNT,
} from '../app/dev/features/realistic'
import { draftFrom, initialConfiguration, planApply } from '../app/dev/designer/config'
import { isStepFunction, operationWords, operationsFor } from '../app/dev/designer/operations'
import { type Piece, fromDraft, fromPiece, ownIssues, partPaths, stepIssues, stepPaths, toDraft, toPiece } from '../app/dev/designer/parts'
import { previewOutput, previewSource } from '../app/dev/designer/preview'
import { READING, checkWith, readingOf } from '../app/dev/designer/reading'
import { findNode, outputTree, readsOf } from '../app/dev/designer/studio'
import { describeSource } from '../app/dev/designer/summary'
import { transformView } from '../app/dev/designer/view'
import { WORKFLOWS } from '../app/dev/designer/workflows'
import './surfaces' // Nuxt's auto-imports (computed, ref, ...) for rendering components

vi.setConfig({ testTimeout: 60_000 })

const prop = (name: string): Expression => ({ kind: 'property', name })
const path = (...names: string[]): Expression => ({ kind: 'path', path: names })
const lit = (value: string | number): Expression => ({ kind: 'literal', value })
const call = (fn: string, ...args: unknown[]) => ({ kind: 'call', fn, args }) as unknown as Expression
const join = (items: Expression[], separator = '') => call('join', { kind: 'list', items }, lit(separator))
const resolve = resolverIn(DEFINITIONS, WORKSPACE)
const v4 = readingOf(orbitTransformV4, resolve)

describe('steps are an exact view of nested calls', () => {
  it('innermost first, so in the order they run; repeated steps are repeated calls', () => {
    const e = call('uppercase', call('firstCharacter', call('trim', prop('legalFirstName'))))
    expect(toPiece(e)).toEqual({ kind: 'field', name: 'legalFirstName', steps: ['trim', 'firstCharacter', 'uppercase'] })
    expect(toPiece(call('trim', call('trim', prop('a'))))).toEqual({ kind: 'field', name: 'a', steps: ['trim', 'trim'] })
    expect(fromPiece({ kind: 'nested', path: ['offer', 'hiringManagerFullName'], steps: ['lowercase', 'uppercase'] }))
      .toEqual(call('uppercase', call('lowercase', path('offer', 'hiringManagerFullName'))))
    // On a group's result, and on fixed text.
    expect(toPiece(call('lowercase', join([prop('a'), prop('b')], '.')))).toMatchObject({ kind: 'combine', separator: '.', steps: ['lowercase'] })
    expect(toPiece(call('uppercase', lit('x')))).toEqual({ kind: 'text', value: 'x', steps: ['uppercase'] })
  })

  it('every Mapping the playground has, and odd trees, round-trip exactly; what can’t be shown stays the very same object', () => {
    const mappings = [INITIAL_MAPPING, CANDIDATE_TO_EMPLOYEE, CANDIDATE_CONTACT_MAPPING, CANDIDATE_TO_ACCOUNT]
    for (const m of mappings) {
      const back = fromDraft(toDraft(m.properties))
      expect(back, m.id).toEqual(m.properties)
      expect(sameMappingProperties(back, m.properties)).toBe(true)
    }
    const trees: Expression[] = [
      call('trim', call('trim', call('uppercase', prop('a')))),
      join([call('uppercase', call('firstCharacter', prop('a'))), lit('.'), call('lowercase', join([prop('b'), call('trim', prop('c'))], ' '))], ''),
      call('firstCharacter', call('firstCharacter', lit('ab'))),
    ]
    for (const e of trees) {
      expect(toPiece(e).kind, JSON.stringify(e)).not.toBe('advanced')
      expect(fromPiece(toPiece(e))).toEqual(e)
    }
    const odd: Expression[] = [
      call('upper', prop('a')), // no Transform version has it
      call('uppercase', prop('a'), prop('b')), // two arguments
      call('uppercase', { kind: 'list', items: [prop('a')] }), // a list
      call('trim', lit(7)), // a step on a number
      call('uppercase', call('upper', prop('a'))), // a step on something the parts view can't show
    ]
    for (const e of odd) {
      const piece = toPiece(e)
      expect(piece.kind, JSON.stringify(e)).toBe('advanced')
      expect(fromPiece(piece)).toBe(e)
    }
  })

  it('which calls are steps: one-argument text operations of some Transform version, nothing else', () => {
    expect(['trim', 'firstCharacter', 'uppercase', 'lowercase'].every(isStepFunction)).toBe(true)
    for (const fn of ['join', 'upper', 'toString', '__proto__', '', 5]) expect(isStepFunction(fn), String(fn)).toBe(false)
  })

  it('every workflow’s draft is exactly what’s applied: opening it changes nothing', () => {
    for (const w of WORKFLOWS) {
      const config = initialConfiguration([], w.mapping)
      const draft = draftFrom(config)
      // Start from scratch has nothing applied: its draft makes nothing, and decides nothing (Mission #55B)
      expect(fromDraft(draft.properties), w.id).toEqual(w.mapping?.properties ?? [])
      expect(planApply(config, draft, WORKSPACE).changes, w.id).toBe(false)
    }
  })
})

describe('only what the step’s Transform version owns is offered', () => {
  it('per version and per type, from the version’s own table', () => {
    expect(operationsFor(orbitTransformV2, 'string')).toEqual(['trim'])
    expect(operationsFor(orbitTransformV3, 'string')).toEqual(['trim'])
    expect(operationsFor(orbitTransformV4, 'string')).toEqual(['trim', 'firstCharacter', 'uppercase', 'lowercase'])
    for (const v of [orbitTransformV2, orbitTransformV3, orbitTransformV4]) {
      for (const type of ['number', 'boolean', 'string[]', 'object', null] as const) expect(operationsFor(v, type as never), `v${v.version} ${type}`).toEqual([])
    }
  })

  it('the table decides, not the editor: an operation it has no words for is offered by its identifier, a two-argument one never', () => {
    const table = Object.freeze(Object.assign(Object.create(null), { ...FUNCTIONS_V4, reverse: FUNCTIONS_V4.uppercase })) as FunctionTable
    const future: MappingFeature = Object.freeze({ ...orbitTransformV4, version: 99, functions: table })
    expect(operationsFor(future, 'string')).toEqual(['trim', 'firstCharacter', 'uppercase', 'lowercase', 'reverse'])
    expect(operationWords('reverse')).toEqual({ name: 'reverse', description: 'The reverse operation.', summary: 'reverse' })
  })

  it('the Directory account workflow pins v4; no other workflow moved, and v4 is offered beside v2 and v3', () => {
    expect(WORKFLOWS.find((w) => w.id === 'candidate-account')!.features.transform).toBe('orbit.transform@4')
    expect(WORKFLOWS.filter((w) => w.features.transform === 'orbit.transform@4').map((w) => w.id)).toEqual(['candidate-account'])
  })
})

describe('problems belong to the step they’re about', () => {
  const piece = toPiece(call('uppercase', call('firstCharacter', call('trim', prop('legalFirstName'))))) as Extract<Piece, { kind: 'field' }>
  const where = ['initials']
  it('step paths, and parts inside steps', () => {
    expect(stepPaths(piece, where)).toEqual([['initials', 'uppercase', 0, 'firstCharacter', 0], ['initials', 'uppercase', 0], ['initials']])
    const group = toPiece(call('lowercase', join([prop('a'), prop('b')], '.')))
    expect(partPaths(group, ['username'])).toEqual([['username', 'lowercase', 0, 'join', 0, 0], ['username', 'lowercase', 0, 'join', 0, 1]])
  })

  it('a version that lacks an operation: its refusal is on that step, never on the value', () => {
    const issues = checkWith(readingOf(orbitTransformV3, resolve), [{ name: 'initials', source: fromPiece(piece) }], CANDIDATE).issues
    const byStep = stepIssues(piece, where, issues)
    expect(byStep.map((l) => l.map((i) => i.problem))).toEqual([[], [], ['unknown_function']])
    expect(ownIssues(piece, where, issues)).toEqual([])
  })

  it('a step given the wrong type: on that step', () => {
    const number = toPiece(call('uppercase', prop('noticePeriodInWeeks')))
    const issues = checkWith(v4, [{ name: 'initials', source: fromPiece(number) }], CANDIDATE).issues
    expect(stepIssues(number, where, issues).map((l) => l.map((i) => i.problem))).toEqual([['argument_type']])
    expect(ownIssues(number, where, issues)).toEqual([])
  })
})

describe('summaries say the steps in order, in words', () => {
  it('values, groups, results and nested values', () => {
    const [username, , initials] = CANDIDATE_TO_ACCOUNT.properties
    expect(describeSource(initials!.source)).toBe('legalFirstName (trimmed, first character, uppercase) + legalLastName (trimmed, first character, uppercase)')
    expect(describeSource(username!.source)).toBe('(legalFirstName (trimmed), legalLastName (trimmed) joined with “.”) lowercase')
    expect(describeSource(call('trim', prop('firstName')))).toBe('firstName (trimmed)')
    expect(describeSource(call('uppercase', call('lowercase', path('offer', 'hiringManagerFullName'))))).toBe('offer › hiringManagerFullName (lowercase, uppercase)')
    // Order is meaning, so the words differ too.
    expect(describeSource(call('lowercase', call('uppercase', prop('a'))))).not.toBe(describeSource(call('uppercase', call('lowercase', prop('a')))))
  })

  it('connections are what a composed source actually reads', () => {
    expect(readsOf(CANDIDATE_TO_ACCOUNT.properties[2]!.source)).toEqual([['legalFirstName'], ['legalLastName']])
  })
})

describe('preview and execution agree, step by step, for Amara and Tomasz', () => {
  it('each step’s result is what the run makes of the steps up to it', () => {
    const initials = toDraft(CANDIDATE_TO_ACCOUNT.properties)[2]!.piece as Extract<Piece, { kind: 'combine' }>
    const first = initials.parts[0] as Extract<Piece, { kind: 'field' }>
    for (const [data, made] of [[CANDIDATE_AMARA, ['Amara', 'A', 'A']], [CANDIDATE_TOMASZ, ['Tomasz', 'T', 'T']]] as const) {
      first.steps.forEach((_, i) => {
        const source = fromPiece({ ...first, steps: first.steps.slice(0, i + 1) })
        expect(previewSource(source, CANDIDATE, { data }, v4)).toEqual({ value: made[i] })
        expect(transformData(orbitTransformV4, [{ name: 'v', source }], data)).toEqual({ v: made[i] })
      })
    }
  })

  it('the whole account: the preview is the run’s output', () => {
    const catalog = { definitions: DEFINITIONS, records: [], mappings: [CANDIDATE_TO_ACCOUNT] }
    for (const data of [CANDIDATE_AMARA, CANDIDATE_TOMASZ]) {
      const run = invoke(catalog, { workspaceId: WORKSPACE, feature: orbitTransformV4, input: { definition: refOf(CANDIDATE), data }, mapping: { id: CANDIDATE_TO_ACCOUNT.id, version: 1 } })
      expect(run.evidence.outcome).toEqual({ kind: 'succeeded' })
      const preview = previewOutput(CANDIDATE_TO_ACCOUNT.properties, CANDIDATE, DIRECTORY_ACCOUNT, { data }, v4)
      expect(preview.kind).toBe('transformation')
      const shown = Object.fromEntries(CANDIDATE_TO_ACCOUNT.properties.flatMap((p, i) => {
        const v = preview.values[i]!
        return 'value' in v ? [[p.name, v.value]] : 'object' in v ? [[p.name, v.object]] : []
      }))
      expect(shown).toEqual(run.output!.data)
    }
    expect(invoke(catalog, { workspaceId: WORKSPACE, feature: orbitTransformV4, input: { definition: refOf(CANDIDATE), data: CANDIDATE_TOMASZ }, mapping: { id: CANDIDATE_TO_ACCOUNT.id, version: 1 } }).output!.data)
      .toEqual({ username: 'tomasz.wiśniewski', displayName: 'Tomasz Wiśniewski', initials: 'TW', givenName: 'Tomasz', familyName: 'Wiśniewski', emailAddress: 'tomasz.w@example.net' })
  })
})

describe('Mapping Studio shows steps where they are, and offers only the version’s operations', () => {
  async function inspector(feature: MappingFeature, mapping: Mapping, at: string[], record = CANDIDATE_AMARA) {
    const StudioInspector = (await import('../app/dev/designer/StudioInspector.vue')).default
    const config = initialConfiguration([], mapping)
    const draft = draftFrom(config)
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
  const attrs = (html: string, attr: string) => [...html.matchAll(new RegExp(`${attr}="([^"]+)"`, 'g'))].map((m) => m[1]!)

  it('initials: each part’s steps in order with their results, and Adjust for each part and the result', async () => {
    const html = await inspector(orbitTransformV4, CANDIDATE_TO_ACCOUNT, ['initials'])
    expect(attrs(html, 'data-step-name')).toEqual(['trim', 'firstCharacter', 'uppercase', 'trim', 'firstCharacter', 'uppercase'])
    expect(attrs(html, 'data-operation-steps')).toEqual(['value', 'value', 'result'])
    expect(html).toContain('Adjust the result')
    expect(html).not.toContain('data-operation-menu') // nothing open until asked: no catalogue
    expect(html).toMatch(/Makes[\s\S]*AO/)
  })

  it('a direct mapping stays simple: no steps, one quiet Adjust', async () => {
    const html = await inspector(orbitTransformV4, CANDIDATE_TO_ACCOUNT, ['givenName'])
    expect(attrs(html, 'data-step')).toEqual([])
    expect((html.match(/data-adjust/g) ?? []).length).toBe(1)
  })

  it('the nested manager initials: inside the object built when offer is present, nothing is “may be absent”', async () => {
    const html = await inspector(orbitTransformV4, CANDIDATE_TO_ACCOUNT, ['manager', 'initials'])
    expect(attrs(html, 'data-step-name')).toEqual(['trim', 'firstCharacter', 'uppercase'])
    expect(html).not.toMatch(/may be absent/i)
  })

  it('with v3, the same Mapping shows each step v3 doesn’t have, and why, with v3’s name', async () => {
    const html = await inspector(orbitTransformV3, CANDIDATE_TO_ACCOUNT, ['initials'])
    expect(attrs(html, 'data-step-name')).toEqual(['trim', 'firstCharacter', 'uppercase', 'trim', 'firstCharacter', 'uppercase'])
    // On each step it's about (the footer's example result says the expression makes none, separately)
    const body = html.slice(0, html.indexOf('<footer'))
    expect((body.match(/Transform v3 doesn’t support the function “firstCharacter”/g) ?? []).length).toBe(2)
    expect((body.match(/Transform v3 doesn’t support the function “uppercase”/g) ?? []).length).toBe(2)
    expect(attrs(html, 'data-inspector-result')).toEqual(['invalid'])
  })

  it('an existing trim/join Mapping (Simple, v2) opens as it always was: Remove spaces on firstName', async () => {
    const simple = deepFreeze({ ...INITIAL_MAPPING })
    const config = initialConfiguration([], simple)
    expect(planApply(config, draftFrom(config), WORKSPACE).changes).toBe(false)
    expect(toDraft(simple.properties)[0]!.piece).toMatchObject({ kind: 'combine', parts: [{ kind: 'field', name: 'firstName', steps: ['trim'] }, { kind: 'text', value: ' ', steps: [] }, { kind: 'field', name: 'lastName', steps: [] }] })
  })
})
