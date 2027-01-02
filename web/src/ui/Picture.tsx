import type { RefObject } from 'preact'
import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks'
import { siteOf } from '../core/links.ts'
import { resist } from '../core/swipe.ts'
import { bound, closest, near, toward, WHOLE, type View } from '../core/zoom.ts'
import { SLOP } from './gestures.ts'
import { useKeys } from './keys.ts'
import { back, push } from './nav.ts'
import { canShare, Header, Icon, IconButton, openOriginal, share } from './parts.tsx'
import { usePref } from './prefs.ts'

/** What's done with a link that nothing could be made of here. */
export function useOnward(link: string, words: string) {
  const shares = usePref('openIn')[0] === 'share' && canShare
  const onward = () => (shares ? void share({ title: words, link }) : openOriginal(link))
  /** Goes there and closes what `box` is in. False if that needs a button: a browser
   *  opens nothing by itself for long after a tap. */
  const leave = (box: HTMLElement | null) => {
    if (!box || box.closest<HTMLElement>('.layer')!.inert) return true // it's on its way out
    if (!navigator.userActivation?.isActive) return false
    onward()
    back()
    return true
  }
  return { shares, onward, leave }
}

const TAP = 300 // ms that a tap lasts at most
const TWICE = 250 // ms between two taps that are one, so also how long one waits for another
const DOUBLES = 110 // px of sliding that make it twice as big

/** Looks closer at what's in `room`, with fingers, a mouse or keys. Only what
 *  isn't moved here is left to what it's in: a swipe while all of it shows.
 *  `tap` is for one that no second one came after. */
