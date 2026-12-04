export interface SignedInAccount {
  email: string
  /** What the person wants to be called; null until they tell us. */
  name: string | null
}

/** The signed-in account, or null when signed out. Loaded once by the auth middleware. */
export const useAccount = () => useState<SignedInAccount | null | undefined>('account', () => undefined)

/** Signing out on purpose: the open page may ask first (utils/signOut.ts), then as always. */
export async function signOut() {
  await signOutWith({
    endSession: () => $fetch('/api/auth/sign-out', { method: 'POST' }),
    forget: () => {
      useAccount().value = null
      clearNuxtData()
    },
    goToSignIn: async () => { await navigateTo('/sign-in') },
  })
}
