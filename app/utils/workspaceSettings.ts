/**
 * Workspace Settings' sections, in the order its tabs show them. The selected one is in the address
 * (`?section=assistants`; General has none), so a refresh or a shared link opens the same section.
 * Assistants is offered only where assistant connections are available in this deployment.
 */
export type WorkspaceSettingsSection = 'general' | 'assistants'

export function workspaceSettingsSections(assistants: boolean): { key: WorkspaceSettingsSection; label: string }[] {
  return [{ key: 'general', label: 'General' }, ...(assistants ? [{ key: 'assistants' as const, label: 'Assistants' }] : [])]
}

/** The section an address asks for: anything unknown or not offered here is General. */
export function workspaceSettingsSectionOf(section: unknown, assistants: boolean): WorkspaceSettingsSection {
  const asked = Array.isArray(section) ? section[0] : section
  return asked === 'assistants' && assistants ? 'assistants' : 'general'
}

/** The query that selects a section, keeping whatever else the address carries. */
export function workspaceSettingsQuery<T>(query: Record<string, T>, section: WorkspaceSettingsSection): Record<string, T | string> {
  const { section: _, ...rest } = query
  return section === 'general' ? rest : { ...rest, section }
}
