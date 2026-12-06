// A Definition's next version: what makes one worth making, and the words for when it isn't. Shared
// by the server, which decides, and the page, which says so before asking.
//
//   - A version is its contract: its properties' names, types, requiredness and membership, at every
//     level (Orbit's own comparison, sameFields). The order of properties is for people and isn't
//     part of it, so reordering alone never makes a version.
//   - A next version must differ from its immediate predecessor, the latest version. It may be
//     exactly like an earlier one (v1 → v2 → back to v1's properties as v3): it's still a version of
//     its own, with its own identity (id + version). Identical structures never make two versions
//     interchangeable. (The approved experiment, d166c65, refused a match with any earlier version;
//     the product owner revised that in review of PR #62.)
//   - A next version follows the version it was started from, and only if that is still the latest.
//     A draft started from an older one is never published, merged or moved onto the newer one.
import { type Field, sameFields } from './definitions'

/** Whether these properties are exactly the latest version's (in any order): then there's no next version to make. */
export const unchangedFrom = (latest: { readonly fields: readonly Field[] }, fields: readonly Field[]): boolean => sameFields(latest.fields, fields)

/** Why a draft exactly like the latest version, `version`, makes no new version. */
export const unchangedWords = (version: number) =>
  `Nothing in the contract has changed from version ${version}, so there’s no new version to make. Changing only the order of properties doesn’t change it.`

/** Why a draft from version `basedOn` can't be saved once version `latest` exists. */
export const staleWords = (basedOn: number, latest: number) =>
  `Version ${latest} was published while you were editing, so this draft from version ${basedOn} can’t be saved. Nothing was published, and your draft is still here.`
