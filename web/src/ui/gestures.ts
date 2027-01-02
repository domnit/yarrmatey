import { atEnd } from '../core/passed.ts'
import type { RefObject } from 'preact'
import { useEffect, useLayoutEffect, useRef } from 'preact/hooks'
import { wide } from './wide.ts'
import { canStart, flick, progress, resist, swipeResult, type Side, type Track } from '../core/swipe.ts'

/** How long anything takes to settle. style.css has the same number. */
export const SETTLE = 200
export const SLOP = 10

/** How often what's selected has changed. */
let picks = 0
if (typeof document !== 'undefined') document.addEventListener('selectionchange', () => { picks++ })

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

const glides = new WeakMap<HTMLElement, number>()

/** Scrolls until `to` is at the top, or to where it says. Asked again on the
 *  way, it goes on from where it is, and so it does if things load meanwhile. */
export function scrollTo(list: HTMLElement, to: HTMLElement | (() => number), then: () => void) {
  cancelAnimationFrame(glides.get(list) ?? 0)
  const goal = () => Math.max(0, Math.min(typeof to === 'function' ? to() : to.offsetTop - 8, list.scrollHeight - list.clientHeight))
  const far = goal() - list.scrollTop, t0 = performance.now()
  const go = (t: number) => {
    const left = reduced.matches ? 0 : 1 - Math.min(1, Math.max(0, (t - t0) / SETTLE))
    list.scrollTop = goal() - far * left ** 3
    if (left) glides.set(list, requestAnimationFrame(go))
    else then()
  }
  go(t0)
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

const FAR = 570 // px that count as the whole width, where a hand moves less than the window is wide

/** Follows a finger sideways. Nothing re-renders until it lifts.
 *  `lift` lets a drag that starts straight up or down pick the thing up too.
 *  With `mouse`, a mouse can drag it as well. */
export function useSwipe(ref: RefObject<HTMLElement | null>, resolve: Resolve, lift?: (start: HTMLElement, way: 'up' | 'down') => boolean, mouse = false) {
  const latest = useRef({ resolve, lift })
  latest.current = { resolve, lift }
  useEffect(() => {
    const root = ref.current!
    let id = -1, x0 = 0, y0 = 0, width = 0, side: Side | null = null, target: Target | null = null
    let armed = false, start: HTMLElement | null = null, x = 0, y = 0, had = 0
    let track: Track = []

    const clear = () => { id = -1; side = null; target = null; armed = false; track = [] }
    const hostOf = (t: Target) => t.host ?? t.el.parentElement!

    const down = (e: PointerEvent) => {
      const byMouse = e.pointerType === 'mouse'
      if (!e.isPrimary || (byMouse && (!mouse || !wide.matches || e.button))) return
      // A new first finger means the last one is gone, seen to lift or not.
      if (target) { target.paint?.(0, 0); rest(target) }
      clear()
      had = picks
      width = Math.min(innerWidth, wide.matches ? FAR : Infinity)
      start = e.target as HTMLElement
      if ((!byMouse && !canStart(e.clientX, innerWidth)) || scrolls(start, root)) return
      id = e.pointerId; x0 = e.clientX; y0 = e.clientY
      track = [[e.timeStamp, x0, y0]]
    }
    /** Says whether there was anything to pick up. */
    const grab = (dx: number, dy: number, way: Side): boolean => {
      target = latest.current.resolve(way, start!)
      if (!target) { clear(); return false }
      side = way
      root.setPointerCapture(id)
      clearTimeout(resting.get(hostOf(target)))
      // Something flying in counts as arrived, so the swipe means what it says.
      for (const a of target.el.getAnimations()) if (!(a instanceof CSSTransition)) a.cancel()
      // Something springing back is caught where it is.
      const now = new DOMMatrixReadOnly(getComputedStyle(target.el).transform)
      // It moves from where the finger got past the slop, however far one step went.
      const slop = SLOP / Math.hypot(dx, dy), startY = y0
      x0 += dx * slop - now.m41
      y0 += dy * slop - now.m42
      target.el.style.willChange = 'transform'
      // On something tall, the sign goes beside the finger.
      const host = hostOf(target), box = host.getBoundingClientRect()
      if (box.height > 160) host.style.setProperty('--at', Math.max(40, Math.min(box.height - 40, startY + dy - box.y)) + 'px')
      else host.style.removeProperty('--at')
      return true
    }
    const move = (e: PointerEvent) => {
      if (e.pointerId !== id) return
      if (e.pointerId === holding.id) return clear()
      track.push([e.timeStamp, e.clientX, e.clientY])
      if (track.length > 8) track.shift()
      if (!side && had !== picks && !getSelection()!.isCollapsed) return clear() // it's choosing words
      if (!side) {
        const dx = e.clientX - x0, dy = e.clientY - y0
        const upright = Math.abs(dy) > Math.abs(dx)
        if (Math.max(Math.abs(dx), Math.abs(dy)) < SLOP) return
        if (upright && !latest.current.lift?.(start!, dy > 0 ? 'down' : 'up')) return clear()
        if (!grab(dx, dy, dx < 0 ? 'left' : 'right')) return
      }
      x = e.clientX - x0
      y = e.clientY - y0
      const way: Side = x > 0 ? 'right' : x < 0 ? 'left' : side!
      if (way !== side) { // back across the middle: the other action, if it has one
        const other = latest.current.resolve(way, start!)
        if (other?.el === target!.el) {
          unsign(hostOf(target!))
          target = other
          side = way
        } else x = 0
      }
      const t = target!
      if (!t.commit) x *= 0.6 // drags behind, but far enough to read why
      hostOf(t).toggleAttribute('data-idle', !t.commit)
      const p = t.commit ? progress(x, width) : Math.min(1, Math.abs(x) / 40)
      const now = !!t.commit && p >= 1
      if (now !== armed) { armed = now; if (now) buzz() }
      hold(t.el, t.free ? `translate3d(${x}px,${y}px,0) rotate(${(x / width) * 5}deg)` : `translate3d(${x}px,0,0)`)
      sign(hostOf(t), side!, p, now, t.label)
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
        t.el.style.transform = `translate3d(${s === 'right' ? innerWidth : -innerWidth}px,0,0)`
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
export { atEnd }

/** Everything after `el` in what it's in. */
export function* following(el: Element) {
  for (let e = el.nextElementSibling; e; e = e.nextElementSibling) yield e
}

/** Where things are, from the top down, so they can slide from there. */
export function spots(all: Iterable<Element>): Map<Element, number> {
  const at = new Map<Element, number>()
  for (const e of all) {
    const y = e.getBoundingClientRect().y
    if (y > innerHeight * 2) break
    at.set(e, y)
  }
  return at
}

export const glide = { duration: SETTLE, easing: 'cubic-bezier(.2,.8,.3,1)' }

/** Slides things to where they are now from where they were. */
export function slideFrom(before: Map<Element, number>) {
  if (reduced.matches) return
  const far = innerHeight
  for (const [el, was] of before) {
    if (!el.isConnected) continue
    const now = el.getBoundingClientRect().y
    if (now === was || (was > far && now > far)) continue
    el.animate([{ transform: `translate3d(0,${Math.max(-far, Math.min(far, was - now))}px,0)` }, { transform: 'none' }], glide)
  }
}

/** When `key` changes, what's in a list slides to its new place and anything
 *  new fades in, over whatever is still sliding off its place, so that a
 *  finger there gets the one that's staying. What's in it is its children, or
 *  what `inner` finds. */
export function useGlide(ref: RefObject<HTMLElement | null>, key: string, inner?: string) {
  const all = () => spots((inner ? ref.current?.querySelectorAll(inner) : ref.current?.children) ?? [])
  const last = useRef(key)
  const before = useRef<Map<Element, number> | null>(null)
  if (last.current !== key) { // still drawn the old way
    last.current = key
    before.current = all()
  }
  useLayoutEffect(() => {
    const was = before.current
    before.current = null
    if (!was?.size || reduced.matches) return
    slideFrom(was)
    for (const el of all().keys()) if (!was.has(el)) el.animate([{ opacity: 0, zIndex: 1 }, { opacity: 1, zIndex: 1 }], glide)
  }, [key])
}

/** When `key` changes, the first thing in sight that stays keeps its place,
 *  or else the last one above, whatever comes or goes. Goes before `useGlide`, which slides the rest. */
export function useSteady(ref: RefObject<HTMLElement | null>, key: string, inner: string) {
  const last = useRef(key)
  const before = useRef<[Element, number][]>([])
  if (last.current !== key) { // still drawn the old way
    last.current = key
    const top = ref.current?.getBoundingClientRect().y ?? 0
    const all = [...spots(ref.current?.querySelectorAll(inner) ?? [])], at = all.filter(([, y]) => y < top - 1).length
    before.current = [...all.slice(at), ...all.slice(0, at).reverse()]
  }
  useLayoutEffect(() => {
    const stays = before.current.find(([el]) => el.isConnected)
    before.current = []
    if (stays) ref.current!.scrollTop += stays[0].getBoundingClientRect().y - stays[1]
  }, [key])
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
      if (!e.isPrimary || e.pointerType === 'mouse') return
      if (el) { release(el); paint(1) } // the last finger went without a word
      id = -1; el = null
      if (!sheet?.contains(start) || scrolls(start, sheet) || !atTop(sheet)) return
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

const HOLD = 300 // ms, well before Android's own long press, usually at 400

/** What a held finger does from then on. A finger the system takes away never lets go. */
export interface Held { move: (x: number, y: number) => void; up?: () => void; end?: () => void }

/** Starts something once a finger has been held still, and gives it that finger
 *  until it's gone. */
export function useHeld(ref: RefObject<HTMLElement | null>, begin: (start: HTMLElement, x: number, y: number) => Held | null) {
  const latest = useRef(begin)
  latest.current = begin
  useEffect(() => {
    const root = ref.current!
    let id = -1, x0 = 0, y0 = 0, timer: ReturnType<typeof setTimeout> | undefined
    let held: Held | null = null

    const reset = () => {
      clearTimeout(timer)
      held?.end?.()
      if (held) holding.id = -1
      id = -1; held = null
    }
    const down = (e: PointerEvent) => {
      if (!e.isPrimary) return reset() // a second finger means something else
      if (e.pointerType === 'mouse') return
      reset()
      const start = e.target as HTMLElement
      id = e.pointerId; x0 = e.clientX; y0 = e.clientY
      timer = setTimeout(() => {
        held = latest.current(start, x0, y0)
        if (!held) return reset()
        holding.id = id // the same finger no longer swipes or scrolls
        buzz()
      }, HOLD)
    }
    const move = (e: PointerEvent) => {
      if (e.pointerId !== id) return
      if (held) held.move(e.clientX, e.clientY)
      else if (Math.hypot(e.clientX - x0, e.clientY - y0) >= SLOP) reset()
    }
    const up = (e: PointerEvent) => {
      if (e.pointerId !== id) return
      const was = held
      reset()
      if (!was) return
      noClick()
      if (e.type === 'pointerup') was.up?.()
    }
    // Only while something is held. Otherwise the browser scrolls as usual.
    const still = (e: TouchEvent) => { if (held && e.cancelable) e.preventDefault() }

    // Android's long press comes while the finger is down, and lands on
    // whatever is now under it. Unless it's stopped, Chrome ends the touch there.
    const own = (e: Event) => { if (held) { e.preventDefault(); e.stopPropagation() } }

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

const PULL = 90
export const LIFT = 120

/** Pulls a list down from its top, uncovering an arrow that turns with it. */
export function usePull(ref: RefObject<HTMLElement | null>, go: () => void) {
  usePast(ref, 'down', PULL, d => {
    const el = ref.current!, sign = el.parentElement!.querySelector<HTMLElement>('.pullsign')!
    const turn = sign.firstElementChild as HTMLElement
    if (!d) return release(el, sign, turn)
    hold(el, `translate3d(0,${resist(d, 140)}px,0)`)
    hold(sign, '', Math.min(1, d / PULL))
    hold(turn, `rotate(${d * 3}deg)`)
  }, go)
}

/** Lifts a whole screen from the end of what it scrolls. `go` finishes the
 *  movement. `can` says whether this is really the end. */
export const useLift = (ref: RefObject<HTMLElement | null>, paint: (d: number) => void, go: () => void, can: () => boolean) =>
  usePast(ref, 'up', LIFT, paint, () => { go(); return true }, can)

/** Follows a finger on past the top or the bottom of a scrolling list. `paint`
 *  gets how far. `go` runs if it's let go beyond `enough`, and returns true to
 *  finish the movement itself. */
function usePast(ref: RefObject<HTMLElement | null>, way: 'down' | 'up', enough: number, paint: (d: number) => void, go: () => void | true, can = () => true) {
  const latest = useRef({ paint, go, can })
  latest.current = { paint, go, can }
  useEffect(() => {
    const el = ref.current!, host = el.parentElement!
    let from: number | null = null, slop = SLOP, pulled = false, ready = false
    const there = () => (way === 'down' ? atTop(el) : atEnd(el)) && latest.current.can()
    const mark = (v: boolean) => {
      if (v === ready) return
      ready = v
      host.dataset.pull = v ? 'ready' : ''
      if (v) buzz()
    }
    const to = (d: number) => {
      if (d > 0 || pulled) latest.current.paint(Math.max(0, d))
      pulled = d > 0
      mark(d > enough)
    }
    const start = (e: TouchEvent) => { slop = SLOP; from = e.touches.length === 1 && there() ? e.touches[0].clientY : null }
    const move = (e: TouchEvent) => {
      if (holding.id !== -1) return
      const y = e.touches[0].clientY
      // The browser still scrolls for the touch that brought it to the end, so
      // easing back would move what's in it too. It's held there until it's down.
      if (way === 'up' && pulled && from !== null && from - y > slop && !atEnd(el)) el.scrollTop = el.scrollHeight
      if (!there() || host.querySelector(':scope [data-swipe]')) { from = null; return to(0) }
      if (from === null) { from = y; if (way === 'up') slop = 0 } // already moving
      const d = (way === 'down' ? y - from : from - y) - slop
      if (d > 0 && way === 'up' && e.cancelable) e.preventDefault() // or coming back down would scroll as well
      to(d)
    }
    const end = () => { from = null; if (!ready || latest.current.go() !== true) to(0) }
    const cancel = () => { to(0); from = null }
    el.addEventListener('touchstart', start, { passive: true })
    el.addEventListener('touchmove', move, { passive: way === 'down' })
    el.addEventListener('touchend', end)
    el.addEventListener('touchcancel', cancel)
    return () => {
      el.removeEventListener('touchstart', start)
      el.removeEventListener('touchmove', move)
      el.removeEventListener('touchend', end)
      el.removeEventListener('touchcancel', cancel)
    }
  }, [])
}
