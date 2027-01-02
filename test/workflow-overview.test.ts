// Mission 9.3.1: a Workflow's overview. The journey is said with the Designer's own derivations; the
// draft is said as a draft; the ways onward lead where they should. What a browser shows is checked
// by hand (the PR's QA).
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import type { DefinitionRef } from '../shared/features/definitions'
import type { WorkflowGraph } from '../shared/features/workflowGraph'
import { designerPath, workflowPath } from '../app/workflows/library'
import { journeyOf, savedWords } from '../app/workflows/overview'
import type { StepLook } from '../app/workflows/steps'

const source = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8').replace(/\r\n/g, '\n')
const [START, TRANSFORM, CONSOLE, LOOSE] = ['00000000-0000-4000-8000-000000000001', '00000000-0000-4000-8000-000000000002', '00000000-0000-4000-8000-000000000003', '00000000-0000-4000-8000-000000000004']
const PERSON: DefinitionRef = { id: '10000000-0000-4000-8000-000000000001', version: 1 }
const BADGE: DefinitionRef = { id: '10000000-0000-4000-8000-000000000002', version: 1 }
const graph: WorkflowGraph = {
  steps: [
    { id: CONSOLE, kind: 'feature', feature: { id: 'orbit.console', version: 1 }, position: { x: 400, y: 0 } },
    { id: START, kind: 'input', position: { x: 0, y: 0 }, definition: PERSON, sample: { firstName: 'Sample' } },
    { id: TRANSFORM, kind: 'feature', feature: { id: 'orbit.transform', version: 1 }, position: { x: 200, y: 0 } },
    { id: LOOSE, kind: 'feature', feature: { id: 'orbit.console', version: 1 }, position: { x: 0, y: 300 } },
  ],
  connections: [{ source: START, target: TRANSFORM }, { source: TRANSFORM, target: CONSOLE }],
}
const look: StepLook = {
  resolve: (ref) => ([PERSON, BADGE].some((d) => d.id === ref.id && d.version === ref.version) ? { fields: [] } as never : null),
  label: (ref) => (ref.id === PERSON.id ? 'Person · v1' : 'Badge · v1'),
  appearance: () => null,
  mapping: (id) => (id === TRANSFORM ? { note: 'Mapping v1 applied', tone: 'ready', draft: null, builds: BADGE, started: true } : null),
}

describe('the journey, as saved', () => {
  it('follows the connections from the Input, whatever order the steps are saved in, and keeps unconnected steps apart', () => {
    const j = journeyOf(graph, look, (id) => (id === TRANSFORM ? BADGE : null))
    expect(j.path.map((s) => s.id)).toEqual([START, TRANSFORM, CONSOLE])
    expect(j.apart.map((s) => s.id)).toEqual([LOOSE])
  })

  it('says what each step expects, receives and builds, only where it’s established', () => {
    const [input, transform, console] = journeyOf(graph, look, (id) => (id === TRANSFORM ? BADGE : null)).path
    expect(input!.card).toMatchObject({ note: 'Given each time it runs', tone: 'ready', contract: { label: 'Person · v1' }, detail: 'With a sample' })
    expect(input!.receives).toBeNull()
    expect(transform).toMatchObject({ receives: PERSON, mapping: true, card: { note: 'Mapping v1 applied', contract: { label: 'Badge · v1' } } })
    expect(console).toMatchObject({ receives: BADGE, mapping: false, card: { note: 'Nothing to set up', contract: null } })
  })

  it('says what an applied Mapping builds apart from what an unapplied draft would build', () => {
    const [input, applied, console] = journeyOf(graph, look, (id) => (id === TRANSFORM ? BADGE : null)).path
    expect(input!.contractWords).toBe('Expects')
    expect(applied!.contractWords).toBe('Builds')
    expect(console!.contractWords).toBeNull()
    // Nothing applied: the card shows the draft's output (mappingStanding, unchanged), said as the draft's.
    const drafted: StepLook = { ...look, mapping: (id) => (id === TRANSFORM ? { note: 'Ready to apply', tone: 'quiet', draft: null, builds: BADGE, started: true } : null) }
    const [, transform] = journeyOf(graph, drafted, () => null).path
    expect(transform).toMatchObject({ contractWords: 'Its draft would build', card: { contract: { label: 'Badge · v1' } } })
    expect(source('app/pages/w/[id]/workflows/[workflowId]/index.vue')).toContain('{{ s.contractWords }}')
  })

  it('never invents what a step receives: nothing applied, nothing known after it', () => {
    const [, transform, console] = journeyOf(graph, look, () => null).path
    expect(transform!.receives).toEqual(PERSON)
    expect(console!.receives).toBeNull()
  })

  it('reads an unconfigured Input as the question it is, and a lone Input as a journey not yet connected', () => {
    const lone: WorkflowGraph = { steps: [{ id: START, kind: 'input', position: { x: 0, y: 0 } }], connections: [] }
    const j = journeyOf(lone, look)
    expect(j.path).toHaveLength(1)
    expect(j.path[0]!.card.note).toBe('What are we starting with?')
    expect(journeyOf({ steps: [], connections: [] }, look)).toEqual({ path: [], apart: [] })
  })

  it('says the draft as a draft, and when it was saved: never a version, nor a number that could be one', () => {
    expect(savedWords('2026-12-14T22:11:57.082Z')).toBe('Draft, saved 14 Dec 2026, 22:11 UTC')
  })

  it('never shows people a Workflow’s internal revision, anywhere it’s said', () => {
    for (const file of ['app/workflows/WorkflowDesigner.vue', 'app/workflows/WorkflowDetailsForm.vue', 'app/workflows/WorkflowPlaceHeader.vue', 'app/workflows/SaveHistory.vue', 'app/executions/ExecutionsList.vue',
      'app/pages/w/[id]/workflows/[workflowId]/index.vue', 'app/pages/w/[id]/executions/[executionId].vue']) {
      const template = source(file).slice(source(file).indexOf('<template>'))
      expect(template, file).not.toMatch(/revision/i)
    }
    expect(source('app/pages/w/[id]/workflows/[workflowId]/tests/runs/[runId].vue')).not.toContain('workflow.revision')
  })
})

