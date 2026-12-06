/**
 * Signing out on purpose, in order: first whatever unsaved work is open may ask (a new Definition, a
 * draft of its next version, changes to its metadata), and only once each agrees is the session
 * ended. A confirmation precedes what it authorizes: Keep editing leaves both the work and the
 * session as they were.
 *
 * Each piece of unsaved work registers its question (setSignOutCheck, from its onMounted, so never on
 * the server); a page may have more than one at once (a Definition's metadata and a draft of its
 * model), and they're asked in the order they were registered, stopping at the first that says not
 * yet. Each check is the same one its own navigation uses, so a save that's with the server holds
 * sign-out too. Session expiry isn't this: it's the server's 401, handled where it happens.
 */
const checks: (() => Promise<boolean>)[] = []

/** Registers a question; returns how to remove it (on unmount). */
export function setSignOutCheck(ask: () => Promise<boolean>): () => void {
  checks.push(ask)
  return () => {
    const i = checks.indexOf(ask)
    if (i >= 0) checks.splice(i, 1)
  }
}

export interface SignOutSteps {
  endSession: () => Promise<unknown>
  forget: () => void
  goToSignIn: () => Promise<unknown>
}

/** Signs out unless open work says not yet; true when it did. */
export async function signOutWith(steps: SignOutSteps): Promise<boolean> {
  for (const ask of [...checks]) if (!(await ask())) return false
  await steps.endSession()
  steps.forget()
  await steps.goToSignIn()
  return true
}
