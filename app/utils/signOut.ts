/**
 * Signing out on purpose, in order: first whatever page is open may ask (a page with unsaved work,
 * such as a new Definition), and only once it agrees is the session ended. A confirmation precedes
 * what it authorizes: Keep editing leaves both the work and the session as they were.
 *
 * One page at a time registers its question (setSignOutCheck, from its onMounted, so never on the
 * server); the check is the same one its own navigation uses, so a save that's with the server
 * holds sign-out too. Session expiry isn't this: it's the server's 401, handled where it happens.
 */
let check: (() => Promise<boolean>) | null = null

/** Registers the open page's question; returns how to remove it (on unmount). */
export function setSignOutCheck(ask: () => Promise<boolean>): () => void {
  check = ask
  return () => {
    if (check === ask) check = null
  }
}

export interface SignOutSteps {
  endSession: () => Promise<unknown>
  forget: () => void
  goToSignIn: () => Promise<unknown>
}

/** Signs out unless the open page says not yet; true when it did. */
export async function signOutWith(steps: SignOutSteps): Promise<boolean> {
  if (check && !(await check())) return false
  await steps.endSession()
  steps.forget()
  await steps.goToSignIn()
  return true
}
