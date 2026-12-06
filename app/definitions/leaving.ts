// Leaving a new Definition before it's saved, apart from its page so it can be tested without a
// browser. Adapted from the approved experiment's leave protection (d166c65: DefinitionEditor's
// route guard, LeaveDialog, and the beforeunload check), for this one page; not a general framework.
//
//   leave  Nothing would be lost: an untouched form, one changed back to how it started, or one
//          that's saved (its navigation back to the Library never asks).
//   ask    There's unsaved work: Orbit asks first (DiscardDialog). Keep editing is the safe choice;
//          Discard is explicit. A reload or closing the tab asks with the browser's own question.
//   hold   A Save is with the server. Leaving now would let someone believe it was discarded when
//          it may well be saved, so the page stays, says it's still saving, and never offers
//          Discard. Once the server answers: saved goes to the Library; refused keeps the draft as
//          it was, and leaving asks again. Only the browser's reload or close can't be held (its
//          own wording, "changes may not be saved"); it asks too.
//
// Signing out is leaving too, and asks the same way before the session ends (utils/signOut.ts):
// once someone has agreed to leave, the navigation that follows doesn't ask again.
import { ref } from 'vue'
import { type Draft, type DraftField, blankDraft } from './draft'

/** What someone has written, ignoring what isn't work: row keys and spaces around names. */
function written(name: string, draft: Draft): string {
  const row = (f: DraftField): unknown => ({
    name: f.name.trim(),
    type: f.type,
    optional: f.optional,
    fields: f.fields?.map(row) ?? null,
    definition: f.definition ?? null,
  })
  return JSON.stringify({ name: name.trim(), fields: draft.fields.map(row) })
}
const UNTOUCHED = written('', blankDraft())

/** Whether there's anything to lose: false for an untouched form, or one changed back to it. */
export function hasUnsavedWork(name: string, draft: Draft): boolean {
  return written(name, draft) !== UNTOUCHED
}

export type LeaveDecision = 'leave' | 'ask' | 'hold'

export interface LeaveState {
  /** There's something to lose (hasUnsavedWork). */
  dirty: boolean
  /** A Save is with the server. */
  saving: boolean
  /** The server saved it: nothing here is unsaved any more. */
  saved: boolean
}

export function leaveDecision({ dirty, saving, saved }: LeaveState): LeaveDecision {
  if (saved) return 'leave'
  if (saving) return 'hold'
  return dirty ? 'ask' : 'leave'
}

/**
 * The page's guard: `beforeLeave` for the router (true lets the navigation go), `beforeUnload` for
 * the browser, and the question's state for DiscardDialog (`asking`, answered by `answer`).
 */
export function createLeaveGuard(state: () => LeaveState) {
  const asking = ref(false)
  /** Someone tried to leave while saving: the page says why it stayed. */
  const held = ref(false)
  let pending: ((leave: boolean) => void) | null = null
  /** Discard was chosen: the page is going (by navigation or signing out), so neither the router
   *  nor the browser asks about it again, even in the moment before it's gone. */
  let discarded = false

  function answer(leave: boolean) {
    const resolve = pending
    pending = null
    asking.value = false
    resolve?.(leave)
  }

  async function beforeLeave(): Promise<boolean> {
    if (discarded) return true // already agreed (Discard before signing out): never asked twice
    const decision = leaveDecision(state())
    if (decision === 'leave') return true
    if (decision === 'hold') {
      held.value = true
      return false
    }
    answer(false) // a second attempt while asking (Back twice): the first one stays
    asking.value = true
    const go = await new Promise<boolean>((resolve) => (pending = resolve))
    if (go) discarded = true
    return go
  }

  /** For `beforeunload`: asks the browser to confirm whenever leaving wouldn't simply be fine. */
  function beforeUnload(event: { preventDefault: () => void; returnValue: unknown }): boolean {
    if (discarded || leaveDecision(state()) === 'leave') return false
    event.preventDefault()
    event.returnValue = '' // older browsers ask only when this is set
    return true
  }

  /** For work that outlives a discard (a form that stays open): new unsaved work is protected again. */
  function rearm() { discarded = false }

  return { asking, held, answer, beforeLeave, beforeUnload, rearm }
}
