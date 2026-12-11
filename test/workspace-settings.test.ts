import { describe, expect, it } from 'vitest'
import { workspaceSettingsQuery, workspaceSettingsSectionOf, workspaceSettingsSections } from '../app/utils/workspaceSettings'

describe('Workspace Settings sections', () => {
  it('offers General, and Assistants only where assistant connections are available', () => {
    expect(workspaceSettingsSections(true).map((s) => s.key)).toEqual(['general', 'assistants'])
    expect(workspaceSettingsSections(false).map((s) => s.key)).toEqual(['general'])
  })

  it('opens the section the address asks for, and General for anything else', () => {
    expect(workspaceSettingsSectionOf('assistants', true)).toBe('assistants')
    expect(workspaceSettingsSectionOf(['assistants', 'general'], true)).toBe('assistants')
    expect(workspaceSettingsSectionOf('assistants', false)).toBe('general') // not offered here
    for (const asked of [undefined, null, '', 'general', 'Assistants', 'billing', ['billing'], 42]) {
      expect(workspaceSettingsSectionOf(asked, true)).toBe('general')
    }
  })

  it('puts the selected section in the address, keeping the rest of it; General needs none', () => {
    expect(workspaceSettingsQuery({}, 'assistants')).toEqual({ section: 'assistants' })
    expect(workspaceSettingsQuery({ section: 'assistants', x: '1' }, 'general')).toEqual({ x: '1' })
    expect(workspaceSettingsQuery({ section: 'general', x: '1' }, 'assistants')).toEqual({ x: '1', section: 'assistants' })
  })
})
