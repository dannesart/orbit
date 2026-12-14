/**
 * Where the rail's moon sits (PlaceNav): its offset from the top of the rail, counted in the rail's own
 * spacing, so it's right from the first, server-rendered paint and follows the spacing wherever it
 * changes (main.css, .place-rail). Each group before the current place's adds its two 1px borders, its
 * padding, its places and the gaps between them (and, in the first, the way back with its divider and
 * the gaps around it), then the split to the next group; then the current group's top border and
 * padding (and way back), and the places before it in its group.
 *
 * Null when the current place is in none of the groups (nothing is highlighted).
 */
export interface RailMoonTally { px: number; pad: number; gap: number; place: number; split: number }

export function railMoonTally(groups: readonly (readonly string[])[], current: string, withBack: boolean): RailMoonTally | null {
  const g = groups.findIndex((group) => group.includes(current))
  if (g < 0) return null
  const tally: RailMoonTally = { px: 0, pad: 0, gap: 0, place: 0, split: 0 }
  const back = () => { tally.place += 1; tally.gap += 2; tally.px += 1 }
  groups.slice(0, g).forEach((group, h) => {
    tally.px += 2
    tally.pad += 2
    tally.place += group.length
    tally.gap += group.length - 1
    tally.split += 1
    if (h === 0 && withBack) back()
  })
  tally.px += 1
  tally.pad += 1
  if (g === 0 && withBack) back()
  const i = groups[g]!.indexOf(current)
  tally.place += i
  tally.gap += i
  return tally
}

/** The tally as CSS, in the rail's custom properties (a place is 3rem). */
export const railMoonOffset = (t: RailMoonTally) =>
  `calc(${t.px}px + ${t.pad} * var(--rail-pad) + ${t.gap} * var(--rail-gap) + ${t.place} * 3rem + ${t.split} * var(--rail-split))`
