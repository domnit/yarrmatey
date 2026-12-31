import type { RefObject } from 'preact'
import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks'
import { current } from '../core/current.ts'
import type { Item } from '../core/types.ts'
import { audible } from './audio.ts'
import { scrollTo } from './gestures.ts'
import { useKeyed, type Keys } from './keys.ts'
import { press } from './Listen.tsx'
import { copy, later, type Pass } from './parts.tsx'
import { offerable, speakable } from './spoken.ts'

/** How far above a post it's put at the top: the line over it shows, the post before it doesn't. */
export const ABOVE = 11

/** How much space there is under the last post, to scroll on through. */
export function spaceUnder(list: HTMLElement) {
  const room = list.querySelector<HTMLElement>('.room')
  return room ? list.scrollHeight - room.offsetTop : 0
}

/** Keeps track of the current post in a list. The pointer moves it, and so do
 *  focus and `go`; scrolling only once it's out of sight. */
export function useCurrent(box: RefObject<HTMLElement | null>) {
  const on = useKeyed()
  const [cur, set] = useState(0)
  const now = useRef(cur)
  now.current = cur
  const going = useRef(false) // on the way to one that may not show yet
  const wanted = useRef(false)
  const find = (id: number) => box.current?.querySelector<HTMLElement>(`article[data-item="${id}"]`)
  /** `fresh` takes the first that shows, whatever was current. */
  const look = (fresh = false) => {
    const el = box.current
    if (!on || !el || going.current) return
    const { top, bottom } = el.getBoundingClientRect()
    const spots = [...el.querySelectorAll<HTMLElement>('article')].map(a => {
      const b = a.getBoundingClientRect()
      return { id: Number(a.dataset.item), top: b.top, bottom: b.bottom, title: a.querySelector('h3')!.getBoundingClientRect().top }
    })
    set(current(fresh ? 0 : now.current, spots, top, bottom))
  }
  const go = (id: number) => {
    going.current = wanted.current = true
    set(id)
    const a = find(id)!, list = box.current!, from = list.scrollTop
    a.focus({ preventScroll: true })
    // Going to a post isn't scrolling on from it, so the space at the end stays out of sight.
    scrollTo(list, () => Math.min(a.offsetTop - ABOVE, Math.max(from, list.scrollHeight - list.clientHeight - spaceUnder(list))), () => { going.current = false })
  }
  // Focus goes with it, so Tab goes on from there.
  useLayoutEffect(() => {
    const has = document.activeElement, a = find(cur)
    if (a && (wanted.current || has === box.current || (box.current!.contains(has) && has!.closest('article') && !a.contains(has)))) a.focus({ preventScroll: true })
    wanted.current = false
  }, [cur])
  useEffect(() => {
    const el = box.current
    if (!on || !el) return
    look()
    const to = (e: Event) => {
      const a = (e.target as Element).closest<HTMLElement>('article')
      if (a) set(Number(a.dataset.item))
    }
    // Things scrolling along under a pointer that lies still aren't pointed at.
    const move = (e: PointerEvent) => { if (e.pointerType === 'mouse' && !e.buttons && (e.movementX || e.movementY)) to(e) }
    let pressed: Element | null = null
    const down = (e: PointerEvent) => { pressed = (e.target as Element).closest('button'); to(e) }
    // The tap that brings up a post's buttons doesn't press the one it finds under it.
    const tap = (e: MouseEvent) => {
      const b = (e.target as Element).closest('.acts button')
      if (e.detail && b && b !== pressed) { e.preventDefault(); e.stopPropagation() }
    }
    el.addEventListener('pointermove', move)
    el.addEventListener('pointerdown', down)
    el.addEventListener('click', tap, true)
    el.addEventListener('focusin', to)
    return () => {
      el.removeEventListener('pointermove', move)
      el.removeEventListener('pointerdown', down)
      el.removeEventListener('click', tap, true)
      el.removeEventListener('focusin', to)
    }
  }, [on])
  return { cur, on, set, look, go, find }
}

/** What keys do with any post that's current. */
export const postKeys = (a: HTMLElement | null | undefined, item: Item | undefined, pass?: Pass): Keys => ({
  o: !!a && (() => a.querySelector<HTMLElement>('h3 .plain')!.click()),
  p: !!item && (audible(item) || (a?.matches('.open:not(.waiting)') && speakable(item))) && (() => {
    const b = a?.querySelector<HTMLElement>('.hear')
    if (b) b.click() // so that what it asks is beside it
    else press(item)
  }),
  l: !!item && offerable(item) && (() => later(item, 'feed', pass)),
  c: !!item?.link && (() => void copy(item.link!)),
})
