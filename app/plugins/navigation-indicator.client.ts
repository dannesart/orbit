import { keepIndicatorWhilePagesLoad } from '../navigation/indicator'

/**
 * The navigation indicator's one addition to Nuxt's own behaviour: it stays on while the next page is still on
 * its way after someone moved on from a page that hadn't finished loading (navigation/indicator.ts says why).
 */
export default defineNuxtPlugin((nuxtApp) => {
  keepIndicatorWhilePagesLoad(
    (name, listener) => nuxtApp.hook(name, listener),
    () => nuxtApp.runWithContext(() => useLoadingIndicator()),
  )
})
