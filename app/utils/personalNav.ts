import type { RouteLocationRaw } from 'vue-router'

/**
 * The places in the personal area (Personal settings), in the order the navigation shows them.
 * Planned, not offered yet: Preferences (/settings/preferences: appearance, language and the like).
 */
export type PersonalPlace = 'profile' | 'assistants'

export interface PersonalPlaceLink {
  key: PersonalPlace
  label: string
  to: RouteLocationRaw
}

/**
 * Profile, and Assistants when assistant connections are available in this deployment. Each keeps
 * the way back (`back`, validated where it's used, by safeDestination), so moving between them never
 * loses the workspace Personal settings was opened from.
 */
export function personalPlaces({ back, assistants }: { back?: string; assistants: boolean }): PersonalPlaceLink[] {
  const query = back ? { back } : {}
  return [
    { key: 'profile' as const, label: 'Profile', to: { path: '/settings', query } },
    ...(assistants ? [{ key: 'assistants' as const, label: 'Assistants', to: { path: '/settings/assistants', query } }] : []),
  ]
}

/** Which place a path in the personal area is; anything else in it counts as Profile. */
export function personalPlaceOf(path: string): PersonalPlace {
  const rest = path.replace(/[?#].*$/, '').replace(/\/+$/, '')
  return rest === '/settings/assistants' ? 'assistants' : 'profile'
}
