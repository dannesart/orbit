import type { RouteLocationRaw } from 'vue-router'
import { safeDestination } from './returnTo'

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

/** Whether a path is in the personal area (/settings and every page under it). */
export function isPersonalPath(path: string): boolean {
  const rest = path.replace(/[?#].*$/, '').replace(/\/+$/, '').toLowerCase()
  return rest === '/settings' || rest.startsWith('/settings/')
}

/**
 * Where the personal area returns to: `back`, when it's a safe destination (safeDestination) outside
 * the personal area. A `back` that leads into the personal area itself (a link that nested one way
 * back inside another) is followed to its own `back`, so the way out is always the place Personal
 * settings was first opened from; null when there's none (the way back is then Orbit's arrival).
 */
export function personalReturn(back: unknown): string | null {
  let destination = safeDestination(back)
  for (let hops = 0; destination && isPersonalPath(destination); hops++) {
    if (hops === 5) return null
    const query = destination.split('#')[0]!.split('?')[1] ?? ''
    destination = safeDestination(new URLSearchParams(query).get('back'))
  }
  return destination
}

/**
 * "Personal settings", chosen from wherever the person is: Profile, remembering where they came from.
 * From inside the personal area it keeps the way back it already has (never nesting one way back
 * inside another); on Profile itself there's nowhere to go (null).
 */
export function personalSettingsLink(route: { path: string; fullPath: string; query: Record<string, unknown> }): RouteLocationRaw | null {
  if (!isPersonalPath(route.path)) return { path: '/settings', query: { back: route.fullPath } }
  if (personalPlaceOf(route.path) === 'profile') return null
  const back = personalReturn(route.query.back)
  return { path: '/settings', query: back ? { back } : {} }
}
