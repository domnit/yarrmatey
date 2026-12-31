import type { RefObject } from 'preact'
import { useEffect, useLayoutEffect } from 'preact/hooks'
import { remembered } from '../core/places.ts'
import type { Item, Place, Saved } from '../core/types.ts'
import { atEnd } from './gestures.ts'
import { act } from './store.ts'

// Where posts were left that the copy hasn't been told of yet. It's written down
// at once, since an app can go at any time.
const places = remembered<Place>('places')

const LISTS = 'ul, ol, dl, blockquote, table, thead, tbody' // what's made of pieces itself

/** Where a post's text is, in `el`. */
function placeOf(el: HTMLElement, post: ParentNode): Place {
  const edge = el.getBoundingClientRect().top, path: Place = []
  let within = post.querySelector('.html')
  for (;;) {
    const at: number = [...(within?.children ?? [])].findIndex(p => p.getBoundingClientRect().bottom > edge)
    if (at < 0) break
    path.push(at)
    within = within!.children[at]
    if (!within.matches(LISTS) || path.length === 8) break // the server takes no more than ten numbers
  }
  if (!path.length) return []
  const b = within!.getBoundingClientRect()
  return [...path, (edge - b.top) / (b.height || 1)]
}

/** Tells the copy, and so the other devices. */
function send(id: number) {
  const place = places.get(id)
  if (place) void act({ type: 'place', item: id, place }).then(() => { if (places.get(id) === place) places.delete(id) }, () => {})
}

/** Sends what was only on this device, such as from before places were shared. */
export function sendPlaces(all: Saved[]) {
  for (const i of all) if (!i.placeAt) send(i.id)
}

/** Remembers where an open post is as it's saved, to go on from there. At its
 *  beginning or its end there's nothing to go back to. */
export function notePlace(el: HTMLElement, id: number) {
  const post = el.querySelector<HTMLElement>(`article.open[data-item="${id}"]`), text = post?.querySelector('.html')
  if (!text) return
  const { top, bottom } = el.getBoundingClientRect()
  places.set(id, post!.getBoundingClientRect().top >= top || text.getBoundingClientRect().bottom <= bottom ? [] : placeOf(el, post!))
  send(id)
}

/** Opens a post where it was left, on whatever device, and remembers where that
 *  is. One read to its end starts again. What's read elsewhere meanwhile doesn't
 *  move it. */
export function usePlace(box: RefObject<HTMLElement | null>, item: Item & Pick<Saved, 'place'>) {
  const { id } = item
  useLayoutEffect(() => {
    const el = box.current!, was = places.get(id) ?? item.place ?? []
    let piece = el.querySelector('.html') ?? undefined
    for (const at of was.slice(0, -1)) piece = piece?.children[at]
    if (!was.length || !piece) return
    const b = piece.getBoundingClientRect()
    el.scrollTop += b.top + b.height * was.at(-1)! - el.getBoundingClientRect().top
  }, [])
  useEffect(() => {
    const el = box.current!
    let timer: ReturnType<typeof setTimeout> | undefined, unsent = false
    const keep = () => {
      if (!timer) return // it hasn't moved
      clearTimeout(timer)
      timer = undefined
      unsent = true
      places.set(id, el.scrollTop < 8 || atEnd(el) ? [] : placeOf(el, el))
    }
    const tell = () => { if (unsent) send(id); unsent = false }
    const moved = () => { timer ??= setTimeout(keep, 250) }
    const hide = () => { if (document.visibilityState === 'hidden') { keep(); tell() } }
    el.addEventListener('scroll', moved, { passive: true })
    addEventListener('visibilitychange', hide, true) // before what's queued is sent, in main.tsx
    return () => {
      el.removeEventListener('scroll', moved)
      removeEventListener('visibilitychange', hide, true)
      clearTimeout(timer)
      tell()
    }
  }, [])
}
