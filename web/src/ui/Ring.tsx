import type { RefObject } from 'preact'
import { pick, ring, type Ring as Place } from '../core/ring.ts'
import { buzz, useHeld } from './gestures.ts'
import { back, push } from './nav.ts'
import { Icon, type MenuItem } from './parts.tsx'

export interface Choices { title: string; items: MenuItem[] }

function Ring({ title, items, place }: Choices & { place: Place }) {
  return (
    <div class="ring" role="dialog" aria-label={title} onContextMenu={e => e.preventDefault()}>
      {items.map((it, i) => (
        <button type="button" key={it.label} aria-label={it.label} onClick={() => back(it.run)}
          style={{ left: place.centre.x + 'px', top: place.centre.y + 'px', '--x': place.points[i].x - place.centre.x + 'px', '--y': place.points[i].y - place.centre.y + 'px' }}>
          <i><Icon name={it.icon ?? 'more'} /></i><span aria-hidden="true">{it.short ?? it.label}</span>
        </button>
      ))}
    </div>
  )
}

const show = (c: Choices, x: number, y: number): Place => {
  const place = ring(c.items.length, x, y, innerWidth, innerHeight)
  push(() => <Ring {...c} place={place} />, { sheet: true })
  return place
}

/** Holding a finger still opens choices around it. Sliding to one and letting
 *  go makes it; letting go without sliding leaves them there to tap. */
export function useHold(ref: RefObject<HTMLElement | null>, find: (start: HTMLElement) => Choices | null) {
  useHeld(ref, (start, x0, y0) => {
    const c = find(start)
    if (!c?.items.length) return null
    const place = show(c, x0, y0)
    let on = -1, slid = false
    return {
      move(x, y) {
        const n = Math.hypot(x - x0, y - y0) < 24 && !slid ? -1 : pick(place, x, y)
        if (n === on) return
        on = n
        if (n >= 0) { slid = true; buzz() }
        document.querySelectorAll('.layer:not(.leaving) .ring button').forEach((b, i) => b.toggleAttribute('data-on', i === n))
      },
      up() {
        if (on >= 0) back(c.items[on].run)
        else if (slid) back()
      },
    }
  })
}

/** A long press also reports a context menu. Fingers have holding instead. */
export const byFinger = (e: MouseEvent) => (e as PointerEvent).pointerType === 'touch'
