// Each output place's state as a quiet mark, its tone and its words: the same wherever a place is
// listed (the Builds tree, an object's rows). Never the only signal: the words go with it.
import type { PlaceState } from './trees'

export const PLACE_MARK: Record<PlaceState, { mark: string; tone: string; words: string }> = {
  made: { mark: '✓', tone: 'text-emerald-600', words: 'Made' },
  needed: { mark: '○', tone: 'text-amber-600', words: 'Needs a value' },
  left_out: { mark: '–', tone: 'text-slate-400', words: 'Left out' },
  partly: { mark: '◐', tone: 'text-amber-600', words: 'Partly made' },
  problem: { mark: '!', tone: 'text-red-600', words: 'Needs fixing' },
}
