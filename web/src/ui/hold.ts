import type { RefObject } from 'preact'
import { buzz, useHeld } from './gestures.ts'
import { back } from './nav.ts'
import { chosenBy, openAt } from './parts.tsx'
import { wide } from './wide.ts'

const SLID = 24 // px a finger goes before it means to choose

/** Holding a finger still opens a menu, which `find` says how to. Sliding to a
 *  choice and letting go makes it; letting go without sliding leaves the menu
 *  there to tap. */
export function useHold(ref: RefObject<HTMLElement | null>, find: (start: HTMLElement) => (() => void) | null | undefined | false) {
  useHeld(ref, (start, x0, y0) => {
    const open = find(start)
    if (!open) return null
    openAt({ x: x0, y: y0 }, open)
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
        if (slid) back(chosenBy(on)) // back where it began only closes it
      },
    }
  })
}

/** Holding three dots, anywhere, does what tapping them does, and goes on from there. */
export const useDots = (ref: RefObject<HTMLElement | null>) => useHold(ref, start => {
  const dots = start.closest<HTMLElement>('.dots')
  return dots && (() => dots.click())
})

/** A long press also reports a context menu. Fingers have holding instead. */
export const byFinger = (e: MouseEvent) => (e as PointerEvent).pointerType === 'touch'

/** Whether a menu asked for on a headline is the app's to show. In a wide window
 *  a mouse gets the browser's. */
export const ours = (e: MouseEvent) => !wide.matches || byFinger(e)