describe('the ways between places', () => {
  it('opens a Workflow at its overview; its Designer, and a step’s Mapping in Mapping Studio, are below it', () => {
    expect(workflowPath('w', 'f')).toBe('/w/w/workflows/f')
    expect(designerPath('w', 'f')).toBe('/w/w/workflows/f/designer')
    expect(designerPath('w', 'f', START)).toBe(`/w/w/workflows/f/designer?mapping=${START}`)
    const library = source('app/pages/w/[id]/workflows/index.vue')
    expect(library.match(/:to="workflowPath\(ws\.id, w\.id\)"/g)).toHaveLength(2) // grid and list both open the overview
  })

  it('takes a new Workflow straight into its Designer, and the Designer back to the overview', () => {
    expect(source('app/pages/w/[id]/workflows/new.vue')).toContain('navigateTo(designerPath(ws.value.id, workflow.id), { replace: true })')
    const designer = source('app/workflows/WorkflowDesigner.vue')
    expect(designer).toMatch(/:to="workflowPath\(workspace\.id, saved\.id\)"[\s\S]{0,400}data-back-to-overview/)
  })

  it('keeps an address from before the overview working: ?mapping= still opens Mapping Studio', () => {
    const page = source('app/pages/w/[id]/workflows/[workflowId]/index.vue')
    expect(page).toContain("if (typeof route.query.mapping === 'string') {\n  await navigateTo(designerPath(ws.value.id, id.value, route.query.mapping), { replace: true })")
  })

  it('sends the Designer links in New execution to the Designer, and Run from its Executions to New execution with it chosen', () => {
    const run = source('app/pages/w/[id]/executions/new.vue')
    expect(run).toContain('designerPath(ws.id, choice.id)')
    expect(run).toContain('designerPath(ws.id, problem.workflowId)')
    // Run is its Executions' (their toolbar); the header every one of its places shares keeps Open Designer.
    const header = source('app/workflows/WorkflowPlaceHeader.vue')
    expect(header).not.toContain('data-overview-run')
    expect(header).toContain('<NuxtLink :to="designerPath(workspaceId, workflow.id)" class="btn-primary flex-1 sm:flex-none" data-overview-designer>')
    expect(source('app/pages/w/[id]/workflows/[workflowId]/executions.vue')).toContain('<NuxtLink :to="newExecutionPath(ws.id, workflow!.id)" class="btn-secondary max-sm:flex-1" data-workflow-run>')
    expect(source('app/pages/w/[id]/workflows/[workflowId]/index.vue')).toContain('<WorkflowPlaceHeader :workflow="workflow!" :workspace-id="ws.id" current="overview" />')
  })
})

