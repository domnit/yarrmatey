import type { RefObject } from 'preact'
import { useEffect, useLayoutEffect } from 'preact/hooks'
import { remembered } from '../core/places.ts'
import { atEnd } from './gestures.ts'

// Which piece of the text is at the top, and how much of it has gone by. That
// holds in any width and at any text size.
const places = remembered<[number, number]>('places')

/** Opens a post where it was left, and remembers where that is. One read to
 *  its end starts again. */
export function usePlace(box: RefObject<HTMLElement | null>, id: number) {
  useLayoutEffect(() => {
    const el = box.current!, was = places.get(id), piece = was && el.querySelector('.html')?.children[was[0]]
    if (!piece) return
    const b = piece.getBoundingClientRect()
    el.scrollTop += b.top + b.height * was[1] - el.getBoundingClientRect().top
  }, [])
  useEffect(() => {
    const el = box.current!
    let timer: ReturnType<typeof setTimeout> | undefined
    const keep = () => {
      if (!timer) return // it hasn't moved
      clearTimeout(timer)
      timer = undefined
      const edge = el.getBoundingClientRect().top, all = [...(el.querySelector('.html')?.children ?? [])]
      const at = all.findIndex(p => p.getBoundingClientRect().bottom > edge)
      if (el.scrollTop < 8 || at < 0 || atEnd(el)) return places.delete(id)
      const b = all[at].getBoundingClientRect()
      places.set(id, [at, (edge - b.top) / (b.height || 1)])
    }
    const moved = () => { timer ??= setTimeout(keep, 250) }
    el.addEventListener('scroll', moved, { passive: true })
    addEventListener('pagehide', keep)
    return () => {
      el.removeEventListener('scroll', moved)
      removeEventListener('pagehide', keep)
      clearTimeout(timer)
    }
  }, [])
}
