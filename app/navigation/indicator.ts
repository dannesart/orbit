/**
 * Keeps the navigation indicator (app.vue: Nuxt's NuxtLoadingIndicator) on while the next page is still on its
 * way, when someone moves on before the page they had asked for finished loading. The plugin
 * plugins/navigation-indicator.client.ts wires it to Nuxt; it lives here, apart from Nuxt, so it can be tested
 * on its own (test/navigation-indicator.test.ts).
 *
 * Nuxt ends the indicator when a page renders again for the route it already shows (NuxtPage: "same page key,
 * nothing to load"). Leaving a page that is still loading makes that happen at once for the next page too,
 * although it is still loading, and marks the end as given, so its real end never comes: in testing, clicking
 * People while Settings was still loading showed no indicator for the 1.5 s People then took (Nuxt 4.6.4).
 *
 * So, while a page that started since the navigation began hasn't finished, an end is taken back (the indicator
 * starts again, as the navigation had started it) and that page's finish ends it instead. Every other start and
 * end is Nuxt's own; a new navigation or an error forgets all this.
 */

/** The Nuxt hooks this follows, by name (nuxtApp.hook). */
export type PageLoadingHook = 'page:loading:start' | 'page:loading:end' | 'page:start' | 'page:finish' | 'vue:error' | 'app:mounted'

/** What it needs of the indicator (useLoadingIndicator). */
export interface NavigationIndicator {
  start: () => void
  finish: () => void
}

/**
 * `hook` adds a listener to one of Nuxt's hooks; `indicator` gives the indicator once the app has mounted
 * (NuxtLoadingIndicator, in app.vue, makes it). The end listener is added only then, so it runs after the
 * indicator's own (hooks run in the order they were added): an end the indicator has just taken is taken back
 * before anything is painted.
 */
export function keepIndicatorWhilePagesLoad(
  hook: (name: PageLoadingHook, listener: () => void | Promise<void>) => unknown,
  indicator: () => NavigationIndicator | Promise<NavigationIndicator>,
): void {
  let pending = 0 // pages started since the navigation began, not finished yet
  let held = false // an early end was taken back: the pending page's finish ends the indicator
  let mounted: NavigationIndicator | undefined

  hook('page:loading:start', () => {
    pending = 0
    held = false
  })
  hook('page:start', () => {
    pending++
  })
  hook('page:finish', () => {
    pending = Math.max(0, pending - 1)
    if (held && pending === 0) {
      held = false
      mounted?.finish()
    }
  })
  hook('vue:error', () => {
    pending = 0
    held = false
  })
  hook('app:mounted', async () => {
    mounted = await indicator()
    hook('page:loading:end', () => {
      if (pending > 0) {
        held = true
        mounted?.start()
      }
    })
  })
}
