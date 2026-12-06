// A Definition's appearance: one of Orbit's curated icons and one of its colours, chosen by people to
// tell their Definitions apart. Identity metadata, like the Definition's current name and description:
// kept beside its versions, never in one. Changing it makes no version, changes no identity, and
// plays no part in what a Definition accepts or in any reference to it.
//
// Only these identifiers exist: the server refuses anything else (never SVG, HTML or CSS from a
// request), and the app draws each from its own outlines and palette (app/definitions/appearance.ts).
// The set is the approved experiment's (d166c65, app/dev/definitions/appearance.ts).

export const DEFINITION_ICONS = [
  'definition', 'person', 'group', 'building', 'receipt', 'document', 'folder', 'box', 'cart', 'tag', 'card', 'money',
  'calendar', 'clock', 'mail', 'phone', 'pin', 'globe', 'truck', 'star', 'heart', 'flag', 'key', 'chart',
] as const
export type DefinitionIcon = (typeof DEFINITION_ICONS)[number]

export const DEFINITION_COLORS = ['pink', 'purple', 'blue', 'cyan', 'green', 'yellow', 'orange', 'slate'] as const
export type DefinitionColor = (typeof DEFINITION_COLORS)[number]

export interface Appearance {
  readonly icon: DefinitionIcon
  readonly color: DefinitionColor
}

/** What every Definition looks like until someone chooses: the Definition icon, in neutral slate. */
export const DEFAULT_APPEARANCE: Appearance = Object.freeze({ icon: 'definition', color: 'slate' })

export const isDefinitionIcon = (value: unknown): value is DefinitionIcon => typeof value === 'string' && (DEFINITION_ICONS as readonly string[]).includes(value)
export const isDefinitionColor = (value: unknown): value is DefinitionColor => typeof value === 'string' && (DEFINITION_COLORS as readonly string[]).includes(value)

/** An appearance as stored, made safe to show: anything unknown (say, from a newer Orbit) shows as the default. */
export const appearanceOf = (value: { icon?: unknown; color?: unknown } | null | undefined): Appearance => ({
  icon: isDefinitionIcon(value?.icon) ? value.icon : DEFAULT_APPEARANCE.icon,
  color: isDefinitionColor(value?.color) ? value.color : DEFAULT_APPEARANCE.color,
})

export const sameAppearance = (a: Appearance, b: Appearance) => a.icon === b.icon && a.color === b.color

/** A description: optional, for people, at most this many characters. */
export const DESCRIPTION_MAX = 280
