// How a Transform step's Mapping stands, in words: on the Designer's canvas card and inspector (from
// the server's summary), and in Mapping Studio (from the shared assessment of what's on screen). The
// applied Mapping and the draft are always said apart: an unfinished or wrong draft never makes the
// applied Mapping sound any less applied. Words only: every state is the shared assessment's.
import type { DefinitionRef } from '#shared/features/definitions'
import type { MappingAssessment, MappingAssessmentState } from '#shared/features/mappingDrafts'
import type { MappingStepSummary } from '~~/server/utils/mappings'

export type Tone = 'quiet' | 'problem' | 'ready'

const plural = (n: number, one: string, many: string) => (n === 1 ? `1 ${one}` : `${n} ${many}`)

/** The draft's state, in a few words and a tone: what Studio's status says, and the inspector's second line. */
export function draftWords(state: MappingAssessmentState, counts: { unfinished: number; invalid: number; unresolved: number }): { words: string; tone: Tone } {
  switch (state) {
    case 'unresolved': return { words: 'A Definition it uses can’t be found here', tone: 'problem' }
    case 'invalid': return { words: plural(counts.invalid, 'thing to fix', 'things to fix'), tone: 'problem' }
    case 'incomplete': return { words: `${plural(Math.max(counts.unfinished, 1), 'thing', 'things')} still to do`, tone: 'quiet' }
    case 'unchanged': return { words: 'Same as applied', tone: 'ready' }
    case 'applicable': return { words: 'Ready to apply', tone: 'ready' }
  }
}

export const countsOf = (assessment: Pick<MappingAssessment, 'problems'>) => ({
  unfinished: assessment.problems.filter((p) => p.category === 'unfinished').length,
  invalid: assessment.problems.filter((p) => p.category === 'invalid').length,
  unresolved: assessment.problems.filter((p) => p.category === 'unresolved').length,
})

/** One Transform step's Mapping, for its canvas card and inspector. */
export interface MappingStanding {
  /** The headline: what's applied, or how setting it up stands. */
  note: string
  tone: Tone
  /** About the draft, when it differs from what's applied: said apart, quietly. */
  draft: string | null
  /** What it builds: the applied Mapping's output, or the draft's while nothing is applied. */
  builds: DefinitionRef | null
  /** Whether anything exists yet (a saved draft or an applied version): "Edit Mapping" rather than "Set up Mapping". */
  started: boolean
}

export function mappingStanding(summary: MappingStepSummary | null | undefined): MappingStanding {
  if (!summary || (!summary.draft && !summary.applied)) return { note: 'Not set up yet', tone: 'quiet', draft: null, builds: null, started: false }
  const draft = draftWords(summary.state, summary.problems)
  if (summary.applied) {
    const differs = summary.state !== 'unchanged'
    return {
      note: `Mapping v${summary.applied.version} applied`,
      tone: 'ready',
      draft: differs ? (summary.state === 'applicable' ? 'Draft changes ready to apply' : `Draft changes: ${draft.words.toLowerCase()}`) : null,
      builds: summary.applied.output,
      started: true,
    }
  }
  return {
    note: summary.state === 'applicable' ? 'Ready to apply' : summary.state === 'incomplete' ? 'Mapping not finished' : draft.words,
    tone: summary.state === 'applicable' || summary.state === 'incomplete' ? 'quiet' : 'problem',
    draft: null,
    builds: summary.draft?.output ?? null,
    started: true,
  }
}
