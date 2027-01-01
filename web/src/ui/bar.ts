import type { RefObject } from 'preact'
import { useEffect } from 'preact/hooks'
import { reduced, SETTLE } from './gestures.ts'
import { wide } from './wide.ts'

const BAR = 52 // px of a title's row that show while it's held at the top.
const OFF = -999

/** Where a post's title is in its post, also while its row is held at the top. */
export function titleAt(a: HTMLElement) {
  const b = a.querySelector('h3')!.getBoundingClientRect(), row = a.querySelector('.top')
  const held = row ? row.getBoundingClientRect().top - a.getBoundingClientRect().top : 0
  return { top: b.top - held, bottom: b.bottom - held }
}

/** The post over one, whatever lines are between them. */
function before(a: Element) {
  do a = a.previousElementSibling!; while (a && !a.matches('article'))
  return a as HTMLElement | null
}

/** Lets the end of a post push its bar off the display, and not what's folded
 *  away under it. It takes the same room either way. */
export function useFold(row: RefObject<HTMLElement | null>, on: boolean) {
  useEffect(() => {
    const el = row.current
    if (!on || !el) return
    const look = new ResizeObserver(() => el.parentElement!.style.setProperty('--fold', Math.max(0, el.offsetHeight - BAR + 12) + 'px'))
    look.observe(el)
    return () => look.disconnect()
  }, [on])
}

/** Scrolling back, the title of the post that's being read comes down with the
 *  finger, as a bar. It's the post's own row, which the browser holds at the top,
 *  so once its place is there it only unfolds and goes along. */
export function useBar(box: RefObject<HTMLElement | null>) {
  useEffect(() => {
    const list = box.current!
    let down = OFF // how far it has come, from -BAR to 0
    let mark: HTMLElement | undefined, was = 0 // a post, and where it was: what loads above it isn't scrolling
    let rest: ReturnType<typeof setTimeout> | undefined, frame = 0
    const folded = new Set<HTMLElement>()

    const unfold = (row: HTMLElement) => { row.classList.remove('folded'); folded.delete(row) }
    const paint = (now?: HTMLElement) => {
      list.style.setProperty('--down', down + 'px')
      const edge = list.getBoundingClientRect().top, held = new Set<HTMLElement>()
      // The one before comes in right behind it.
      for (const a of [now, now && before(now)]) {
        const row = a?.querySelector<HTMLElement>('.top')
        if (!a || !row || down === OFF) continue
        const high = row.offsetHeight, left = edge - a.getBoundingClientRect().top + down // px until its place is there
        const open = 1 - Math.min(1, Math.max(0, left) / Math.max(16, high - BAR))
        if (open === 1) continue
        held.add(row)
        folded.add(row)
        row.classList.add('folded')
        row.style.setProperty('--open', String(open))
        row.style.setProperty('--high', BAR + (high - BAR) * open + 'px')
      }
      for (const row of folded) if (!held.has(row)) unfold(row)
    }
    /** The post at the top, whose title is off it or about to be. */
    const find = (edge: number) => {
      let now: HTMLElement | undefined
      for (const a of list.querySelectorAll<HTMLElement>('article')) {
        if (now && a.getBoundingClientRect().top > edge) break
        now = a
      }
      return now
    }
    /** Left half way, it goes where it's nearer to. */
    const settle = () => {
      const from = down, to = from > -BAR / 2 ? 0 : -BAR, t0 = performance.now()
      const go = (t: number) => {
        const left = reduced.matches ? 0 : 1 - Math.min(1, Math.max(0, (t - t0) / SETTLE))
        down = to - (to - from) * left ** 3
        if (!left && to) down = OFF
        paint(mark)
        if (left) frame = requestAnimationFrame(go)
      }
      go(t0)
    }
    const moved = () => {
      clearTimeout(rest)
      cancelAnimationFrame(frame)
      const edge = list.getBoundingClientRect().top
      const by = mark?.isConnected ? was - mark.getBoundingClientRect().top : 0
      mark = find(edge)
      was = mark?.getBoundingClientRect().top ?? 0
      if (wide.matches || Math.abs(by) > list.clientHeight) down = OFF // it was put there
      else if (by > 0 && down !== OFF) { down -= by; if (down <= -BAR) down = OFF }
      else if (by < 0) {
        // One whose title has only just gone is about to have it back.
        if (down === OFF && mark && edge - was > (mark.querySelector<HTMLElement>('.top')?.offsetHeight ?? Infinity) + 16) down = -BAR
        if (down !== OFF) down = Math.min(0, down - by)
      }
      paint(mark)
      if (down !== OFF && down < 0) rest = setTimeout(settle, 140)
    }
    mark = find(list.getBoundingClientRect().top)
    was = mark?.getBoundingClientRect().top ?? 0
    list.addEventListener('scroll', moved, { passive: true })
    return () => {
      list.removeEventListener('scroll', moved)
      clearTimeout(rest)
      cancelAnimationFrame(frame)
    }
  }, [])
}
