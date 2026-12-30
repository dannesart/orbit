export type TimeOfDay = 'morning' | 'afternoon' | 'evening' | 'night'

/** The part of the day at a local hour (0-23): the one place its boundaries are decided. */
export function timeOfDay(hour: number): TimeOfDay {
  if (hour >= 5 && hour < 12) return 'morning'
  if (hour >= 12 && hour < 18) return 'afternoon'
  if (hour >= 18 && hour < 23) return 'evening'
  return 'night'
}

/**
 * A natural greeting for the local hour. Late at night it is usually a plain hello, and only
 * occasionally (`chance` below 0.25) a wink, so it never becomes a catchphrase.
 */
export function greeting(name: string, hour: number, chance = Math.random()): string {
  const part = timeOfDay(hour)
  if (part !== 'night') return `Good ${part}, ${name}.`
  return chance < 0.25 ? `Still up, ${name}?` : `Hello, ${name}.`
}