function useZoom(room: RefObject<HTMLElement | null>, moves: RefObject<HTMLElement | null>, changed: (closer: boolean) => void, tap: () => void) {
  const tapOnce = useRef(tap)
  tapOnce.current = tap
  const all = useRef({ by: (_: number) => {}, pan: (_x: number, _y: number) => {}, again: () => {} }).current
  useEffect(() => {
    const box = room.current!, el = moves.current!
    let v: View = WHOLE, last = false
    const fingers = new Map<number, { x: number; y: number }>()
    let base = v, from = { x: 0, y: 0, apart: 0 } // where it was, and they were, when this began
    let mine = false, moved = false, one = false // whether one finger zooms, after a tap
    let tapped = { t: -Infinity, x: 0, y: 0 }, began = 0, wait = 0
    let track: [number, number, number][] = []

    const img = () => el.querySelector<HTMLImageElement>('img:not(.coming)')
    const size = () => ({ w: img()?.offsetWidth || 1, h: img()?.offsetHeight || 1 })
    const space = () => ({ w: el.offsetWidth, h: el.offsetHeight })
    const most = () => closest(size(), img()?.naturalWidth ?? 0)
    const show = (to: View, eased = false) => {
      v = to
      el.style.transition = eased ? '' : 'none'
      el.style.transform = `translate(${v.x}px,${v.y}px) scale(${v.s})`
      const closer = v.s > 1.01
      if (closer !== last) changed(last = closer)
    }
    const settle = (to = v) => show(bound(to, size(), space(), most()), true)
    /** From the middle of its room, as it's drawn. */
    const at = (e: { clientX: number; clientY: number }) => {
      const b = box.getBoundingClientRect()
      return { x: e.clientX - b.x - el.offsetWidth / 2, y: e.clientY - b.y - el.offsetHeight / 2 }
    }
    const centre = () => {
      const [a, b = a] = [...fingers.values()]
      return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, apart: Math.max(20, Math.hypot(a.x - b.x, a.y - b.y)) }
    }
    const begin = () => { base = v; from = centre(); track = [] }
    /** Past either end it gives less and less. */
    const soft = (s: number) => { const m = most(); return s < 1 ? s ** 0.4 : s > m ? m * (s / m) ** 0.3 : s }

    const single = () => { wait = 0; tapOnce.current() }

    const down = (e: PointerEvent) => {
      if (e.button) return
      if (e.isPrimary) { fingers.clear(); mine = moved = one = false } // the last ones may have gone without a word
      if (fingers.size > 1) return e.stopPropagation()
      const p = at(e)
      fingers.set(e.pointerId, p)
      box.setPointerCapture(e.pointerId)
      const now = new DOMMatrixReadOnly(getComputedStyle(el).transform) // it may still be settling
      show({ s: now.a, x: now.m41, y: now.m42 })
      if (fingers.size === 1) {
        one = !!wait && e.timeStamp - tapped.t < TWICE && Math.hypot(p.x - tapped.x, p.y - tapped.y) < 40
        if (wait) { // the last tap was the start of this, or it was one of its own
          clearTimeout(wait)
          if (one) wait = 0
          else single()
        }
        began = e.timeStamp
        mine = one || v.s > 1.01
      } else { mine = moved = true; one = false }
      if (mine) e.stopPropagation()
      begin()
    }
    const move = (e: PointerEvent) => {
      if (!fingers.has(e.pointerId)) return
      if (mine) e.stopPropagation()
      fingers.set(e.pointerId, at(e))
      const p = centre()
      if (!moved) {
        if (Math.hypot(p.x - from.x, p.y - from.y) < SLOP) return
        moved = true
        if (!one) return begin() // from here, so that it doesn't jump
        from = { ...from, apart: p.y }
      }
      if (!mine) return
      if (fingers.size > 1) return show(toward(base, soft((base.s * p.apart) / from.apart), from.x, from.y, p.x, p.y))
      if (one) return show(toward(base, soft(base.s * 2 ** ((p.y - from.apart) / DOUBLES)), from.x, from.y))
      track.push([e.timeStamp, p.x, p.y])
      if (track.length > 8) track.shift()
      const to = { s: base.s, x: base.x + p.x - from.x, y: base.y + p.y - from.y }, edge = bound(to, size(), space(), Infinity)
      show({ s: to.s, x: edge.x + resist(to.x - edge.x, 120), y: edge.y + resist(to.y - edge.y, 120) })
    }
    const twice = (x: number, y: number) => {
      if (v.s > 1.01) return settle(WHOLE)
      settle(toward(v, near(size(), space(), most()), x, y))
    }
    const up = (e: PointerEvent) => {
      if (!fingers.has(e.pointerId)) return
      const p = at(e), once = !moved && e.type === 'pointerup' && e.timeStamp - began < TAP
      const pinched = fingers.size > 1
      fingers.delete(e.pointerId)
      if (pinched) return begin() // the other one goes on moving it
      tapped = once && !one ? { t: e.timeStamp, ...p } : { t: -Infinity, x: 0, y: 0 }
      if (once && one) return twice(from.x, from.y)
      if (once) wait = window.setTimeout(single, TWICE)
      if (!mine) return
      const m = most()
      if (one || v.s > m) return settle(toward(v, Math.min(v.s, m), from.x, from.y))
      const t = track.find(q => e.timeStamp - q[0] < 90), ms = t ? Math.max(1, e.timeStamp - t[0]) : 1
      settle(t ? { s: v.s, x: v.x + ((p.x - t[1]) / ms) * 150, y: v.y + ((p.y - t[2]) / ms) * 150 } : v) // it goes on a little
    }
    // Once a swipe has begun, the finger is its own.
    const lost = (e: PointerEvent) => { if (e.target === box) fingers.delete(e.pointerId) }
    const wheel = (e: WheelEvent) => {
      e.preventDefault()
      const p = at(e), by = -e.deltaY * (e.deltaMode ? 20 : 1) * (e.ctrlKey ? 0.01 : 0.002) // a pinch on a touchpad says Ctrl
      show(bound(toward(v, Math.min(most(), v.s * Math.exp(by)), p.x, p.y), size(), space(), most()))
    }
    // While one finger zooms, holding it means nothing else.
    const touch = (e: TouchEvent) => { if (one || e.touches.length > 1) e.preventDefault() }
    const menu = (e: Event) => { if (one) e.preventDefault() }

    Object.assign(all, {
      by: (n: number) => settle(toward(v, Math.min(most(), v.s * n), 0, 0)),
      pan: (x: number, y: number) => settle({ s: v.s, x: v.x + x * box.offsetWidth, y: v.y + y * box.offsetHeight }),
      again: () => settle(),
    })
    const look = new ResizeObserver(() => settle())
    look.observe(box)
    box.addEventListener('pointerdown', down)
    box.addEventListener('pointermove', move)
    box.addEventListener('pointerup', up)
    box.addEventListener('pointercancel', up)
    box.addEventListener('lostpointercapture', lost)
    box.addEventListener('wheel', wheel, { passive: false })
    box.addEventListener('touchstart', touch, { passive: false })
    box.addEventListener('contextmenu', menu)
    return () => { look.disconnect(); clearTimeout(wait) } // the rest goes with the box
  }, [])
  return all
}

