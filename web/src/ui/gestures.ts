import type { RefObject } from 'preact'
import { useEffect, useRef } from 'preact/hooks'
import { canStart, COMMIT, swipeResult, type Side } from '../core/swipe.ts'

export interface Target {
  el: HTMLElement
  /** The screen or row leaves, instead of springing back in place. */
  leaves?: boolean
  commit: () => void
}

type Resolve = (side: Side, start: HTMLElement) => Target | null

/** A wide table or code block scrolls itself. */
function scrolls(el: HTMLElement | null, root: HTMLElement): boolean {
  for (; el && el !== root; el = el.parentElement) {
    if (el.scrollWidth > el.clientWidth + 1 && /auto|scroll/.test(getComputedStyle(el).overflowX)) return true
    if (/^(INPUT|TEXTAREA|SELECT|AUDIO|VIDEO)$/.test(el.tagName)) return true
  }
  return false
}

const reduced = matchMedia('(prefers-reduced-motion: reduce)')

export function settle(el: HTMLElement, x: string, then: () => void) {
  if (reduced.matches) return void (el.style.transform = '', then())
  el.style.transition = 'transform 160ms ease-out'
  el.style.transform = `translate3d(${x},0,0)`
  setTimeout(then, 165)
}

/** Follows a finger sideways. Nothing re-renders until it lifts. */
export function useSwipe(ref: RefObject<HTMLElement | null>, resolve: Resolve) {
  const latest = useRef(resolve)
  latest.current = resolve
  useEffect(() => {
    const root = ref.current!
    let id = -1, x0 = 0, y0 = 0, width = 0, side: Side | null = null, target: Target | null = null
    let past = false, start: HTMLElement | null = null
    let track: [number, number][] = []

    const clear = () => { id = -1; side = null; target = null; past = false; track = [] }
    const rest = (el: HTMLElement) => { el.style.transition = el.style.transform = el.style.willChange = ''; delete el.dataset.swipe }

    const down = (e: PointerEvent) => {
      if (id !== -1 || !e.isPrimary || e.pointerType === 'mouse') return
      width = innerWidth
      start = e.target as HTMLElement
      if (!canStart(e.clientX, width) || scrolls(start, root)) return
      id = e.pointerId; x0 = e.clientX; y0 = e.clientY
      track = [[e.timeStamp, 0]]
    }
    const move = (e: PointerEvent) => {
      if (e.pointerId !== id) return
      const dx = e.clientX - x0
      if (!side) {
        const dy = Math.abs(e.clientY - y0)
        if (dy > 10 && dy > Math.abs(dx)) return clear()
        if (Math.abs(dx) < 10) return
        side = dx > 0 ? 'right' : 'left'
        target = latest.current(side, start!)
        if (!target) return clear()
        root.setPointerCapture(id)
        target.el.style.willChange = 'transform'
        target.el.dataset.swipe = side
      }
      const shown = side === 'right' ? Math.max(0, dx) : Math.min(0, dx)
      target!.el.style.transform = `translate3d(${shown}px,0,0)`
      track.push([e.timeStamp, dx])
      if (track.length > 8) track.shift()
      const now = Math.abs(shown) >= width * COMMIT
      if (now !== past) { past = now; if (now) navigator.vibrate?.(8) }
    }
    const up = (e: PointerEvent) => {
      if (e.pointerId !== id) return
      const t = target, s = side
      const dx = e.clientX - x0
      const recent = track.find(p => e.timeStamp - p[0] < 90) ?? track[0]
      const v = (dx - recent[1]) / Math.max(1, e.timeStamp - recent[0])
      const cancelled = e.type === 'pointercancel'
      clear()
      if (!t || !s) return
      addEventListener('click', stop, { capture: true, once: true })
      setTimeout(() => removeEventListener('click', stop, { capture: true }), 50)
      if (cancelled || swipeResult(dx, width, v) !== s) return settle(t.el, '0', () => rest(t.el))
      if (t.leaves) settle(t.el, s === 'right' ? '100%' : '-100%', () => { t.commit(); setTimeout(() => rest(t.el), 0) })
      else { t.commit(); settle(t.el, '0', () => rest(t.el)) }
    }
    const stop = (e: Event) => { e.stopPropagation(); e.preventDefault() }

    root.addEventListener('pointerdown', down)
    root.addEventListener('pointermove', move)
    root.addEventListener('pointerup', up)
    root.addEventListener('pointercancel', up)
    return () => {
      root.removeEventListener('pointerdown', down)
      root.removeEventListener('pointermove', move)
      root.removeEventListener('pointerup', up)
      root.removeEventListener('pointercancel', up)
    }
  }, [])
}

const PULL = 90

/** Pulling past the top ("down") or the bottom ("up") of a scrolling list. */
export function usePull(ref: RefObject<HTMLElement | null>, way: 'down' | 'up', go: () => void) {
  const latest = useRef(go)
  latest.current = go
  useEffect(() => {
    const el = ref.current!
    let from: number | null = null
    let ready = false
    const atEnd = () => (way === 'down' ? el.scrollTop <= 0 : el.scrollTop + el.clientHeight >= el.scrollHeight - 1)
    const mark = (v: boolean) => {
      if (v === ready) return
      ready = v
      el.dataset.pull = v ? 'ready' : ''
      if (v) navigator.vibrate?.(8)
    }
    const start = (e: TouchEvent) => { from = e.touches.length === 1 && atEnd() ? e.touches[0].clientY : null }
    const move = (e: TouchEvent) => {
      const y = e.touches[0].clientY
      if (!atEnd()) { from = null; return mark(false) }
      from ??= y
      const d = way === 'down' ? y - from : from - y
      mark(d > PULL)
    }
    const end = () => { if (ready) latest.current(); mark(false); from = null }
    el.addEventListener('touchstart', start, { passive: true })
    el.addEventListener('touchmove', move, { passive: true })
    el.addEventListener('touchend', end)
    el.addEventListener('touchcancel', () => mark(false))
    return () => {
      el.removeEventListener('touchstart', start)
      el.removeEventListener('touchmove', move)
      el.removeEventListener('touchend', end)
    }
  }, [])
}
