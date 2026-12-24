// Screens stack over the tabs, one browser history entry each, so Android's
// back gesture closes the top one.
import { useEffect, useReducer } from 'preact/hooks'
import type { ComponentChildren } from 'preact'
import { reduced, SETTLE } from './gestures.ts'

export interface Layer { key: number; view: () => ComponentChildren; sheet: boolean; leaving: boolean; onClose?: () => void }

export const nav = { layers: [] as Layer[] }
const listeners = new Set<() => void>()
let keys = 0
// While the browser is on its way back, whatever comes next waits for it.
let waiting: (() => void)[] | null = null
let giveUp: ReturnType<typeof setTimeout> | undefined

const notify = () => { for (const f of [...listeners]) f() }

export function useNav() {
  const [, bump] = useReducer((n: number, _: void) => n + 1, 0)
  useEffect(() => {
    const f = () => bump()
    listeners.add(f)
    return () => { listeners.delete(f) }
  }, [])
  return nav.layers
}

const open = () => nav.layers.filter(l => !l.leaving)

export function push(view: Layer['view'], opts: { sheet?: boolean; onClose?: () => void } = {}) {
  if (waiting) return void waiting.push(() => push(view, opts))
  nav.layers = [...nav.layers, { key: ++keys, view, sheet: !!opts.sheet, leaving: false, onClose: opts.onClose }]
  document.documentElement.classList.remove('still')
  history.pushState({ depth: open().length }, '')
  notify()
}

export const depth = () => open().length

/** Closes the top screen, then runs f. Asked again before it has closed, it
 *  does nothing: that was meant for the same screen. */
export function back(f?: () => void) {
  if (waiting || !depth()) return
  waiting = f ? [f] : []
  giveUp = setTimeout(arrived, 1000)
  history.back()
}

function arrived() {
  clearTimeout(giveUp)
  const now = waiting ?? []
  waiting = null
  for (const f of now) f()
}

addEventListener('popstate', ev => {
  const e = ev as PopStateEvent & { hasUAVisualTransition?: boolean }
  const want = (e.state?.depth as number | undefined) ?? 0
  // Android has already moved the screen, or nothing should move.
  const still = reduced.matches || !!e.hasUAVisualTransition
  document.documentElement.classList.toggle('still', still)
  const closing = open().slice(want)
  if (still) nav.layers = nav.layers.filter(l => !closing.includes(l))
  else {
    nav.layers = nav.layers.map(l => (closing.includes(l) ? { ...l, leaving: true } : l))
    setTimeout(() => { nav.layers = nav.layers.filter(l => !closing.some(c => c.key === l.key)); notify() }, SETTLE + 10)
  }
  notify()
  for (const l of closing.reverse()) l.onClose?.()
  arrived()
})

history.replaceState({ depth: 0 }, '')
