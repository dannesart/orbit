// What a Console showed is forgotten whenever the signed-in account changes: signing out, the session
// ending (401), or someone else signing in in this tab. See app/executions/shown.ts.
import { isShownKey } from '~/executions/shown'

export default defineNuxtPlugin(() => {
  const account = useAccount()
  watch(() => account.value?.email ?? null, (now, before) => {
    if (now !== before) clearNuxtState(isShownKey)
  })
})
