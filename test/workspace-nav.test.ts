import { describe, expect, it } from 'vitest'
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
