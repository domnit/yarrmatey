// Screens stack over the source list, one browser history entry each, so Android's
// back gesture closes the top one. In a wide window they stack beside the list
// instead, over Catch up, and what's opened from the list replaces the stack.
import { useEffect, useReducer } from 'preact/hooks'
import type { ComponentChildren } from 'preact'
import { reduced, SETTLE } from './gestures.ts'
import { wide } from './wide.ts'

interface Options {
  sheet?: boolean
  onClose?: () => void
  /** The row of the source list that opens it. */
  row?: string
  /** Lies over what's open rather than taking its place, one of these at a time. */
  aside?: boolean
  /** Lies on the player, which stays in reach under it. */
  above?: boolean
  /** The source a menu is about. */
  held?: number
  /** Shows nothing of its own: some sources are selected, and back lets them go.
   *  Only a menu lies over it. Any other screen ends it. */
  choice?: boolean
  /** Takes the place of what's open in a small window too. */
  instead?: boolean
}
export interface Layer extends Options { key: number; view: () => ComponentChildren; sheet: boolean; leaving: boolean }

export const nav = {
  layers: [] as Layer[],
  asked: 0, // times something was asked for by name, even if it was open already
  cards: { all: 0, section: 0 }, // the source on the front card of each deck
}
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

export const live = () => nav.layers.filter(l => !l.leaving)
export const top = () => live().at(-1)
/** The top one that can be seen. */
export const shown = () => live().filter(l => !l.choice).at(-1)
const layer = (view: Layer['view'], opts: Options): Layer => ({ ...opts, key: ++keys, view, sheet: !!opts.sheet, leaving: false })

export function push(view: Layer['view'], opts: Options = {}) {
  if (waiting) return void waiting.push(() => push(view, opts))
  if (!opts.sheet && top()?.choice) return back(() => push(view, opts))
  nav.layers = [...nav.layers, layer(view, opts)]
  document.documentElement.classList.remove('still')
  history.pushState({ depth: depth() }, '')
  notify()
}

/** Opens something from the source list. Beside it, that takes the place of
 *  what was open. */
export function open(view: Layer['view'], opts: Options): void {
  if (waiting) return void waiting.push(() => open(view, opts))
  const from = opts.aside ? live().findIndex(l => l.aside) : 0
  nav.asked++
  if (!(wide.matches || opts.instead) || from < 0 || !depth()) return push(view, opts)
  if (depth() > from + 1) return down(from + 1, () => open(view, opts))
  const old = live()[from]
  if (opts.row && old.row === opts.row) return notify() // it's open, where it was left
  old.onClose?.()
  nav.layers = [...live().slice(0, from), layer(view, opts)]
  notify()
}

/** Opens Catch up, which in a wide window is what lies beneath everything else. */
export function openCatchUp(view: Layer['view']): void {
  if (waiting) return void waiting.push(() => openCatchUp(view))
  if (!wide.matches || live()[0]?.row === 'catch') return open(view, { row: 'catch', instead: true })
  if (depth()) return down(0, () => openCatchUp(view))
  nav.asked++
  notify()
}

/** Where the source list is, in a wide window: the row that's open, the source
 *  being decided or read from a card, and the one a menu is about. */
export function spot(): { row: string; card: number; held: number } {
  const first = live().find(l => !l.sheet && !l.aside && !l.choice)
  const row = first?.row ?? 'catch'
  return { row, card: row === 'catch' ? nav.cards.all : row[0] === 'g' ? nav.cards.section : 0, held: live().at(-1)?.held ?? 0 }
}

export function setCard(deck: keyof typeof nav.cards, feed: number) {
  if (nav.cards[deck] === feed) return
  nav.cards[deck] = feed
  notify()
}

export const depth = () => live().length

/** Closes the top screen, then runs f. Asked again before it has closed, it
 *  does nothing: that was meant for the same screen. */
export function back(f?: () => void) {
  if (waiting || !depth()) return
  down(depth() - 1, f)
}

/** Goes back until only `to` screens are open. */
function down(to: number, f?: () => void) {
  waiting = f ? [f] : []
  giveUp = setTimeout(arrived, 1000)
  history.go(to - depth())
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
  const closing = live().slice(want)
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