describe('the overview, as built', () => {
  const page = source('app/pages/w/[id]/workflows/[workflowId]/index.vue')
  const form = source('app/workflows/WorkflowDetailsForm.vue')

  it('offers editing its details only to those who may, by themselves, saved the Designer’s way (the same draft editor, its steps untouched)', () => {
    const header = source('app/workflows/WorkflowPlaceHeader.vue')
    expect(header).toMatch(/v-if="workflow\.mayEdit"\s+:to="workflowDetailsPath\(workspaceId, workflow\.id, current\)"/)
    expect(header).toMatch(/:aria-label="`Edit the name and description of \$\{workflow\.draft\.name\}`"\s+title="Edit its name and description"/)
    expect(header).toContain('<p v-if="workflow.draft.description"') // always, in every place
    expect(page).not.toContain('WorkflowDetailsForm')
    const details = source('app/pages/w/[id]/workflows/[workflowId]/details.vue')
    expect(details).toContain('<WorkflowDetailsForm v-else')
    expect(details).toContain('<FocusedContext')
    const shown = details.slice(details.indexOf('<template>'))
    expect(shown).not.toMatch(/WorkflowPlaceHeader|journey|data-workflow-places|data-overview-run|data-overview-designer/i)
    expect(details).toContain('const done = () => navigateTo(back.value)')
    expect(form).toContain('createDraftEditor({')
    expect(form).not.toMatch(/editor\.edit\(\{ graph/)
    expect(form).toContain('<PageActions>')
  })

  it('holds the name and description still while Orbit answers a save or the latest, so nothing typed meanwhile is replaced', () => {
    expect(form).toContain('const holding = computed(() => saving.value || loadingLatest.value)')
    expect(form.match(/:readonly="holding"/g)).toHaveLength(2)
    expect(form).toMatch(/:disabled="loadingLatest" data-workflow-details-latest/)
    expect(form).toMatch(/:disabled="holding" data-workflow-details-cancel/)
  })

  it('says a step’s standing only once it’s known: loading is never “Not set up yet”, and unavailable is said as such', () => {
    expect(page).toContain('const journeyKnown = computed(() => !!look.value && (!!mappingAnswer.value || !!mappingError.value))')
    expect(page).toContain('workflow.value && journeyKnown.value ? journeyOf(')
    expect(page).toMatch(/v-if="journeyUnavailable"[^>]*data-journey-failed/)
    expect(page).toMatch(/v-else-if="!journey \|\| !story"[^>]*data-journey-loading/)
    expect(page).toContain("mapping: (stepId) => (mappingAnswer.value ? summaryOf(stepId) : 'unavailable')") // the story stops there, with Try again
  })

  it('asks again for the Definitions and Mappings when the latest is loaded in its details, so the Overview says its journey anew', () => {
    expect(form).toContain("emit('latest', latest)")
    expect(form).not.toContain("emit('saved', latest)")
    const details = source('app/pages/w/[id]/workflows/[workflowId]/details.vue')
    expect(details).toContain('@latest="onLatest"')
    expect(details).toContain('clearNuxtData([catalogueKey(ws.value.id), `workflow-mappings:${id.value}`])')
    // The keys cleared are the ones the journey's fetches use (its Mappings are asked for anew on every visit).
    expect(page).toContain('getCachedData: () => undefined,')
    expect(page).toContain('key: catalogueKey(ws.value.id),')
    expect(page).toContain('key: () => `workflow-mappings:${id.value}`,')
  })

  it('tells its journey across the page, its steps behind Show steps, and sets two cards beneath (no fixed heights, no scrolling inside)', () => {
    expect(page).toMatch(/<section aria-labelledby="journey-title"[\s\S]*data-journey-story[\s\S]*<details[^>]*data-journey-steps[\s\S]*data-journey-path[\s\S]*<\/details>[\s\S]*md:grid-cols-2[\s\S]*<section aria-labelledby="tests-title"[\s\S]*<section aria-labelledby="runs-title"/)
    expect(page).not.toContain('lg:max-w-7xl') // full width, as the Definitions Library
    expect(page.slice(page.indexOf('<template>'))).not.toMatch(/overflow-(y-)?auto|max-h-|h-\[/)
  })

  it('summarises in two cards, each one link to its own place: how many Test cases challenge it, and its latest run (never a total of runs)', () => {
    expect(page).toContain('/executions?workflow=${id.value}')
    expect(page).toContain('runsAnswer.value.executions[0] ?? null')
    // No run yet: its Executions, where Run is.
    expect(page).toMatch(/:to="latestRun \? executionPath\(ws\.id, latestRun\.id\) : workflowRunsPath\(ws\.id, workflow\.id\)"[^>]*data-overview-open-run/)
    const cards = page.slice(page.indexOf('data-overview-cards'))
    expect(cards.match(/<NuxtLink/g)).toHaveLength(2)
    expect(cards).toMatch(/<SuiteStatus\s+v-if="testStatus"\s+plain/) // only says it: a link can't hold another
    expect(page).not.toMatch(/executions\.length/) // the list holds the newest few: no total is ever said
    expect(page).toContain('testCasesWords(suite.testCases.length)')
    expect(page).toMatch(/:to="testSuitePath\(ws\.id, workflow\.id\)"[^>]*data-overview-open-tests/)
  })

  it('invents nothing: no published versions, no readiness to run, no counts it doesn’t have, no empty places for what doesn’t exist yet', () => {
    const template = page.slice(page.indexOf('<template>'))
    expect(template).not.toMatch(/publish|Version \d|ready to run|passed|Test result/i)
  })
})
