import type { RefObject } from 'preact'
import { useEffect, useRef } from 'preact/hooks'
import { canStart, flick, progress, resist, swipeResult, type Side, type Track } from '../core/swipe.ts'

/** How long anything takes to settle. style.css has the same number. */
export const SETTLE = 200
export const SLOP = 10

/** The finger that has a menu open under it, if any. Nothing else follows it. */
export const holding = { id: -1 }

export interface Target {
  el: HTMLElement
  /** Holds the signs (data-side) that say what will happen. The parent, unless given. */
  host?: HTMLElement
  /** What the sign says. */
  label?: string
  /** Moves up and down with the finger as well. */
  free?: boolean
  /** Goes off the display before it commits, instead of springing back. */
  leaves?: boolean
  /** Runs as it moves, for anything that moves along. */
  paint?: (x: number, p: number) => void
  /** Without one there is nothing to do, so it resists and springs back.
   *  Returning true means the commit finishes the movement itself. */
  commit?: (speed: number) => void | true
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

export const reduced = matchMedia('(prefers-reduced-motion: reduce)')

/** Runs f once whatever was let go has settled. */
export const settled = (f: () => void) => (reduced.matches ? f() : void setTimeout(f, SETTLE))

export const buzz = () => navigator.vibrate?.(8)

/** Hands an element back to the stylesheet, which moves it into place. */
export function release(...els: (HTMLElement | null | undefined)[]) {
  for (const el of els) if (el) el.style.transition = el.style.transform = el.style.opacity = el.style.willChange = ''
}

/** Follows the finger exactly, with no easing. */
export function hold(el: HTMLElement | null | undefined, transform: string, opacity?: number) {
  if (!el) return
  el.style.transition = 'none'
  el.style.transform = transform
  if (opacity !== undefined) el.style.opacity = String(opacity)
}

const signs = (host: HTMLElement, side: Side) => host.querySelectorAll<HTMLElement>(`:scope [data-side=${side}]`)

/** Fades in the sign for one side; at 1 it turns solid. */
export function sign(host: HTMLElement, side: Side, p: number, armed = p >= 1, label?: string) {
  host.dataset.swipe = side
  if (armed) host.dataset.armed = side
  else delete host.dataset.armed
  for (const el of signs(host, side)) {
    el.style.transition = 'scale 120ms' // the fade keeps up with the finger
    el.style.opacity = String(p)
    const text = label && el.querySelector<HTMLElement>('.label')
    if (text && text.textContent !== label) text.textContent = label!
  }
}

function unsign(host: HTMLElement) {
  delete host.dataset.armed
  for (const s of ['left', 'right'] as const) for (const el of signs(host, s)) el.style.opacity = el.style.transition = ''
}

const resting = new WeakMap<HTMLElement, ReturnType<typeof setTimeout>>()

/** Springs back: the sign fades and what's behind stays until it's covered. */
export function rest(t: Pick<Target, 'el' | 'host'>) {
  const host = t.host ?? t.el.parentElement!
  release(t.el)
  unsign(host)
  clearTimeout(resting.get(host))
  resting.set(host, setTimeout(() => { delete host.dataset.swipe }, reduced.matches ? 0 : SETTLE))
}

const stop = (e: Event) => { e.stopPropagation(); e.preventDefault() }

/** The tap that ends a drag isn't a tap. */
export function noClick() {
  addEventListener('click', stop, { capture: true, once: true })
  setTimeout(() => removeEventListener('click', stop, { capture: true }), 50)
}

/** Follows a finger sideways. Nothing re-renders until it lifts.
 *  `lift` lets a drag that starts straight up or down pick the thing up too. */
export function useSwipe(ref: RefObject<HTMLElement | null>, resolve: Resolve, lift?: (start: HTMLElement, way: 'up' | 'down') => boolean) {
  const latest = useRef({ resolve, lift })
  latest.current = { resolve, lift }
  useEffect(() => {
    const root = ref.current!
    let id = -1, x0 = 0, y0 = 0, width = 0, side: Side | null = null, target: Target | null = null
    let armed = false, start: HTMLElement | null = null, x = 0, y = 0
    let track: Track = []

    const clear = () => { id = -1; side = null; target = null; armed = false; track = [] }
    const hostOf = (t: Target) => t.host ?? t.el.parentElement!

    const down = (e: PointerEvent) => {
      if (id !== -1 || !e.isPrimary || e.pointerType === 'mouse') return
      width = innerWidth
      start = e.target as HTMLElement
      if (!canStart(e.clientX, width) || scrolls(start, root)) return
      id = e.pointerId; x0 = e.clientX; y0 = e.clientY
      track = [[e.timeStamp, x0, y0]]
    }
    const grab = (e: PointerEvent, way: Side) => {
      target = latest.current.resolve(way, start!)
      if (!target) return clear()
      side = way
      root.setPointerCapture(id)
      clearTimeout(resting.get(hostOf(target)))
      // Catch it where it is, if it was still moving.
      const now = new DOMMatrixReadOnly(getComputedStyle(target.el).transform)
      x0 = e.clientX - now.m41
      y0 = e.clientY - now.m42
      target.el.style.willChange = 'transform'
    }
    const move = (e: PointerEvent) => {
      if (e.pointerId !== id) return
      if (e.pointerId === holding.id) return clear()
      track.push([e.timeStamp, e.clientX, e.clientY])
      if (track.length > 8) track.shift()
      if (!side) {
        const dx = e.clientX - x0, dy = e.clientY - y0
        const upright = Math.abs(dy) > Math.abs(dx)
        if (Math.max(Math.abs(dx), Math.abs(dy)) < SLOP) return
        if (upright && !latest.current.lift?.(start!, dy > 0 ? 'down' : 'up')) return clear()
        return grab(e, dx < 0 ? 'left' : 'right')
      }
      x = e.clientX - x0
      y = e.clientY - y0
      const way: Side = x > 0 ? 'right' : x < 0 ? 'left' : side
      if (way !== side) { // back across the middle: the other action, if it has one
        const other = latest.current.resolve(way, start!)
        if (other?.el === target!.el) {
          unsign(hostOf(target!))
          target = other
          side = way
        } else x = 0
      }
      const t = target!
      if (!t.commit) x = resist(x, width / 4)
      const p = t.commit ? progress(x, width) : Math.min(1, Math.abs(x) / 40)
      const now = !!t.commit && p >= 1
      if (now !== armed) { armed = now; if (now) buzz() }
      hold(t.el, t.free ? `translate3d(${x}px,${y}px,0) rotate(${(x / width) * 5}deg)` : `translate3d(${x}px,0,0)`)
      sign(hostOf(t), side, p, now, t.label)
      t.paint?.(x, p)
    }
    const up = (e: PointerEvent) => {
      if (e.pointerId !== id) return
      const t = target, s = side
      const speed = flick(track, e.timeStamp).x
      const over = e.type === 'pointercancel' || !t?.commit || swipeResult(x, width, speed) !== s
      clear()
      if (!t || !s) return
      noClick()
      if (over) { t.paint?.(0, 0); return rest(t) }
      sign(hostOf(t), s, 1, true, t.label)
      if (t.leaves) {
        t.el.style.transition = ''
        t.el.style.transform = `translate3d(${s === 'right' ? 100 : -100}%,0,0)`
        settled(() => { t.commit!(speed); setTimeout(() => rest(t)) })
      } else if (t.commit!(speed) !== true) rest(t)
    }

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

export const atTop = (el: HTMLElement) => el.scrollTop <= 0
export const atEnd = (el: HTMLElement) => el.scrollTop + el.clientHeight >= el.scrollHeight - 1

/** Where the things after `el` are, so they can slide from there. */
export function spots(el: Element): Map<Element, number> {
  const at = new Map<Element, number>()
  for (let e = el.nextElementSibling; e && at.size < 12; e = e.nextElementSibling) at.set(e, e.getBoundingClientRect().y)
  return at
}

/** Slides things to where they are now from where they were. */
export function slideFrom(before: Map<Element, number>) {
  if (reduced.matches) return
  const far = innerHeight
  for (const [el, was] of before) {
    const now = el.getBoundingClientRect().y
    if (now === was || !el.isConnected || (was > far && now > far)) continue
    el.animate([{ transform: `translate3d(0,${Math.max(-far, Math.min(far, was - now))}px,0)` }, { transform: 'none' }], { duration: SETTLE, easing: 'cubic-bezier(.2,.8,.3,1)' })
  }
}

/** Leaves the browser only the scrolling there is room for, so that pulling
 *  past either end can move the whole thing instead. */
export function useGrip(find: () => HTMLElement | null) {
  useEffect(() => {
    const el = find()
    if (!el) return
    const set = () => { el.style.touchAction = atTop(el) ? (atEnd(el) ? 'none' : 'pan-down') : atEnd(el) ? 'pan-up' : '' }
    set()
    el.addEventListener('scroll', set, { passive: true })
    return () => el.removeEventListener('scroll', set)
  })
}

/** Lets a menu be pulled down off the display. `paint` gets how much is left. */
export function useDragDown(ref: RefObject<HTMLElement | null>, find: () => HTMLElement | null, paint: (left: number) => void, close: () => void) {
  useEffect(() => {
    const root = ref.current!
    let id = -1, x0 = 0, y0 = 0, y = 0, height = 0, el: HTMLElement | null = null
    let track: Track = []
    const down = (e: PointerEvent) => {
      const sheet = find(), start = e.target as HTMLElement
      if (id !== -1 || !sheet?.contains(start) || !e.isPrimary || e.pointerType === 'mouse' || scrolls(start, sheet) || !atTop(sheet)) return
      id = e.pointerId; x0 = e.clientX; y0 = e.clientY
      track = [[e.timeStamp, x0, y0]]
    }
    const move = (e: PointerEvent) => {
      if (e.pointerId !== id) return
      track.push([e.timeStamp, e.clientX, e.clientY])
      if (track.length > 8) track.shift()
      if (!el) {
        const dy = Math.abs(e.clientY - y0), dx = Math.abs(e.clientX - x0)
        if (Math.max(dx, dy) < SLOP) return
        if (dx > dy) { id = -1; return }
        el = find()
        if (!el) { id = -1; return }
        root.setPointerCapture(id)
        height = el.offsetHeight
        y0 = e.clientY - new DOMMatrixReadOnly(getComputedStyle(el).transform).m42
      }
      y = e.clientY - y0
      hold(el, `translate3d(0,${Math.max(0, y)}px,0)`)
      paint(1 - Math.max(0, y) / height)
    }
    const up = (e: PointerEvent) => {
      if (e.pointerId !== id) return
      id = -1
      const sheet = el
      el = null
      if (!sheet) return
      noClick()
      const speed = flick(track, e.timeStamp).y
      if (e.type === 'pointerup' && speed > -0.3 && (y > height * 0.3 || speed > 0.5)) return close()
      release(sheet)
      paint(1)
    }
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
    const there = () => (way === 'down' ? atTop(el) : atEnd(el))
    const mark = (v: boolean) => {
      if (v === ready) return
      ready = v
      el.dataset.pull = v ? 'ready' : ''
      if (v) navigator.vibrate?.(8)
    }
    const start = (e: TouchEvent) => { from = e.touches.length === 1 && there() ? e.touches[0].clientY : null }
    const move = (e: TouchEvent) => {
      if (holding.id !== -1) return
      const y = e.touches[0].clientY
      if (!there()) { from = null; return mark(false) }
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
