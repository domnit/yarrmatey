import type { RefObject } from 'preact'
import { useEffect, useRef, useState } from 'preact/hooks'
import { current } from '../core/current.ts'

/** Keeps track of the current post in a list. The pointer moves it, and so
 *  does focus; scrolling only once it's out of sight. */
export function useCurrent(box: RefObject<HTMLElement | null>, on: boolean) {
  const [cur, set] = useState(0)
  const now = useRef(cur)
  now.current = cur
  const look = () => {
    const el = box.current
    if (!on || !el) return
    const { top, bottom } = el.getBoundingClientRect()
    const spots = [...el.querySelectorAll<HTMLElement>('article')].map(a => {
      const b = a.getBoundingClientRect()
      return { id: Number(a.dataset.item), top: b.top, bottom: b.bottom, title: a.querySelector('h3')!.getBoundingClientRect().top }
    })
    set(current(now.current, spots, top, bottom))
  }
  useEffect(() => {
    const el = box.current
    if (!on || !el) return
    look()
    const to = (e: Event) => {
      const a = (e.target as Element).closest<HTMLElement>('article')
      if (a) set(Number(a.dataset.item))
    }
    // Things scrolling along under a pointer that lies still aren't pointed at.
    const move = (e: PointerEvent) => { if (e.pointerType === 'mouse' && (e.movementX || e.movementY)) to(e) }
    el.addEventListener('pointermove', move)
    el.addEventListener('pointerdown', to)
    el.addEventListener('focusin', to)
    return () => {
      el.removeEventListener('pointermove', move)
      el.removeEventListener('pointerdown', to)
      el.removeEventListener('focusin', to)
    }
  }, [on])
  return { cur, set, look }
}
