import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { greeting, timeOfDay } from '../app/utils/greeting'
import { novaAt } from '../app/utils/nova'

describe('greeting', () => {
  it('follows the local time of day', () => {
    expect(greeting('Ada', 5)).toBe('Good morning, Ada.')
    expect(greeting('Ada', 11)).toBe('Good morning, Ada.')
    expect(greeting('Ada', 12)).toBe('Good afternoon, Ada.')
    expect(greeting('Ada', 17)).toBe('Good afternoon, Ada.')
    expect(greeting('Ada', 18)).toBe('Good evening, Ada.')
    expect(greeting('Ada', 22)).toBe('Good evening, Ada.')
  })

  it('is usually a plain hello late at night, and only occasionally a wink', () => {
    for (const hour of [23, 0, 2, 4]) {
      expect(greeting('Ada', hour, 0.9)).toBe('Hello, Ada.')
      expect(greeting('Ada', hour, 0.1)).toBe('Still up, Ada?')
    }
    const winks = Array.from({ length: 1000 }, (_, i) => greeting('Ada', 1, i / 1000)).filter((g) => g.startsWith('Still'))
    expect(winks).toHaveLength(250)
  })

  it('never winks during the day', () => {
    for (let hour = 5; hour < 23; hour++) expect(greeting('Ada', hour, 0)).not.toMatch(/Still up/)
  })
})

describe('Nova', () => {
  const pose = (hour: number) => novaAt(hour).src.match(/nova-(\w+)/)?.[1]

  it('changes at the same hours as the greeting', () => {
    expect([4, 5, 11, 12, 17, 18, 22, 23, 0].map((h) => [h, timeOfDay(h), pose(h)])).toEqual([
      [4, 'night', 'night'],
      [5, 'morning', 'morning'], [11, 'morning', 'morning'],
      [12, 'afternoon', 'daytime'], [17, 'afternoon', 'daytime'],
      [18, 'evening', 'evening'], [22, 'evening', 'evening'],
      [23, 'night', 'night'], [0, 'night', 'night'],
    ])
  })

  it('has one pose for every hour, sized as its file is', () => {
    for (let hour = 0; hour < 24; hour++) {
      const { width, height } = novaAt(hour)
      const file = readFileSync(new URL(`../app/assets/illustrations/nova-${pose(hour)}.webp`, import.meta.url))
      expect(file.toString('ascii', 12, 16)).toBe('VP8X') // with transparency: its size is in this header
      expect([1 + file.readUIntLE(24, 3), 1 + file.readUIntLE(27, 3)]).toEqual([width, height])
    }
  })
})
