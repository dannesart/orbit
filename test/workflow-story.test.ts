// A Workflow's journey, told (app/workflows/story.ts): what it says for every kind of composition, and
// that it never says more than the saved configuration establishes.
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import type { DefinitionRef } from '../shared/features/definitions'
import { FEATURES, type Feature, featureKey, resolveFeature } from '../shared/features/featureCatalogue'
import type { WorkflowGraph, WorkflowStep } from '../shared/features/workflowGraph'
import type { MappingStepSummary } from '../server/utils/mappings'
import { journeyOf } from '../app/workflows/overview'
import { mappingStanding } from '../app/mappings/standing'
import { type Story, type StoryFacts, article, storyOf, storyWords } from '../app/workflows/story'

const ID = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const def = (n: number, version = 1): DefinitionRef => ({ id: ID(900 + n), version })
const NAMES: Record<string, string> = { [ID(901)]: 'Candidate', [ID(902)]: 'Employee', [ID(903)]: 'Badge', [ID(904)]: 'Order lines', [ID(905)]: 'Candidate' }
const CANDIDATE = def(1), EMPLOYEE = def(2), BADGE = def(3), LINES = def(4), OTHER_CANDIDATE = def(5)
const resolve = ((ref: DefinitionRef) => (NAMES[ref.id] ? { ...ref, name: NAMES[ref.id], workspaceId: null, fields: [] } : null)) as StoryFacts['resolve']

type Made = 'console' | { reads: DefinitionRef; builds: DefinitionRef } | 'unset' | 'drafted' | 'unavailable'
/** An Input (null: none; undefined: unconfigured), the steps connected after it in order, and steps left apart. */
function told(input: DefinitionRef | null | undefined, made: Made[], { apart = [] as ('console' | 'transform')[], mayEdit = true, feature = undefined as StoryFacts['feature'] } = {}): Story {
  const position = { x: 0, y: 0 }
  const step = (id: string, name: string): WorkflowStep => ({ id, kind: 'feature', feature: { id: `orbit.${name}`, version: 1 }, position })
  const graph: WorkflowGraph = {
    steps: [
      ...apart.map((name, i) => step(ID(500 + i), name)),
      ...made.map((m, i) => step(ID(i + 1), m === 'console' ? 'console' : 'transform')).reverse(), // never told in the order they're saved
      ...(input === null ? [] : [{ id: ID(0), kind: 'input' as const, position, ...(input ? { definition: input } : {}) }]),
    ],
    connections: input === null ? [] : made.map((_, i) => ({ source: ID(i), target: ID(i + 1) })),
  }
  const mapping = (stepId: string): MappingStepSummary | null | 'unavailable' => {
    const m = made[Number(stepId.slice(-12)) - 1]
    if (m === 'unavailable') return 'unavailable'
    const draft = { revision: 1, input: CANDIDATE, output: EMPLOYEE }
    const problems = { unfinished: 0, invalid: 0, unresolved: 0 }
    if (m === 'drafted') return { stepId, draft, applied: null, state: 'applicable', problems }
    if (!m || typeof m === 'string') return { stepId, draft: null, applied: null, state: 'incomplete', problems }
    return { stepId, draft, applied: { input: m.reads, output: m.builds, version: 1 }, state: 'incomplete', problems } // unapplied changes, too
  }
  return storyOf(graph, { resolve, mapping, mayEdit, feature })
}
const words = (s: Story) => s.paragraphs.map(storyWords)
const gap = (s: Story) => (s.gap ? `${storyWords(s.gap.parts)}${s.gap.action ? ` [${s.gap.action.words}]` : ''}` : null)
const HIRE: Made = { reads: CANDIDATE, builds: EMPLOYEE }, PRINT: Made = { reads: EMPLOYEE, builds: BADGE }

