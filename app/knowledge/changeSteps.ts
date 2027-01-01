// Previous and Next, through the changes shown in a Knowledge document (every [data-change] in `root`, in order):
// each is brought into view and announced. They go from where the person is reading once they've scrolled away.
// Focus stays on the buttons, so they can be pressed again.
//
// The position is only ever a change in view: it's forgotten once that one is scrolled away. Where a change was just
// rejected there's none to be at, so Previous and Next go on from that place (`stand`).
import { type Ref, onBeforeUnmount, ref } from 'vue'
import { changeToShow } from './library'

export function useChangeSteps(root: Readonly<Ref<HTMLElement | null>>) {
  /** The change last shown, while it's still in view. */
  const at = ref<number | null>(null)
  /** Standing between changes, where one was rejected: how many come before it. */
  const between = ref<number | null>(null)
  const announced = ref('')
  let watching: IntersectionObserver | null = null

  function forget() {
    watching?.disconnect()
    watching = null
    at.value = null
    between.value = null
  }
  const changes = () => [...(root.value?.querySelectorAll<HTMLElement>('[data-change]') ?? [])]
  /** Once they scroll away from it (or it's hidden under the page's bars), they aren't there any more. */
  function watchOver(el: HTMLElement) {
    let seen = false
    watching = new IntersectionObserver(([entry]) => {
      if (entry!.isIntersecting) seen = true
      else if (seen) forget()
    }, { rootMargin: '-48px 0px -96px 0px' })
    watching.observe(el)
  }
  /** They're at this element without having stepped there: a change, or a place where one was rejected. */
  function stand(el: HTMLElement) {
    forget()
    const all = changes()
    const i = all.indexOf(el)
    if (i >= 0) at.value = i
    else between.value = all.filter((c) => el.compareDocumentPosition(c) & Node.DOCUMENT_POSITION_PRECEDING).length
    watchOver(el)
  }
  function show(direction: 'next' | 'previous') {
    const all = changes()
    const beside = between.value === null ? null : between.value - (direction === 'next' ? 0 : 1)
    const to = beside !== null && all[beside] ? beside : changeToShow(all.map((el) => el.getBoundingClientRect()), direction, at.value, 80) // the header's height, about
    if (to === null) return
    forget()
    at.value = to
    const el = all[to]!
    const { top, height } = el.getBoundingClientRect()
    const near = Math.abs(top) < window.innerHeight * 1.5 && !window.matchMedia('(prefers-reduced-motion: reduce)').matches
    el.scrollIntoView({ block: height > window.innerHeight / 2 ? 'start' : 'center', behavior: near ? 'smooth' : 'auto' })
    announced.value = `Change ${to + 1} of ${all.length}. ${(el.textContent ?? '').replace(/\s+/g, ' ').trim().slice(0, 160)}`
    watchOver(el)
  }
  onBeforeUnmount(forget)
  return { at, between, announced, show, stand, forget }
}
