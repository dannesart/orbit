import type { SuggestionsCall } from '~/attention/follow'
import { type Attention, type AttentionEntry, createAttention } from '~/attention/store'
import type { AttentionView } from '~~/server/utils/attention'

// One Attention per app (per request on the server, so nothing leaks between people), its answers in shared
// state: the workspace layout asks first (pages/w/[id].vue), and the bell and Home read the same answers.
const stores = new WeakMap<object, Attention>()

/** What's waiting for the signed-in person, per workspace (app/attention/store.ts), shared by the bell and Home. */
export function useAttention(): Attention {
  const nuxtApp = useNuxtApp()
  const known = stores.get(nuxtApp)
  if (known) return known
  const state = useState<Record<string, AttentionEntry>>('attention', () => ({}))
  const request = useRequestFetch() // on the server, as the person (their cookie)
  const made = createAttention({ state: state.value, fetch: (workspaceId) => request<AttentionView>(`/api/workspaces/${workspaceId}/attention`) })
  stores.set(nuxtApp, made)
  return made
}

/** Attention's calls to a Test suite already on screen (app/attention/follow.ts): the bell calls, the suite answers. */
export function useSuggestionsCall() {
  return useState<SuggestionsCall | null>('attention-suggestions-call', () => null)
}

// The element the panel was opened from (the bell, or Home's "See what's waiting"): focus returns there on close.
let opener: HTMLElement | null = null

/** The one Attention panel (in the header, under the bell), opened from the bell or from Home. */
export function useAttentionPanel() {
  const open = useState('attention-panel-open', () => false)
  return {
    open,
    /** The element it was opened from: a click there isn't a click outside it. */
    opener: () => opener,
    show(from?: HTMLElement | null) {
      opener = from ?? null
      open.value = true
    },
    close(returnFocus = true) {
      open.value = false
      if (returnFocus) opener?.focus()
    },
  }
}
