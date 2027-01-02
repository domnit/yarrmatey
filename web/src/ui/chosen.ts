// The sources that are selected, to do one thing with all of them.
import type { RefObject } from 'preact'
import type { Feed } from '../core/types.ts'
import { useHeld } from './gestures.ts'
import { back, push } from './nav.ts'
import { changed, state } from './store.ts'

let ids: ReadonlySet<number> = new Set()

export const choosing = () => ids.size > 0
export const isChosen = (id: number) => ids.has(id)
export const chosen = () => [...ids].map(id => state.feeds.get(id)).filter((f): f is Feed => !!f && !f.deletedAt && !f.erased)

/** Selects just these. Back lets go of them all, and so does selecting none. */
function choose(now: ReadonlySet<number>) {
  if (!now.size) { if (ids.size) back(); return }
  if (!ids.size) push(() => null, { choice: true, onClose: () => { ids = new Set(); changed() } })
  ids = now
  state.touched = true // so the list isn't sorted meanwhile
  changed()
}

const but = (from: ReadonlySet<number>, some: number[], on: boolean) => {
  const now = new Set(from)
  for (const id of some) on ? now.add(id) : now.delete(id)
  return now
}

export const toggle = (id: number) => choose(but(ids, [id], !ids.has(id)))

const EDGE = 56 // px from either end of the list, where it scrolls along

/** Holding a source selects it, or lets go of it. Sliding on does the same to
 *  those it passes, until it comes back. */
export function useChoose(list: RefObject<HTMLElement | null>) {
  useHeld(list, (start, _, y0) => {
    const first = start.closest<HTMLElement>('li[data-feed]'), box = list.current!
    if (!first || start.closest('.dots')) return null // those open a menu
    const idOf = (li: HTMLElement) => Number(li.dataset.feed)
    const was = ids, on = !was.has(idOf(first))
    let at: HTMLElement | undefined, y = y0, frame = 0
    const reach = () => {
      const all = [...box.querySelectorAll<HTMLElement>('li[data-feed]')], from = all.indexOf(first)
      if (from < 0) return
      const down = y >= first.getBoundingClientRect().top
      // The furthest one the finger has got to, either way.
      const to = down ? all.findLastIndex(li => li.getBoundingClientRect().top <= y) : all.findIndex(li => li.getBoundingClientRect().bottom > y)
      const now = all[down ? Math.max(from, to) : Math.min(from, to)]
      if (now === at) return
      at = now
      const end = all.indexOf(now)
      choose(but(was, all.slice(Math.min(from, end), Math.max(from, end) + 1).map(idOf), on))
    }
    const scroll = () => {
      const b = box.getBoundingClientRect(), over = Math.min(0, y - b.top - EDGE) + Math.max(0, y - b.bottom + EDGE)
      frame = 0
      if (!over) return
      const top = box.scrollTop
      box.scrollTop += Math.sign(over) * Math.ceil(Math.min(EDGE, Math.abs(over)) / 6)
      reach()
      if (box.scrollTop !== top) frame = requestAnimationFrame(scroll)
    }
    reach()
    return {
      move(_, to) { y = to; reach(); frame ||= requestAnimationFrame(scroll) },
      end() { cancelAnimationFrame(frame) },
    }
  })
}
