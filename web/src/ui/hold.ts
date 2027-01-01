import type { RefObject } from 'preact'
import { buzz, useHeld } from './gestures.ts'
import { back } from './nav.ts'
import { openMenu, type MenuItem } from './parts.tsx'
import { wide } from './wide.ts'

const SLID = 24 // px a finger goes before it means to choose

/** Holding a finger still opens a menu. Sliding to a choice and letting go makes
 *  it; letting go without sliding leaves the menu there to tap. */
export function useHold(ref: RefObject<HTMLElement | null>, find: (start: HTMLElement) => { title: string; items: MenuItem[] } | null) {
  useHeld(ref, (start, x0, y0) => {
    const c = find(start)
    if (!c) return null
    openMenu(c.title, c.items, undefined, start.closest('.dots') ?? { x: x0, y: y0 })
    let on = -1, slid = false
    return {
      move(x, y) {
        const all = [...document.querySelectorAll('.layer:not(.leaving) .menu button')]
        // It may have opened right under the finger, so where that began is no choice.
        const n = Math.hypot(x - x0, y - y0) < SLID ? -1 : all.indexOf(document.elementFromPoint(x, y)?.closest('button') as Element)
        if (n === on) return
        on = n
        if (n >= 0) { slid = true; buzz() }
        all.forEach((b, i) => b.toggleAttribute('data-on', i === n))
      },
      up() {
        if (slid) back(c.items[on]?.run) // Cancel, or back where it began, only closes it
      },
    }
  })
}

/** A long press also reports a context menu. Fingers have holding instead. */
export const byFinger = (e: MouseEvent) => (e as PointerEvent).pointerType === 'touch'

/** Whether a menu asked for on a headline is the app's to show. In a wide window
 *  a mouse gets the browser's. */
export const ours = (e: MouseEvent) => !wide.matches || byFinger(e)
