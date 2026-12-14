import { describe, expect, it } from 'vitest'
import { personalPlaceOf, personalPlaces, personalReturn, personalSettingsLink } from '../app/utils/personalNav'
import { placeOf, workspaceBack, workspacePlaces } from '../app/utils/workspaceNav'

describe('workspacePlaces', () => {
  it('lists Home, Workflows, Executions, Definitions, Features, Knowledge, People and Settings for the workspace, in that order', () => {
    expect(workspacePlaces('abc', true)).toEqual([
      { key: 'home', label: 'Home', to: '/w/abc' },
      { key: 'workflows', label: 'Workflows', to: '/w/abc/workflows' },
      { key: 'executions', label: 'Executions', to: '/w/abc/executions' },
      { key: 'definitions', label: 'Definitions', to: '/w/abc/definitions' },
      { key: 'features', label: 'Features', to: '/w/abc/features' },
      { key: 'knowledge', label: 'Knowledge', to: '/w/abc/knowledge' },
      { key: 'people', label: 'People', to: '/w/abc/people' },
      { key: 'settings', label: 'Settings', to: '/w/abc/settings' },
    ])
  })

  it('calls Settings “About” for people who can only read it', () => {
    expect(workspacePlaces('abc', false).map((p) => p.label)).toEqual(['Home', 'Workflows', 'Executions', 'Definitions', 'Features', 'Knowledge', 'People', 'About'])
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

  it('treats the Feature Library and every Feature in it as Features', () => {
    expect(placeOf('/w/abc/features', 'abc')).toBe('features')
    expect(placeOf('/w/abc/features/', 'abc')).toBe('features')
    expect(placeOf('/w/abc/features/orbit.transform?version=1', 'abc')).toBe('features')
    expect(placeOf('/w/abc/featuresx', 'abc')).toBe('home')
  })

  it('treats the Knowledge Library and everything in it (a new document, one being read or edited) as Knowledge', () => {
    expect(placeOf('/w/abc/knowledge', 'abc')).toBe('knowledge')
    expect(placeOf('/w/abc/knowledge/', 'abc')).toBe('knowledge')
    expect(placeOf('/w/abc/knowledge/new', 'abc')).toBe('knowledge')
    expect(placeOf('/w/abc/knowledge/0b6f7f5e-3c9a-4c1e-9b1a-2d6c1f8e9a01?revision=2', 'abc')).toBe('knowledge')
    expect(placeOf('/w/abc/knowledge/0b6f7f5e-3c9a-4c1e-9b1a-2d6c1f8e9a01/edit', 'abc')).toBe('knowledge')
    expect(placeOf('/w/abc/knowledgex', 'abc')).toBe('home')
  })

  it('treats the Executions and every run in it (a new one, one opened) as Executions', () => {
    expect(placeOf('/w/abc/executions', 'abc')).toBe('executions')
    expect(placeOf('/w/abc/executions/new?workflow=x', 'abc')).toBe('executions')
    expect(placeOf('/w/abc/executions/0b6f7f5e-3c9a-4c1e-9b1a-2d6c1f8e9a01', 'abc')).toBe('executions')
    expect(placeOf('/w/abc/executionsx', 'abc')).toBe('home')
    expect(workspaceBack('/w/abc/executions/new', 'abc')).toEqual({ to: '/w/abc/executions', label: 'Back to Executions' })
  })

  it('treats the Workflows Library and everything in it (a new one, a Designer) as Workflows', () => {
    expect(placeOf('/w/abc/workflows', 'abc')).toBe('workflows')
    expect(placeOf('/w/abc/workflows/', 'abc')).toBe('workflows')
    expect(placeOf('/w/abc/workflows/new', 'abc')).toBe('workflows')
    expect(placeOf('/w/abc/workflows/0b6f7f5e-3c9a-4c1e-9b1a-2d6c1f8e9a01', 'abc')).toBe('workflows')
    expect(placeOf('/w/abc/workflowsx', 'abc')).toBe('home')
  })

  it('leads back from a page below a place to that place’s Library, and from the places themselves nowhere', () => {
    expect(workspaceBack('/w/abc/definitions/new', 'abc')).toEqual({ to: '/w/abc/definitions', label: 'Back to Definitions' })
    expect(workspaceBack('/w/abc/definitions/0b6f7f5e-3c9a-4c1e-9b1a-2d6c1f8e9a01?version=2', 'abc')).toEqual({ to: '/w/abc/definitions', label: 'Back to Definitions' })
    expect(workspaceBack('/w/abc/workflows/new', 'abc')).toEqual({ to: '/w/abc/workflows', label: 'Back to Workflows' })
    expect(workspaceBack('/w/abc/workflows/0b6f7f5e-3c9a-4c1e-9b1a-2d6c1f8e9a01', 'abc')).toEqual({ to: '/w/abc/workflows', label: 'Back to Workflows' })
    expect(workspaceBack('/w/abc/features/orbit.console?version=1', 'abc')).toEqual({ to: '/w/abc/features', label: 'Back to Features' })
    expect(workspaceBack('/w/abc/knowledge/new', 'abc')).toEqual({ to: '/w/abc/knowledge', label: 'Back to Knowledge' })
    expect(workspaceBack('/w/abc/knowledge/0b6f7f5e-3c9a-4c1e-9b1a-2d6c1f8e9a01/edit', 'abc')).toEqual({ to: '/w/abc/knowledge', label: 'Back to Knowledge' })
    for (const path of ['/w/abc', '/w/abc/workflows', '/w/abc/workflows/', '/w/abc/definitions?created=x', '/w/abc/features', '/w/abc/knowledge', '/w/abc/people', '/w/abc/settings?section=assistants', '/w/abc/workflowsx/new']) {
      expect(workspaceBack(path, 'abc'), path).toBeNull()
    }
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

describe('the way back from the personal area', () => {
  const at = (fullPath: string) => {
    const [path, search = ''] = fullPath.split('?')
    return { path: path!, fullPath, query: Object.fromEntries(new URLSearchParams(search)) }
  }

  it('opens Profile from anywhere else, remembering exactly where that was', () => {
    expect(personalSettingsLink(at('/w/abc/people?x=1'))).toEqual({ path: '/settings', query: { back: '/w/abc/people?x=1' } })
  })

  it('keeps the original way back from inside the personal area, never nesting one in another', () => {
    // Regression: from Assistants, "Personal settings" made Assistants itself the way back.
    expect(personalSettingsLink(at('/settings/assistants?back=/w/abc'))).toEqual({ path: '/settings', query: { back: '/w/abc' } })
    expect(personalSettingsLink(at('/settings/assistants'))).toEqual({ path: '/settings', query: {} })
    expect(personalSettingsLink(at('/settings?back=/w/abc'))).toBeNull() // already on Profile
  })

  it('follows a way back that leads into the personal area out to where it was first opened from', () => {
    expect(personalReturn('/w/abc/people?tab=1')).toBe('/w/abc/people?tab=1')
    expect(personalReturn('/settings/assistants?back=%2Fw%2Fabc')).toBe('/w/abc')
    expect(personalReturn(`/settings?back=${encodeURIComponent('/settings/assistants?back=/w/abc')}`)).toBe('/w/abc')
    expect(personalReturn('/settings/assistants')).toBeNull() // nowhere outside: Orbit's arrival
    expect(personalReturn('//evil.example')).toBeNull()
    expect(personalReturn(undefined)).toBeNull()
    let loop = '/w/abc'
    for (let i = 0; i < 8; i++) loop = `/settings?back=${encodeURIComponent(loop)}`
    expect(personalReturn(loop)).toBeNull() // absurdly deep: given up on, never followed forever
  })

  it('offers places that carry the resolved way back', () => {
    const back = personalReturn('/settings/assistants?back=%2Fw%2Fabc') ?? undefined
    for (const p of personalPlaces({ back, assistants: true })) expect(p.to).toMatchObject({ query: { back: '/w/abc' } })
  })
})