describe('a whole journey', () => {
  it.each<[string, DefinitionRef, Made[], string]>([
    ['made, then displayed', CANDIDATE, [HIRE, 'console'], 'This Workflow takes a Candidate, transforms it into an Employee and displays the result.'],
    ['only displayed', CANDIDATE, ['console'], 'This Workflow takes a Candidate and displays it.'],
    ['only made', CANDIDATE, [HIRE], 'This Workflow takes a Candidate and transforms it into an Employee.'],
    ['displayed on the way', CANDIDATE, ['console', HIRE], 'This Workflow takes a Candidate, displays it and transforms it into an Employee.'],
    ['displayed twice', CANDIDATE, ['console', 'console'], 'This Workflow takes a Candidate, displays it and displays it again.'],
    ['the same kind, made anew', CANDIDATE, [{ reads: CANDIDATE, builds: CANDIDATE }], 'This Workflow takes a Candidate and transforms it into a new Candidate.'],
    ['another version of it', CANDIDATE, [{ reads: CANDIDATE, builds: def(1, 2) }], 'This Workflow takes a Candidate v1 and transforms it into a Candidate v2.'],
    ['a plural name', LINES, [{ reads: LINES, builds: BADGE }], 'This Workflow takes Order lines and transforms them into a Badge.'],
  ])('%s', (_, input, made, expected) => {
    const story = told(input, made)
    expect(words(story)).toEqual([expected])
    expect([story.gap, story.apart]).toEqual([null, null])
  })

  it('tells a longer one in sentences, each naming what it goes on with', () => {
    expect(words(told(CANDIDATE, ['console', HIRE, PRINT, 'console']))).toEqual([
      'This Workflow takes a Candidate, displays it and transforms it into an Employee. It then transforms the Employee into a Badge and displays the result.',
    ])
  })

  it('breaks a long one into even paragraphs, and ends it only when it’s whole', () => {
    const back: Made = { reads: BADGE, builds: CANDIDATE }
    const long = [HIRE, 'console', PRINT, 'console', back, HIRE] as Made[]
    expect(words(told(CANDIDATE, long))).toEqual([
      'This Workflow takes a Candidate, transforms it into an Employee and displays the result. It then transforms the Employee into a Badge and displays the result.',
      'After that, it transforms the Badge into a Candidate. Finally, it transforms the Candidate into an Employee.',
    ])
    expect(words(told(CANDIDATE, [...long, 'unset'])).join(' ')).not.toContain('Finally')
  })

  it('never puts more than a few clauses in a sentence, however many steps only pass on', () => {
    const [only] = words(told(CANDIDATE, Array<Made>(5).fill('console')))
    expect(only).toBe('This Workflow takes a Candidate, displays it, displays it again and displays it again. It then displays the Candidate again and displays it again.')
  })
})

describe('a journey that stops short says why, and where to put it right', () => {
  it.each<[string, DefinitionRef | null | undefined, Made[], string | null, string, 'quiet' | 'problem']>([
    ['no Input', null, [], null, 'This Workflow has no Input yet. [Add one in the Designer]', 'quiet'],
    ['an unconfigured Input', undefined, ['console'], null, 'What this Workflow takes isn’t chosen yet. [Choose it in the Designer]', 'quiet'],
    ['nothing after its Input', CANDIDATE, [], 'This Workflow takes a Candidate.', 'Nothing happens next yet. [Add a step in the Designer]', 'quiet'],
    ['no Mapping', CANDIDATE, ['unset', 'console'], 'This Workflow takes a Candidate.', 'What happens next isn’t set up yet. [Set up its Mapping]', 'quiet'],
    ['a Mapping drafted, not applied', CANDIDATE, ['drafted', 'console'], 'This Workflow takes a Candidate.', 'What happens next isn’t set up yet. [Continue its Mapping]', 'quiet'],
    ['a gap later on', CANDIDATE, [HIRE, 'console', 'unset'], 'This Workflow takes a Candidate, transforms it into an Employee and displays the result.', 'What happens next isn’t set up yet. [Set up its Mapping]', 'quiet'],
    ['another Definition expected', CANDIDATE, [PRINT, 'console'], 'This Workflow takes a Candidate.', 'The next step expects an Employee, so it can’t continue. [Review its Mapping]', 'problem'],
    ['another version expected', def(1, 2), [HIRE], 'This Workflow takes a Candidate v2.', 'The next step expects a Candidate v1, so it can’t continue. [Review its Mapping]', 'problem'],
    ['another Definition of the same name', OTHER_CANDIDATE, [HIRE], 'This Workflow takes a Candidate.', 'The next step expects a different Candidate, so it can’t continue. [Review its Mapping]', 'problem'],
    ['an Input’s Definition that isn’t here', def(99), ['console'], null, 'The Definition this Workflow takes can’t be found here. [Choose another in the Designer]', 'problem'],
    ['a Mapping’s Definition that isn’t here', CANDIDATE, [{ reads: CANDIDATE, builds: def(99) }], 'This Workflow takes a Candidate.', 'A Definition the next step uses can’t be found here. [Review its Mapping]', 'problem'],
    ['Mappings that couldn’t be loaded', CANDIDATE, ['console', 'unavailable'], 'This Workflow takes a Candidate and displays it.', 'What happens next couldn’t be loaded. [Try again]', 'problem'],
  ])('%s', (_, input, made, before, expected, tone) => {
    const story = told(input, made)
    expect(words(story)).toEqual(before ? [before] : [])
    expect(gap(story)).toBe(expected)
    expect(story.gap!.tone).toBe(tone)
  })

  it('offers changing it only to those who may; anyone may open a Mapping', () => {
    expect(gap(told(null, [], { mayEdit: false }))).toBe('This Workflow has no Input yet.')
    expect(gap(told(CANDIDATE, ['drafted'], { mayEdit: false }))).toBe('What happens next isn’t set up yet. [Open its Mapping]')
  })

  it('never tells a step Orbit can’t run', () => {
    const unbuilt: StoryFacts['feature'] = (ref) => { const r = resolveFeature(ref); return r && { ...r, version: { ...r.version, implementation: { ...r.version.implementation, execution: 'not-built' } } } }
    expect(gap(told(CANDIDATE, ['console'], { feature: unbuilt }))).toBe('The next step can’t run in Orbit yet. [Open the Designer]')
  })

  it('says quietly which steps aren’t part of it', () => {
    expect(told(CANDIDATE, [HIRE], { apart: ['console'] }).apart).toBe('Console isn’t connected, so it isn’t part of this journey.')
    expect(told(CANDIDATE, ['console'], { apart: ['console', 'transform'] }).apart).toBe('Console 1 and Transform aren’t connected, so they aren’t part of this journey.')
    expect(told(CANDIDATE, ['console'], { apart: ['console', 'console', 'console', 'transform'] }).apart).toMatch(/^4 steps aren’t/)
  })
})

