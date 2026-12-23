// Following an Attention row (docs/domain/attention.md). A row leads to a Workflow's Test suite with its
// suggestions opened and read afresh. When that suite is already the page on screen, its link can't take the
// person anywhere (the address is the page's own, with ?suggestions=open or without), so the suite is called
// instead: it opens its suggestions and reads them again. Nuxt-free, so it can be tested on its own; the bell
// calls and the suite answers through shared state (useSuggestionsCall, app/composables/useAttention.ts).
import { type Ref, type WatchStopHandle, watch } from 'vue'

/** A call to a Workflow's Test suite to open its suggestions and read them again. `n` makes every call a new one. */
export interface SuggestionsCall {
  workflowId: string
  n: number
}

const pathOf = (to: string) => to.replace(/[?#].*$/, '').replace(/\/+$/, '') || '/'

/** Whether `to` is the page at `herePath`, whatever its query or hash: a link there doesn't move the person. */
export const isThisPage = (herePath: string, to: string): boolean => pathOf(herePath) === pathOf(to)

/** Calls the Test suite of `workflowId`: only that suite answers, and only while it's on screen. */
export function callSuggestions(call: Ref<SuggestionsCall | null>, workflowId: string): void {
  call.value = { workflowId, n: (call.value?.n ?? 0) + 1 }
}

/** On the Test suite of `workflowId()`: answers every call for it, each time it's made, and none for another. */
export function answerSuggestionCalls(call: Ref<SuggestionsCall | null>, workflowId: () => string, answer: () => void): WatchStopHandle {
  return watch(call, (made) => {
    if (made?.workflowId === workflowId()) answer()
  })
}
