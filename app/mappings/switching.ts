// Changing what a Mapping reads or builds, never silently. Adapted from the approved experiment's
// definition switching (d166c65, app/dev/designer/switching.ts), with the shared checker (checkMapping)
// as the only judge of what a property's source does against a pair of contracts:
//
//   A property stays where it is unless the change breaks it: the new output has no property of that
//   name, or the shared check finds a problem with it against the new contracts that it didn't have
//   against the old ones. What was already unfinished or wrong stays where it was left.
//   What a change breaks is set aside: kept exactly, never assessed or applied, and listed with why.
//   A property set aside comes back by itself when the new contracts fit it: its name is free in the
//   new output, and the shared check finds nothing wrong with it there.
//
// Only the draft's two lists change. A property nothing fits stays unmade: no value is made up.
import type { DefinitionRef, DefinitionVersion, Resolve } from '#shared/features/definitions'
import { type MappingDraft, mappingIssueCategory } from '#shared/features/mappingDrafts'
import { type MappingIssue, type MappingProperty, type OperationTable, checkMapping } from '#shared/features/mappings'
import { describeMappingIssue } from '#shared/features/mappingWords'

export interface SwitchContext {
  readonly operations: OperationTable
  readonly resolve: Resolve
  readonly label: (ref: DefinitionRef) => string
}

const versionOf = (ref: DefinitionRef | null, resolve: Resolve): DefinitionVersion | null => (ref ? resolve(ref) : null)
const sig = (i: MappingIssue) => `${i.problem}:${JSON.stringify(i.at)}`
/** What's wrong (not merely unfinished) with each property, by name, against a pair of contracts. */
function wrongWith(properties: readonly MappingProperty[], input: DefinitionVersion, output: DefinitionVersion, context: SwitchContext): Map<string, MappingIssue[]> {
  const byName = new Map<string, MappingIssue[]>()
  for (const issue of checkMapping(properties, input, output, { operations: context.operations, resolve: context.resolve })) {
    if (mappingIssueCategory(issue) === 'unfinished') continue
    const name = issue.at.output[0] ?? ''
    byName.set(name, [...(byName.get(name) ?? []), issue])
  }
  return byName
}

export interface Switched {
  readonly draft: MappingDraft
  /** Properties this change sets aside, by name. */
  readonly setAside: readonly string[]
  /** Properties set aside earlier that it brings back, by name. */
  readonly restored: readonly string[]
}

/**
 * The draft with new contracts (`next`), its properties sorted for them: the ones the change would
 * break set aside, and ones set aside earlier that now fit brought back. With a contract not chosen
 * or not found, only names can be matched against the output, and nothing comes back.
 */
export function switchContracts(draft: MappingDraft, next: { input: DefinitionRef | null; output: DefinitionRef | null }, context: SwitchContext): Switched {
  const oldIn = versionOf(draft.input, context.resolve)
  const oldOut = versionOf(draft.output, context.resolve)
  const newIn = versionOf(next.input, context.resolve)
  const newOut = versionOf(next.output, context.resolve)
  const before = oldIn && oldOut ? wrongWith(draft.properties, oldIn, oldOut, context) : null
  const after = newIn && newOut ? wrongWith(draft.properties, newIn, newOut, context) : null

  const keep: MappingProperty[] = []
  const aside: MappingProperty[] = []
  for (const p of draft.properties) {
    const named = !newOut || newOut.fields.some((f) => f.name === p.name)
    const had = new Set((before?.get(p.name) ?? []).map(sig))
    // Only what the change itself breaks moves (a problem it already had stays with it).
    const broken = !!after && (after.get(p.name) ?? []).some((i) => !had.has(sig(i)) || !before)
    if (named && !broken) keep.push(p)
    else aside.push(p)
  }

  const restored: MappingProperty[] = []
  const stillAside: MappingProperty[] = []
  for (const p of draft.aside) {
    const taken = keep.some((k) => k.name === p.name) || restored.some((r) => r.name === p.name)
    if (!taken && fits(p, newIn, newOut, context)) restored.push(p)
    else stillAside.push(p)
  }
  return {
    draft: { input: next.input, output: next.output, properties: [...keep, ...restored], aside: [...aside, ...stillAside] },
    setAside: aside.map((p) => p.name),
    restored: restored.map((p) => p.name),
  }
}

/** Whether a property fits these contracts on its own: its name is in the output, and nothing about it is wrong there. */
function fits(p: MappingProperty, input: DefinitionVersion | null, output: DefinitionVersion | null, context: SwitchContext): boolean {
  if (!input || !output || !p.name || !output.fields.some((f) => f.name === p.name)) return false
  return !(wrongWith([p], input, output, context).get(p.name) ?? []).length
}

/** Why a property set aside isn't part of the draft, in words, and whether it can be restored now. */
export function asideReason(p: MappingProperty, draft: MappingDraft, context: SwitchContext): { words: string; restorable: boolean } {
  const input = versionOf(draft.input, context.resolve)
  const output = versionOf(draft.output, context.resolve)
  if (!p.name) return { words: 'It has no name.', restorable: false }
  if (!output) return { words: 'Choose what it builds to see whether it fits.', restorable: false }
  if (!output.fields.some((f) => f.name === p.name)) return { words: `${context.label(draft.output!)} has no ${p.name}.`, restorable: false }
  if (draft.properties.some((a) => a.name === p.name)) return { words: `${p.name} is already made another way.`, restorable: false }
  if (!input) return { words: 'Choose what it reads to see whether it fits.', restorable: false }
  const wrong = wrongWith([p], input, output, context).get(p.name) ?? []
  if (wrong.length) return { words: `It doesn’t fit ${context.label(draft.input!)} → ${context.label(draft.output!)}: ${describeMappingIssue(wrong[0]!)}`, restorable: false }
  return { words: `It fits ${context.label(draft.output!)} again.`, restorable: true }
}

/** The draft with a property set aside brought back (it must fit: asideReason says). */
export function restore(draft: MappingDraft, index: number): MappingDraft {
  const p = draft.aside[index]
  if (!p) return draft
  return { ...draft, properties: [...draft.properties, p], aside: draft.aside.filter((_, i) => i !== index) }
}

/** The draft with a property set aside removed for good (Undo brings it back while the Studio is open). */
export function discardAside(draft: MappingDraft, index: number): MappingDraft {
  return { ...draft, aside: draft.aside.filter((_, i) => i !== index) }
}

/** The draft with an active property set aside (one its output doesn't have, for example). */
export function setAside(draft: MappingDraft, index: number): MappingDraft {
  const p = draft.properties[index]
  if (!p) return draft
  return { ...draft, properties: draft.properties.filter((_, i) => i !== index), aside: [...draft.aside, p] }
}
