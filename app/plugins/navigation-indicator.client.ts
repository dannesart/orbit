/**
 * Keeps the navigation indicator (app.vue: Nuxt's NuxtLoadingIndicator) on while the next page is still on its
 * way, when someone moves on before the page they had asked for finished loading.
 *
 * Nuxt ends the indicator when a page renders again for the route it already shows (NuxtPage: "same page key,
 * nothing to load"). Leaving a page that is still loading makes that happen at once for the next page too,
 * although it is still loading, and marks the end as given, so its real end never comes: in testing, clicking
 * People while Settings was still loading showed no indicator for the 1.5 s People then took.
 *
 * So, while a page that started since the navigation began hasn't finished, an end is taken back (the indicator
 * starts again, as the navigation had started it) and that page's finish ends it instead. Every other start and
 * end is Nuxt's own; a new navigation or an error forgets all this.
 */
export default defineNuxtPlugin((nuxtApp) => {
  let pending = 0 // pages started since the navigation began, not finished yet
  let held = false // an early end was taken back: the pending page's finish ends the indicator
  let indicator: ReturnType<typeof useLoadingIndicator> | undefined

  nuxtApp.hook('page:loading:start', () => {
    pending = 0
    held = false
  })
  nuxtApp.hook('page:start', () => {
    pending++
  })
  nuxtApp.hook('page:finish', () => {
    pending = Math.max(0, pending - 1)
    if (held && pending === 0) {
      held = false
      indicator?.finish()
    }
  })
  nuxtApp.hook('vue:error', () => {
    pending = 0
    held = false
  })

  // Once the app has mounted, the indicator exists, and a listener added now runs after its own (hooks run in
  // the order they were added): the end it just took is taken back before anything is painted.
  nuxtApp.hook('app:mounted', async () => {
    indicator = await nuxtApp.runWithContext(() => useLoadingIndicator())
    nuxtApp.hook('page:loading:end', () => {
      if (pending > 0) {
        held = true
        indicator?.start()
      }
    })
  })
})
