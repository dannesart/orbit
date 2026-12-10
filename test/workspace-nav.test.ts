import { describe, expect, it } from 'vitest'
import { personalPlaceOf, personalPlaces } from '../app/utils/personalNav'
import { placeOf, workspacePlaces } from '../app/utils/workspaceNav'

describe('workspacePlaces', () => {
  it('lists Home, Workflows, Definitions, People and Settings for the workspace, in that order', () => {
    expect(workspacePlaces('abc', true)).toEqual([
      { key: 'home', label: 'Home', to: '/w/abc' },
      { key: 'workflows', label: 'Workflows', to: '/w/abc/workflows' },
      { key: 'definitions', label: 'Definitions', to: '/w/abc/definitions' },
      { key: 'people', label: 'People', to: '/w/abc/people' },
      { key: 'settings', label: 'Settings', to: '/w/abc/settings' },
    ])
  })

  it('calls Settings “About” for people who can only read it', () => {
    expect(workspacePlaces('abc', false).map((p) => p.label)).toEqual(['Home', 'Workflows', 'Definitions', 'People', 'About'])
  })
})

describe('placeOf', () => {
  it('recognises each place, with or without a trailing slash, query or hash', () => {
    expect(placeOf('/w/abc', 'abc')).toBe('home')
    expect(placeOf('/w/abc/', 'abc')).toBe('home')
    expect(placeOf('/w/abc/people', 'abc')).toBe('people')
    expect(placeOf('/w/abc/people/', 'abc')).toBe('people')
    expect(placeOf('/w/abc/settings?x=1', 'abc')).toBe('settings')
    expect(placeOf('/w/abc/settings#name', 'abc')).toBe('settings')
  })

  it('treats the Definitions Library and everything in it as Definitions', () => {
    expect(placeOf('/w/abc/definitions', 'abc')).toBe('definitions')
    expect(placeOf('/w/abc/definitions/', 'abc')).toBe('definitions')
    expect(placeOf('/w/abc/definitions/new', 'abc')).toBe('definitions')
    expect(placeOf('/w/abc/definitions/0b6f7f5e-3c9a-4c1e-9b1a-2d6c1f8e9a01?x=1', 'abc')).toBe('definitions')
    expect(placeOf('/w/abc/definitionsx', 'abc')).toBe('home')
  })

  it('treats the Workflows Library and everything in it (a new one, a Designer) as Workflows', () => {
    expect(placeOf('/w/abc/workflows', 'abc')).toBe('workflows')
    expect(placeOf('/w/abc/workflows/', 'abc')).toBe('workflows')
    expect(placeOf('/w/abc/workflows/new', 'abc')).toBe('workflows')
    expect(placeOf('/w/abc/workflows/0b6f7f5e-3c9a-4c1e-9b1a-2d6c1f8e9a01', 'abc')).toBe('workflows')
    expect(placeOf('/w/abc/workflowsx', 'abc')).toBe('home')
  })

  it('treats anything else in the workspace as Home', () => {
    expect(placeOf('/w/abc/peoples', 'abc')).toBe('home')
    expect(placeOf('/w/abc?welcome=1', 'abc')).toBe('home')
  })
})

describe('personalPlaces', () => {
  it('lists Profile, then Assistants only where assistant connections are available; never Preferences yet', () => {
    expect(personalPlaces({ assistants: true })).toEqual([
      { key: 'profile', label: 'Profile', to: { path: '/settings', query: {} } },
      { key: 'assistants', label: 'Assistants', to: { path: '/settings/assistants', query: {} } },
    ])
    expect(personalPlaces({ assistants: false }).map((p) => p.key)).toEqual(['profile'])
  })

  it('keeps the way back on every place, so moving between them never loses it', () => {
    for (const p of personalPlaces({ back: '/w/abc/people', assistants: true })) expect(p.to).toMatchObject({ query: { back: '/w/abc/people' } })
  })
})

describe('personalPlaceOf', () => {
  it('knows Assistants, and treats anything else in the personal area as Profile', () => {
    expect(personalPlaceOf('/settings/assistants')).toBe('assistants')
    expect(personalPlaceOf('/settings/assistants/?back=%2F')).toBe('assistants')
    expect(personalPlaceOf('/settings')).toBe('profile')
    expect(personalPlaceOf('/settings?back=%2Fw%2Fx')).toBe('profile')
    expect(personalPlaceOf('/settings/preferences')).toBe('profile')
  })
})
