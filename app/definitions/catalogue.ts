// The building blocks one workspace's model builder may use, and how references are read on its
// pages: the workspace's own Definitions, every version, exactly as the server answered
// (GET /api/workspaces/:id/definitions/catalogue). Never another workspace's: the server never sends
// them, so they can't be offered, shown or resolved here. Adapted from the approved Orbit Studio
// experiment (d166c65, app/dev/definitions/catalogue.ts) without its samples or Orbit-provided
// Definitions.
//
// It resolves references exactly as Orbit does (shared/features/definitions.ts, Resolve): by exact
// identity and version, never "the latest". Whether a reference is allowed, acyclic and within the
// depth limit is Orbit's own check (checkFields, through draftProblems), never decided here; the
// server checks again, authoritatively, when a version is saved.
import { type DefinitionRef, type DefinitionVersion, type Resolve, sameDefinition } from '#shared/features/definitions'
import { refWords } from '#shared/features/definitionWords'
import type { DefinitionCatalogue as CatalogueAnswer } from '~~/server/utils/definitions'
import { type Appearance, appearanceOf } from './appearance'
import type { DraftContext } from './draft'

/** One Definition offered as a building block, with every version that can be referenced. */
export interface BuildingBlock {
  readonly id: string
  /** Its name now (each version keeps the name it was published with). */
  readonly name: string
  /** Its description and appearance now: metadata, never part of a version. */
  readonly description: string
  readonly appearance: Appearance
  /** Oldest first. The last is the latest, offered first, but a reference always names one exactly. */
  readonly versions: readonly DefinitionVersion[]
}

export interface Catalogue {
  readonly blocks: readonly BuildingBlock[]
  readonly resolve: Resolve
  /** The block a version belongs to, if it's this workspace's. */
  readonly find: (id: string) => BuildingBlock | null
  /**
   * "Address · v2": how a referenced version is named for people, by the name that exact version was
   * published with. One that can't be resolved here is named by its identity only.
   */
  readonly label: (ref: DefinitionRef) => string
  /** What a draft in this workspace is checked against (draftProblems). */
  readonly context: DraftContext
}

export function definitionCatalogue(workspaceId: string, answer: CatalogueAnswer | null | undefined): Catalogue {
  const blocks: BuildingBlock[] = (answer?.definitions ?? []).map((d) => ({
    id: d.id,
    name: d.name,
    description: d.description,
    appearance: appearanceOf(d),
    versions: d.versions.map((v) => ({ id: d.id, version: v.version, name: v.name, workspaceId, fields: v.fields })),
  }))
  const find = (id: string) => blocks.find((b) => b.id === id) ?? null
  const resolve: Resolve = (ref) => find(ref.id)?.versions.find((v) => sameDefinition(v, ref)) ?? null
  const label = (ref: DefinitionRef) => {
    const version = resolve(ref)
    return version ? `${version.name} · v${ref.version}` : refWords(ref)
  }
  return { blocks, find, resolve, label, context: { owner: workspaceId, resolve, label } }
}
