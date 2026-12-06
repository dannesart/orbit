// A Definition's next version: what makes one worth making, and the words for when it isn't. Shared
// by the server, which decides, and the page, which says so before asking. Ported from the approved
// Orbit Studio experiment (d166c65, app/dev/definitions/model.ts: versionLike and its words).
//
//   - A version is its contract: its properties' names, types, requiredness and membership, at every
//     level (Orbit's own comparison, sameFields). The order of properties is for people and isn't
//     part of it, so reordering alone never makes a version.
//   - A version exactly like one that already exists, the latest or an earlier one, is never made:
//     that version already says it.
//   - A next version follows the version it was started from, and only if that is still the latest.
//     A draft started from an older one is never published, merged or moved onto the newer one.
import { type Field, sameFields } from './definitions'

/** The existing version with exactly these properties (in any order), if there is one. */
export const versionLike = <V extends { version: number; fields: readonly Field[] }>(versions: readonly V[], fields: readonly Field[]): V | null =>
  versions.find((v) => sameFields(v.fields, fields)) ?? null

/** Why a draft from version `basedOn` that is exactly version `same` makes no new version. */
export function unchangedWords(same: number, basedOn: number): string {
  return same === basedOn
    ? `Nothing in the contract has changed from version ${same}, so there’s no new version to make. Changing only the order of properties doesn’t change it.`
    : `This is exactly version ${same}. Use version ${same} instead of making another.`
}

/** Why a draft from version `basedOn` can't be saved once version `latest` exists. */
export const staleWords = (basedOn: number, latest: number) =>
  `Version ${latest} was published while you were editing, so this draft from version ${basedOn} can’t be saved. Nothing was published, and your draft is still here.`
