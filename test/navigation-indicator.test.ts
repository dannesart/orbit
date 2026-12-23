// The navigation indicator's one addition to Nuxt's own behaviour (app/navigation/indicator.ts), driven through
// the hook orders Nuxt 4.6.4 produced in the browser, traced under simulated latency: an interrupted navigation
// (moving on while a page is still loading) and rapid consecutive route changes, plus the cases it must leave as
// Nuxt has them.
import { createHooks } from 'hookable'
import { describe, expect, it } from 'vitest'
import { keepIndicatorWhilePagesLoad, type PageLoadingHook } from '../app/navigation/indicator'

/**
 * Orbit in miniature, wired as in the app: Nuxt's hooks (hookable, the library behind nuxtApp.hook: listeners
 * run one after another, in the order they were added); the plugin, added at start-up; the indicator, listening
 * from when app.vue mounts (NuxtLoadingIndicator starts on page:loading:start and ends on page:loading:end and on
 * vue:error); then app:mounted. `addition: false` leaves the plugin out: Nuxt alone.
 */
async function orbit({ addition = true, mount = true } = {}) {
  const hooks = createHooks<Record<PageLoadingHook, () => void | Promise<void>>>()
  const calls: string[] = []
  let on = false
  const indicator = {
    start: () => { calls.push('start'); on = true },
    finish: () => { calls.push('finish'); on = false },
  }
  if (addition) keepIndicatorWhilePagesLoad((name, listener) => hooks.hook(name, listener), () => indicator)
  hooks.hook('page:loading:start', () => indicator.start())
  hooks.hook('page:loading:end', () => indicator.finish())
  hooks.hook('vue:error', () => indicator.finish())
  if (mount) await hooks.callHook('app:mounted')
  return {
    /** Nuxt calls these hooks, one after another. */
    async happen(...steps: PageLoadingHook[]) {
      for (const step of steps) await hooks.callHook(step)
    },
    showing: () => on,
    calls,
  }
}

// What Nuxt reports, in the orders it reported them.
/** A navigation begins (the router, as its middleware runs). */
const navigate: PageLoadingHook[] = ['page:loading:start']
/** The next page renders and starts loading (NuxtPage's Suspense is pending). */
const pageStarts: PageLoadingHook[] = ['page:start']
/** A page that was loading has loaded (Suspense resolved): its finish, then Nuxt's end. */
const pageLoads: PageLoadingHook[] = ['page:finish', 'page:loading:end']
/** A page that loads at once: Nuxt has reported its end both before and after its finish. */
const loadsAtOnce: PageLoadingHook[][] = [['page:start', 'page:finish', 'page:loading:end'], ['page:start', 'page:loading:end', 'page:finish']]
/** NuxtPage's early end: the next page renders again under the same key while it's still loading. */
const earlyEnd: PageLoadingHook[] = ['page:loading:end']

describe('the navigation indicator: interrupted navigation', () => {
  it('stays on while the next page loads, when someone moves on from a page that was still loading', async () => {
    const app = await orbit()
    await app.happen(...navigate, ...pageStarts) // Settings, still loading
    await app.happen(...navigate, ...pageStarts, ...earlyEnd) // People, while Settings never finishes
    expect(app.showing()).toBe(true)
    await app.happen('page:finish') // People has loaded; Nuxt gives no second end (it took its end as given)
    expect(app.showing()).toBe(false)
  })

  it('(control) with Nuxt alone, the same moment turns it off while the next page is still loading', async () => {
    const app = await orbit({ addition: false })
    await app.happen(...navigate, ...pageStarts, ...navigate, ...pageStarts, ...earlyEnd)
    expect(app.showing()).toBe(false)
  })

  it('stays on through a second interruption, until the last page asked for has loaded', async () => {
    const app = await orbit()
    await app.happen(...navigate, ...pageStarts) // Settings, still loading
    await app.happen(...navigate, ...pageStarts, ...earlyEnd) // People, still loading
    await app.happen(...navigate, ...pageStarts, ...earlyEnd) // Knowledge, before People has loaded
    expect(app.showing()).toBe(true)
    await app.happen('page:finish') // Knowledge
    expect(app.showing()).toBe(false)
  })

  it('ends when a page fails while it is kept on, and the next navigation is Nuxt’s own again', async () => {
    const app = await orbit()
    await app.happen(...navigate, ...pageStarts, ...navigate, ...pageStarts, ...earlyEnd)
    expect(app.showing()).toBe(true)
    await app.happen('vue:error')
    expect(app.showing()).toBe(false)
    await app.happen('page:finish') // the failed page, late: changes nothing
    expect(app.showing()).toBe(false)
    const before = app.calls.length
    await app.happen(...navigate, ...pageStarts, ...pageLoads)
    expect(app.calls.slice(before)).toEqual(['start', 'finish'])
  })
})

