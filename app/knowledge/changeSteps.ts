// Previous and Next, through the changes shown in a Knowledge document (every [data-change] in `root`, in order):
// each is brought into view and announced. They go from where the person is reading once they've scrolled away.
// Focus stays on the buttons, so they can be pressed again.
import { type Ref, onBeforeUnmount, ref } from 'vue'
import { changeToShow } from './library'

export function useChangeSteps(root: Readonly<Ref<HTMLElement | null>>) {
  /** The change last shown, while it's still in view. */
  const at = ref<number | null>(null)
  const announced = ref('')
  let watching: IntersectionObserver | null = null

  function forget() {
    watching?.disconnect()
    watching = null
    at.value = null
  }
  function show(direction: 'next' | 'previous') {
    const all = [...(root.value?.querySelectorAll<HTMLElement>('[data-change]') ?? [])]
    const to = changeToShow(all.map((el) => el.getBoundingClientRect()), direction, at.value, 80) // the header's height, about
    if (to === null) return
    forget()
    at.value = to
    const el = all[to]!
    const { top, height } = el.getBoundingClientRect()
    const near = Math.abs(top) < window.innerHeight * 1.5 && !window.matchMedia('(prefers-reduced-motion: reduce)').matches
    el.scrollIntoView({ block: height > window.innerHeight / 2 ? 'start' : 'center', behavior: near ? 'smooth' : 'auto' })
    announced.value = `Change ${to + 1} of ${all.length}. ${(el.textContent ?? '').replace(/\s+/g, ' ').trim().slice(0, 160)}`
    // Once they scroll away from it, they aren't at it any more.
    let seen = false
    watching = new IntersectionObserver(([entry]) => {
      if (entry!.isIntersecting) seen = true
      else if (seen) forget()
    })
    watching.observe(el)
  }
  onBeforeUnmount(forget)
  return { at, announced, show, forget }
}
