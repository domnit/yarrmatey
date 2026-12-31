import type { RefObject } from 'preact'
import { useEffect, useLayoutEffect } from 'preact/hooks'
import { remembered } from '../core/places.ts'
import { atEnd } from './gestures.ts'

// Which piece of the text is at the top, and how much of it has gone by. That
// holds in any width and at any text size.
const places = remembered<[number, number]>('places')

/** Remembers where a post is, in `el`. At its beginning or its end there's
 *  nothing to go back to. */
function note(el: HTMLElement, post: ParentNode, id: number, over: boolean) {
  const edge = el.getBoundingClientRect().top, all = [...(post.querySelector('.html')?.children ?? [])]
  const at = all.findIndex(p => p.getBoundingClientRect().bottom > edge)
  if (over || at < 0) return places.delete(id)
  const b = all[at].getBoundingClientRect()
  places.set(id, [at, (edge - b.top) / (b.height || 1)])
}

/** Remembers where an open post is as it's saved, to go on from there. */
export function notePlace(el: HTMLElement, id: number) {
  const post = el.querySelector<HTMLElement>(`article.open[data-item="${id}"]`), text = post?.querySelector('.html')
  if (!text) return
  const { top, bottom } = el.getBoundingClientRect()
  note(el, post!, id, post!.getBoundingClientRect().top >= top || text.getBoundingClientRect().bottom <= bottom)
}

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
      note(el, el, id, el.scrollTop < 8 || atEnd(el))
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