describe('the navigation indicator: rapid consecutive route changes', () => {
  it('Definitions, Knowledge, Settings, People, clicked 120 ms apart: on until People has loaded, then off', async () => {
    // The order traced in the browser, with every request taking 1.5 s.
    const app = await orbit()
    await app.happen(...navigate, 'page:start', 'page:finish', 'page:loading:end') // Definitions: at once
    expect(app.showing()).toBe(false)
    await app.happen(...navigate, 'page:start', 'page:loading:end', 'page:finish') // Knowledge: at once, end first
    expect(app.showing()).toBe(false)
    await app.happen(...navigate, ...pageStarts) // Settings: loading
    expect(app.showing()).toBe(true)
    await app.happen(...navigate, ...pageStarts, ...earlyEnd) // People, while Settings is loading
    expect(app.showing()).toBe(true)
    await app.happen('page:finish')
    expect(app.showing()).toBe(false)
    expect(app.calls.at(-1)).toBe('finish')
  })

  it('pages that each load at once, in either order Nuxt reports, never leave it on', async () => {
    const app = await orbit()
    for (let i = 0; i < 6; i++) {
      await app.happen(...navigate, ...loadsAtOnce[i % 2]!)
      expect(app.showing()).toBe(false)
    }
  })

  it('a slow page among quick ones: on only while it loads', async () => {
    const app = await orbit()
    await app.happen(...navigate, ...loadsAtOnce[0]!)
    await app.happen(...navigate, ...pageStarts)
    expect(app.showing()).toBe(true)
    await app.happen(...pageLoads)
    expect(app.showing()).toBe(false)
    await app.happen(...navigate, ...loadsAtOnce[1]!)
    expect(app.showing()).toBe(false)
  })
})

describe('the navigation indicator: what stays Nuxt’s', () => {
  it('a slow page uninterrupted: on until it has loaded, with exactly the calls Nuxt alone makes', async () => {
    const withIt = await orbit()
    const alone = await orbit({ addition: false })
    for (const app of [withIt, alone]) {
      await app.happen(...navigate, ...pageStarts)
      expect(app.showing()).toBe(true)
      await app.happen(...pageLoads)
      expect(app.showing()).toBe(false)
    }
    expect(withIt.calls).toEqual(alone.calls)
  })

  it('a navigation that fails before any page starts (the router’s failure) ends as Nuxt ends it', async () => {
    const app = await orbit()
    await app.happen(...navigate, 'page:loading:end')
    expect(app.calls).toEqual(['start', 'finish'])
  })

  it('a layout and its page (another workspace): on until both have loaded', async () => {
    const app = await orbit()
    await app.happen(...navigate, 'page:start', 'page:start') // the workspace layout, then its page
    await app.happen('page:finish', 'page:loading:end') // the page, first
    expect(app.showing()).toBe(true)
    await app.happen('page:finish') // the layout
    expect(app.showing()).toBe(false)
  })

  it('takes nothing back before the app has mounted (no indicator yet)', async () => {
    const app = await orbit({ mount: false })
    await expect(app.happen(...navigate, ...pageStarts, ...earlyEnd, 'page:finish')).resolves.toBeUndefined()
    expect(app.calls).toEqual(['start', 'finish'])
  })
})
