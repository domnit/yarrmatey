import type { RefObject } from 'preact'
import { useEffect, useRef } from 'preact/hooks'
import { pick, ring, type Ring as Place } from '../core/ring.ts'
import { buzz, holding, noClick, SLOP } from './gestures.ts'
import { back, push } from './nav.ts'
import { Icon, type MenuItem } from './parts.tsx'

const HOLD = 300 // ms, well before Android's own long press, usually at 400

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
  const latest = useRef(find)
  latest.current = find
  useEffect(() => {
    const root = ref.current!
    let id = -1, x0 = 0, y0 = 0, timer: ReturnType<typeof setTimeout> | undefined
    let open: { place: Place; items: MenuItem[] } | null = null
    let on = -1, slid = false

    const mark = (n: number) => {
      if (n === on) return
      on = n
      if (n >= 0) { slid = true; buzz() }
      document.querySelectorAll('.layer:not(.leaving) .ring button').forEach((b, i) => b.toggleAttribute('data-on', i === n))
    }
    const reset = () => { clearTimeout(timer); id = -1; open = null; on = -1; slid = false; holding.id = -1 }
    const down = (e: PointerEvent) => {
      if (!e.isPrimary) return reset() // a second finger means something else
      if (e.pointerType === 'mouse') return
      reset()
      const start = e.target as HTMLElement
      id = e.pointerId; x0 = e.clientX; y0 = e.clientY
      timer = setTimeout(() => {
        const c = latest.current(start)
        if (!c?.items.length) return reset()
        holding.id = id // the same finger no longer swipes or scrolls
        buzz()
        open = { place: show(c, x0, y0), items: c.items }
      }, HOLD)
    }
    const move = (e: PointerEvent) => {
      if (e.pointerId !== id) return
      const far = Math.hypot(e.clientX - x0, e.clientY - y0)
      if (!open) { if (far >= SLOP) reset(); return }
      mark(far < 24 && !slid ? -1 : pick(open.place, e.clientX, e.clientY))
    }
    const up = (e: PointerEvent) => {
      if (e.pointerId !== id) return
      const was = open, n = on, moved = slid
      reset()
      if (!was) return
      noClick()
      if (e.type === 'pointercancel') return // it stays, to be tapped
      if (n >= 0) back(was.items[n].run)
      else if (moved) back()
    }
    // Only while the choices are up. Otherwise the browser scrolls as usual.
    const still = (e: TouchEvent) => { if (open && e.cancelable) e.preventDefault() }

    // Android's long press comes while the finger is down, and lands on the
    // choices now under it. Unless it's stopped, Chrome ends the touch there.
    const own = (e: Event) => { if (open) { e.preventDefault(); e.stopPropagation() } }

    addEventListener('contextmenu', own, { capture: true })
    root.addEventListener('pointerdown', down)
    root.addEventListener('pointermove', move)
    root.addEventListener('pointerup', up)
    root.addEventListener('pointercancel', up)
    root.addEventListener('touchmove', still, { passive: false })
    return () => {
      reset()
      removeEventListener('contextmenu', own, { capture: true })
      root.removeEventListener('pointerdown', down)
      root.removeEventListener('pointermove', move)
      root.removeEventListener('pointerup', up)
      root.removeEventListener('pointercancel', up)
      root.removeEventListener('touchmove', still)
    }
  }, [])
}

/** A long press also reports a context menu. Fingers get the ring instead. */
export const byFinger = (e: MouseEvent) => (e as PointerEvent).pointerType === 'touch'