export interface Shown {
  src: string
  /** What led to it, if a link did. */
  link?: string
  /** What the link said. */
  words?: string
  alt?: string
  /** A smaller one, which is here already. */
  small?: string
}

/** One picture, as large as there's room for, with what it says over its end. That shows
 *  while all of the picture does, unless it was put away, and a tap turns it over. */
export function Picture({ src, link, words, alt, small }: Shown) {
  const box = useRef<HTMLDivElement>(null), room = useRef<HTMLDivElement>(null), moves = useRef<HTMLDivElement>(null), says = useRef<HTMLDivElement>(null)
  const [is, set] = useState<'coming' | 'here' | 'gone' | 'missing'>('coming') // gone: it's no picture, so there's a button
  const [shown, setShown] = useState(true), away = useRef(false) // whether the last tap put it away
  const [long, setLong] = useState(false), [open, setOpen] = useState(false)
  const { shares, onward, leave } = useOnward(link ?? src, words || alt || '')
  const say = (on: boolean) => {
    setShown(on)
    if (on) setOpen(false)
  }
  const turn = () => {
    away.current = shown
    say(!shown)
  }
  const [closer, setCloser] = useState(false)
  const zoom = useZoom(room, moves, now => { setCloser(now); say(!now && !away.current) }, turn)
  useLayoutEffect(() => {
    const el = says.current
    if (!el) return
    const look = new ResizeObserver(() => {
      const p = el.querySelector('.few')
      if (p) setLong(p.scrollHeight > p.clientHeight + 1)
    })
    look.observe(el)
    return () => look.disconnect()
  }, [])
  useLayoutEffect(() => zoom.again(), [is])
  const failed = () => {
    if (!link || !navigator.onLine) return set('missing')
    if (!leave(box.current)) set('gone')
  }
  useKeys(box, () => ({
    '+': () => zoom.by(1.5), '=': () => zoom.by(1.5), '-': () => zoom.by(1 / 1.5), 0: () => zoom.by(0),
    ArrowLeft: closer && (() => zoom.pan(0.3, 0)), ArrowRight: closer && (() => zoom.pan(-0.3, 0)),
    ArrowUp: closer && (() => zoom.pan(0, 0.3)), ArrowDown: closer && (() => zoom.pan(0, -0.3)),
    Enter: !!alt && turn, o: !!link && onward,
  }))
  const name = alt || words || 'Picture'
  const text = <p class={open ? '' : 'few'}>{alt}</p>
  return (
    <div class="screen" ref={box}>
      <Header title={link ? siteOf(link) : 'Picture'}>
        {is === 'coming' ? <span class="icon spin" role="status" aria-label="Loading"><Icon name="coming" /></span>
          : link && is !== 'gone' && <IconButton icon={shares ? 'share' : 'open'} label={shares ? 'Share' : 'Open the original'} hotkey="o" onClick={onward} />}
      </Header>
      {is !== 'gone' && <div class="look">
        <div class="glass" ref={room}>
          <div class="moves" ref={moves}>
            {small && is !== 'here' && <img src={small} alt={name} referrerpolicy="no-referrer" draggable={false} />}
            {(is === 'coming' || is === 'here') && <img src={src} alt={is === 'here' || !small ? name : ''} class={small && is === 'coming' ? 'coming' : ''} referrerpolicy="no-referrer" draggable={false} onLoad={() => set('here')} onError={failed} />}
            {is === 'missing' && !small && <span class="alt">Image unavailable</span>}
          </div>
        </div>
        {alt && <div class="says" ref={says} inert={!shown} onClick={() => { if (!long && getSelection()!.isCollapsed) turn() }}>{long ? <button type="button" aria-expanded={open} onClick={() => setOpen(!open)}>{text}</button> : text}</div>}
      </div>}
      {is === 'gone' && <div class="empty"><button type="button" class="primary" onClick={onward}>{shares ? 'Share' : 'Open'}</button></div>}
    </div>
  )
}

export const openPicture = (p: Shown) => push(() => <Picture {...p} />)
