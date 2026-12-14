// Layout & Actions (#102): the rail's groups and its moon, shared page actions, and the Knowledge
// editor's two views. What a browser shows is checked by hand (the PR's QA); here, the rules and the
// structure that keep it true.
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { railMoonOffset, railMoonTally } from '../app/utils/railMoon'
import { WORKSPACE_PLACE_GROUPS, workspacePlaces } from '../app/utils/workspaceNav'

const source = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8').replace(/\r\n/g, '\n')
const REM = 16

/** The moon's offset in px, at the rail's roomy spacing (main.css: 0.75rem inside a group, 0.5rem between). */
const px = (t: NonNullable<ReturnType<typeof railMoonTally>>, pad = 0.75, gap = 0.75, split = 0.5) =>
  t.px + (t.pad * pad + t.gap * gap + t.place * 3 + t.split * split) * REM

describe('the workspace rail’s groups', () => {
  it('holds every place exactly once, in the navigation’s own order, in three groups', () => {
    expect(WORKSPACE_PLACE_GROUPS).toEqual([['home', 'workflows', 'executions'], ['definitions', 'features', 'knowledge'], ['people', 'settings']])
    expect(WORKSPACE_PLACE_GROUPS.flat()).toEqual(workspacePlaces('abc', true).map((p) => p.key))
  })
})

describe('the rail’s moon', () => {
  const groups = WORKSPACE_PLACE_GROUPS

  it('sits on the first place exactly where a single group put it before (1px border, then padding)', () => {
    expect(px(railMoonTally(groups, 'home', false)!)).toBe(1 + 12)
  })

  it('steps one place and one gap at a time within a group', () => {
    expect(px(railMoonTally(groups, 'workflows', false)!) - px(railMoonTally(groups, 'home', false)!)).toBe(48 + 12)
    expect(px(railMoonTally(groups, 'knowledge', false)!) - px(railMoonTally(groups, 'features', false)!)).toBe(48 + 12)
  })

  it('crosses to the next group past its border, padding and the split between them', () => {
    // Executions' bottom edge → the group's padding and border → the split → the next group's border and padding.
    const executions = px(railMoonTally(groups, 'executions', false)!)
    const definitions = px(railMoonTally(groups, 'definitions', false)!)
    expect(definitions - executions).toBe(48 + 12 + 1 + 8 + 1 + 12)
    expect(px(railMoonTally(groups, 'people', false)!) - px(railMoonTally(groups, 'knowledge', false)!)).toBe(48 + 12 + 1 + 8 + 1 + 12)
  })

  it('makes room for the way back (its place, the divider and the gaps around it) in the first group only', () => {
    for (const place of groups.flat()) {
      expect(px(railMoonTally(groups, place, true)!) - px(railMoonTally(groups, place, false)!), place).toBe(48 + 12 + 1 + 12)
    }
  })

  it('follows the tighter spacing of short windows, and says it in the rail’s own custom properties', () => {
    const t = railMoonTally(groups, 'settings', true)!
    expect(px(t, 0.5, 0.375, 0.375)).toBeLessThan(px(t))
    expect(railMoonOffset(t)).toMatch(/^calc\(\d+px \+ \d+ \* var\(--rail-pad\) \+ \d+ \* var\(--rail-gap\) \+ \d+ \* 3rem \+ \d+ \* var\(--rail-split\)\)$/)
  })

  it('is absent when the page is none of the places, and one group behaves as the rail always did', () => {
    expect(railMoonTally(groups, 'elsewhere', false)).toBeNull()
    const one = [['profile', 'assistants']]
    expect(px(railMoonTally(one, 'assistants', true)!) - px(railMoonTally(one, 'profile', true)!)).toBe(48 + 12)
  })
})