describe('references', () => {
  it('leads to exact versions, each step’s Mapping and each Feature’s version', () => {
    const parts = told(CANDIDATE, [HIRE, 'console']).paragraphs.flat().filter((p) => p.kind !== 'text')
    expect(parts).toEqual([
      { kind: 'definition', definition: CANDIDATE, text: 'Candidate' },
      { kind: 'action', text: 'transforms', stepId: ID(1), feature: { id: 'orbit.transform', version: 1 }, opens: 'mapping' },
      { kind: 'definition', definition: EMPLOYEE, text: 'Employee' },
      { kind: 'action', text: 'displays the result', stepId: ID(2), feature: { id: 'orbit.console', version: 1 }, opens: 'feature' },
    ])
  })

  it.each([
    ['Candidate', 'a '], ['Employee', 'an '], ['User', 'a '], ['Unit price', 'a '], ['Uninvoiced order', 'an '], ['Hour', 'an '], ['One-off payment', 'a '], ['Onboarding', 'an '], ['Address', 'an '], ['Status', 'a '], ['Analysis', 'an '],
    ['Order lines', ''], ['People', ''], ['Contact information', ''], ['SMS', ''], ['VAT number', ''], ['Ärende', ''], ['2026 plan', ''],
  ])('%s takes the article %j, and none when that isn’t known', (name, expected) => expect(article(name)).toBe(expected))
})

describe('each Feature’s own words', () => {
  it('has a phrase for every version, that says what its contract says and nothing Orbit can’t fill in', () => {
    for (const f of FEATURES) for (const v of f.versions) {
      const phrase = f.phrases[v.version], key = featureKey(v)
      expect(phrase, key).toBeTruthy()
      expect(phrase!.match(/\[[^[\]]+\]/g), key).toHaveLength(1) // one way to the step
      expect(phrase!.includes('{input}'), key).toBe(true)
      expect(phrase!.includes('{output}'), key).toBe(v.contract.kind === 'configured')
      expect(phrase!.match(/\[[^\]]*\{output\}/), key).toBeNull() // what it makes is a reference of its own
      expect(phrase!.replace(/\{input\}|\{output\}|[[\]]/g, ''), key).toMatch(/^[a-z ]+$/) // plain words, no markup
    }
  })

  it('tells a Feature it has never heard of in that Feature’s words', () => {
    const found = resolveFeature({ id: 'orbit.console', version: 1 })!
    const other: Feature = { ...found.feature, phrases: { 1: '[checks] {input} for gaps' } }
    expect(words(told(CANDIDATE, ['console'], { feature: () => ({ ...found, feature: other }) }))).toEqual(['This Workflow takes a Candidate and checks it for gaps.'])
    expect(readFileSync(new URL('../app/workflows/story.ts', import.meta.url), 'utf8')).not.toMatch(/orbit\.(console|transform)|'(console|transform)'/)
  })
})

describe('the steps behind it agree', () => {
  it('says on a step’s card when its applied Mapping reads something else than what reaches it', () => {
    const graph: WorkflowGraph = {
      steps: [{ id: ID(0), kind: 'input', position: { x: 0, y: 0 }, definition: def(1, 2) }, { id: ID(1), kind: 'feature', feature: { id: 'orbit.transform', version: 1 }, position: { x: 0, y: 0 } }],
      connections: [{ source: ID(0), target: ID(1) }],
    }
    const summary: MappingStepSummary = { stepId: ID(1), draft: null, applied: { input: CANDIDATE, output: EMPLOYEE, version: 1 }, state: 'unchanged', problems: { unfinished: 0, invalid: 0, unresolved: 0 } }
    const look = { resolve, label: (r: DefinitionRef) => `${NAMES[r.id]} · v${r.version}`, appearance: () => null, mapping: () => mappingStanding(summary) }
    const card = (reads: DefinitionRef) => journeyOf(graph, look, () => EMPLOYEE, () => reads).path[1]!.card
    expect(card(CANDIDATE)).toMatchObject({ note: 'Mapping v1 applied, but it reads Candidate · v1', tone: 'problem' })
    expect(card(def(1, 2))).toMatchObject({ note: 'Mapping v1 applied', tone: 'ready' })
  })
})
