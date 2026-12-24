// Screens stack over the tabs, one browser history entry each, so Android's
// back gesture closes the top one.
import { useEffect, useReducer } from 'preact/hooks'
import type { ComponentChildren } from 'preact'
import { reduced, SETTLE } from './gestures.ts'

export interface Layer { key: number; view: () => ComponentChildren; sheet: boolean; leaving: boolean; onClose?: () => void }

export const nav = { layers: [] as Layer[] }
const listeners = new Set<() => void>()
let keys = 0
let after: (() => void) | null = null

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
  nav.layers = [...nav.layers, { key: ++keys, view, sheet: !!opts.sheet, leaving: false, onClose: opts.onClose }]
  document.documentElement.classList.remove('still')
  history.pushState({ depth: open().length }, '')
  notify()
}

export const depth = () => open().length

/** Closes the top screen, then runs f. */
export function back(f?: () => void) {
  after = f ?? null
  history.back()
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
  const f = after
  after = null
  f?.()
})

history.replaceState({ depth: 0 }, '')