describe('the rail, as built', () => {
  const nav = source('app/components/PlaceNav.vue')
  const css = source('app/assets/css/main.css')

  it('draws groups as plain white objects (no backdrop blur, which would bury the moon), the moon beside them, the links above it', () => {
    expect(nav).toMatch(/data-nav-group/)
    expect(nav).toMatch(/v-for="\(group, g\) in railGroups"[\s\S]*bg-white p-\(--rail-pad\)/)
    const group = nav.match(/class="([^"]*)"\s*data-nav-group/)![1]!
    expect(group).not.toMatch(/surface-glass|backdrop/)
    expect(nav.indexOf('data-nav-moon')).toBeLessThan(nav.indexOf('data-nav-group'))
    expect(nav).toMatch(/class="group relative grid size-12[^"]*"[\s\S]*data-nav-place/)
  })

  it('keeps one row in the phone’s pill, and the way back only in the first group', () => {
    expect(nav).toMatch(/v-if="g === 0 && back"/)
    const pill = nav.slice(nav.indexOf('<!-- Pill'))
    expect(pill).toMatch(/v-for="p in places"/)
    expect(pill).not.toMatch(/railGroups|data-nav-group/)
  })

  it('defines the spacing the moon is counted in, roomy and tight', () => {
    expect(css).toMatch(/\.place-rail \{\n\s+--rail-pad: 0\.75rem;\n\s+--rail-gap: 0\.75rem;\n\s+--rail-split: 0\.5rem;\n\s+@media \(height < 46rem\) \{\n\s+--rail-pad: 0\.5rem;\n\s+--rail-gap: 0\.375rem;\n\s+--rail-split: 0\.375rem;/)
  })
})

describe('shared page actions', () => {
  const css = source('app/assets/css/main.css')
  const bar = source('app/components/PageActions.vue')

  it('stay in reach: above the phone’s pill, lower while typing (the pill steps aside), clear of the edge from lg, in place on very short windows', () => {
    expect(css).toMatch(/\.page-actions \{\n\s+position: sticky;\n\s+bottom: calc\(env\(safe-area-inset-bottom\) \+ 5\.25rem\);\n\s+@media \(width >= 64rem\) \{\n\s+bottom: 1\.5rem;\n\s+\}\n\s+@media \(height < 30rem\) \{\n\s+position: static;/)
    expect(css).toMatch(/@media \(width < 64rem\) \{[\s\S]*:root:has\(:is\(input, textarea, select\):focus\) \.page-actions \{\n\s+bottom: calc\(env\(safe-area-inset-bottom\) \+ 0\.75rem\);/)
  })

  it('own presentation only: the page’s actions, a status line and what an action answered, as slots', () => {
    expect(bar).toMatch(/class="page-actions /)
    for (const slot of ['<slot />', '<slot name="status" />', '<slot name="notice" />']) expect(bar).toContain(slot)
    expect(bar).not.toMatch(/<script/)
  })

  it('carry New execution’s Run and Cancel, and what the run answered', () => {
    const page = source('app/pages/w/[id]/executions/new.vue')
    const actions = page.slice(page.indexOf('<PageActions>'), page.indexOf('</PageActions>'))
    expect(actions).toMatch(/<template v-if="problem" #notice>[\s\S]*data-run-problem/)
    expect(actions).toContain('data-run')
    expect(actions).toMatch(/Cancel/)
    expect(page.match(/data-run-problem\b(?!s)/g)).toHaveLength(1)
  })
})

describe('the Knowledge editor’s two views', () => {
  const editor = source('app/knowledge/KnowledgeEditor.vue')

  it('opens an existing document on its Content and a new one on its Details', () => {
    expect(editor).toContain("const panel = ref<Panel>(props.document ? 'content' : 'details')")
  })

  it('keeps Details (title, description, icon and colour) and Content apart, both mounted, so switching loses nothing', () => {
    const details = editor.slice(editor.indexOf('id="knowledge-details-panel"'), editor.indexOf('<PageActions>'))
    for (const field of ['data-knowledge-title', 'data-knowledge-description', 'data-knowledge-look']) expect(details).toContain(field)
    const content = editor.slice(editor.indexOf('id="knowledge-content-panel"'), editor.indexOf('id="knowledge-details-panel"'))
    expect(content).toContain('data-knowledge-content')
    expect(content).not.toContain('data-knowledge-title')
    expect(editor).toMatch(/v-show="panel === 'content'" id="knowledge-content-panel"/)
    expect(editor).toMatch(/v-show="panel === 'details'" id="knowledge-details-panel"/)
  })

  it('gives the text at least the window, and lets it grow with what’s written (the page scrolls, not a box)', () => {
    expect(editor).toMatch(/class="field mt-0 min-h-\[max\(20rem,calc\(100dvh-26rem\)\)\] resize-none overflow-hidden \[field-sizing:content\][^"]*"\s+placeholder="Write in Markdown…"/)
    expect(editor).toContain("if (CSS.supports('field-sizing', 'content')) return")
    expect(editor).toMatch(/el\.style\.height = `\$\{el\.scrollHeight \+ el\.offsetHeight - el\.clientHeight\}px`/)
    expect(editor).toContain("watch([content, panel, mode], () => nextTick(fit), { flush: 'post' })")
  })

  it('has one set of actions for both views (Revert, Cancel, Save), and what a save answered beside them', () => {
    expect(editor.match(/<PageActions>/g)).toHaveLength(1)
    const actions = editor.slice(editor.indexOf('<PageActions>'), editor.indexOf('</PageActions>'))
    for (const it of ['data-knowledge-revert', 'Cancel', 'data-knowledge-save', 'data-knowledge-stale', 'data-knowledge-problems', 'data-knowledge-base']) expect(actions).toContain(it)
  })

  it('marks the view that has something to fix, on its tab, for everyone', () => {
    expect(editor).toMatch(/v-if="toFix\[p\.key\]"[^>]*data-knowledge-to-fix/)
    expect(editor).toMatch(/v-if="toFix\[p\.key\]" class="sr-only">\(something to fix\)/)
    expect(editor).toContain('details: flagged(knowledgeTitleProblem(title.value), knowledgeDescriptionProblem(description.value))')
  })
})
