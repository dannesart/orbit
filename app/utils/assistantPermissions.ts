// What assistants may do, grouped around the places people know in Orbit (Knowledge, Workflows, Definitions,
// Features), for every screen that shows it: Workspace Settings, Personal settings and connecting an assistant.
// Presentation only: each capability is still decided on its own, by the server (assistant-authority.ts).
import type { NavIconName } from '~/components/WorkspaceNavIcon.vue'
import type { AssistantCapability } from '~~/server/utils/authority'

type Place = 'knowledge' | 'workflows' | 'definitions' | 'features'

const PLACES: readonly { key: Place; name: string }[] = [
  { key: 'knowledge', name: 'Knowledge' },
  { key: 'workflows', name: 'Workflows' },
  { key: 'definitions', name: 'Definitions' },
  { key: 'features', name: 'Features' },
]

/** Each capability's place, and its name there, where the place needn't be repeated. In order, within a place. */
const CAPABILITIES: Record<AssistantCapability, { place: Place; name: string }> = {
  read_knowledge: { place: 'knowledge', name: 'Read' },
  suggest_knowledge_changes: { place: 'knowledge', name: 'Suggest changes' },
  read_workflows: { place: 'workflows', name: 'Read' },
  suggest_test_cases: { place: 'workflows', name: 'Suggest Test cases' },
  read_definitions: { place: 'definitions', name: 'Read' },
  read_features: { place: 'features', name: 'Read' },
}
/** Every capability there is, in the order they're shown. */
export const ALL_CAPABILITIES = Object.keys(CAPABILITIES) as AssistantCapability[]

export interface PermissionGroup<T> {
  key: string
  name: string
  icon: NavIconName
  permissions: { name: string; item: T }[]
}

/**
 * What's given, by place: only places with something in them. A capability this page doesn't know (from a newer
 * Orbit) is never left out: it's shown last, under its own full name.
 */
export function permissionGroups<T extends { capability: string; label?: string }>(items: readonly T[]): PermissionGroup<T>[] {
  const groups: PermissionGroup<T>[] = PLACES.map(({ key, name }) => ({
    key, name, icon: key,
    permissions: ALL_CAPABILITIES.flatMap((c) => {
      const item = CAPABILITIES[c].place === key ? items.find((i) => i.capability === c) : undefined
      return item ? [{ name: CAPABILITIES[c].name, item }] : []
    }),
  }))
  const unknown = items.filter((i) => !Object.hasOwn(CAPABILITIES, i.capability))
  groups.push({ key: 'other', name: 'Other', icon: 'assistants', permissions: unknown.map((item) => ({ name: item.label ?? item.capability, item })) })
  return groups.filter((g) => g.permissions.length)
}
