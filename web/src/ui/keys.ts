// The keyboard, and where its focus is. One listener takes every key. A screen
// says what keys do in it, and they do it while that screen is open.
import type { RefObject } from 'preact'
import { useEffect, useLayoutEffect, useReducer, useRef } from 'preact/hooks'
import { back, nav, shown, spot, top, type Layer } from './nav.ts'
import { state } from './store.ts'
import { touch, useWide, wide } from './wide.ts'

export type Keys = Record<string, ((e: KeyboardEvent) => void) | false | null | undefined>
type Where = 'here' | 'list' | 'anywhere'
interface Screen { box: RefObject<HTMLElement | null>; keys: () => Keys; where: Where }

const screens = new Set<Screen>()
let keyed = false // whether any key was used, which is how a phone or tablet with a keyboard shows
const listeners = new Set<() => void>()

/** What keys do while the screen in `box` is open. The source list's do it
 *  while it has the focus, or is all there is. */
export function useKeys(box: RefObject<HTMLElement | null>, keys: () => Keys, where: Where = 'here') {
  const latest = useRef(keys)
  latest.current = keys
  useLayoutEffect(() => { // before it shows, so no key is too early
    const s = { box, keys: () => latest.current(), where }
    screens.add(s)
    return () => { screens.delete(s) }
  }, [])
}

/** Whether to show what keys act on: in a wide window, or once one was used. */
export function useKeyed(): boolean {
  const w = useWide()
  const [, bump] = useReducer((n: number, _: void) => n + 1, 0)
  useEffect(() => {
    const f = () => bump()
    listeners.add(f)
    return () => { listeners.delete(f) }
  }, [])
  return w || keyed
}

/** Whether to say which keys there are. By touch, not until one was used. */
export const saysKeys = () => keyed || (wide.matches && !touch.matches)

/** What pointing at something says: what it does, and its key. */
export const tip = (label: string, key?: string) => (saysKeys() ? (key ? `${label} (${key})` : label) : undefined)

const reachable = (el: Element | null | undefined) => !!el?.isConnected && !el.closest('[inert]') && el.getClientRects().length > 0
const typing = (el: Element) => el.matches('textarea, select, input:not([type=checkbox], [type=radio], [type=file])')
const again = new Set(['j', 'k', 'ArrowDown', 'ArrowUp']) // what holding a key down repeats

document.addEventListener('keydown', e => {
  const on = e.target as Element, ctrl = e.ctrlKey || e.metaKey
  const plain = /^[a-z]$/i.test(e.key) ? e.key[e.shiftKey ? 'toUpperCase' : 'toLowerCase']() : e.key // whatever Caps Lock says
  const key = !ctrl && !e.altKey ? plain : ctrl && !e.altKey && !e.shiftKey && e.key.toLowerCase() === 'z' ? 'undo' : ''
  if (!key || e.defaultPrevented || e.isComposing || (typing(on) && key !== 'Escape')) return
  const run = key === 'Escape' ? leave() : find(key, on)
  if (!run) return
  e.preventDefault()
  if (!keyed) { keyed = true; for (const f of [...listeners]) f() }
  if (!e.repeat || again.has(key)) run(e)
})

type Run = ((e: KeyboardEvent) => void) | undefined

function find(key: string, on: Element): Run {
  const menu = document.querySelector<HTMLElement>('.layer.over:not(.leaving)')
  if (menu) {
    for (const s of screens) {
      const run = s.box.current && menu.contains(s.box.current) && s.keys()[key]
      if (run) return run
    }
    return choose(menu, key)
  }
  if (key === 'Enter' && on.closest('a, button, label, input, summary, audio, video, [role=button]')) return undefined
  for (const where of ['list', 'here', 'anywhere']) {
    if (where === 'list' && wide.matches && !on.closest('.side')) continue
    for (const s of screens) {
      const run = s.where === where && reachable(s.box.current) && s.keys()[key]
      if (run) return run
    }
  }
  return undefined
}

/** Moving through a menu, round from the last to the first. A letter finds
 *  what starts with it. */
function choose(menu: HTMLElement, key: string): Run {
  const all = [...menu.querySelectorAll('button')].filter(reachable), n = all.length
  const at = all.indexOf(document.activeElement as HTMLButtonElement)
  const to = key === 'ArrowDown' ? (at + 1) % n : key === 'ArrowUp' ? (Math.max(at, 0) + n - 1) % n : key === 'Home' ? 0 : key === 'End' ? n - 1
    : /^\p{L}$/u.test(key) ? all.map((_, i) => (at + 1 + i) % n).find(i => all[i].textContent!.toLowerCase().startsWith(key.toLowerCase())) : undefined
  return to === undefined || !n ? undefined : () => all[to].focus()
}

function leave(): Run {
  const l = top()
  if (l && !(wide.matches && l.row)) return () => back()
  return !wide.matches || document.activeElement?.closest('.side') ? undefined : () => toRow(rowOf(spot().row))
}

// --- Focus ---

let last: HTMLElement | null = null // what had it last
let place: HTMLElement | null = null // and last outside any menu
let lastRow = { name: '', at: -1 } // where that was in the source list
const openers = new Map<number, HTMLElement | null>() // what had it when each open screen opened
let was: { layer?: Layer; asked: number } = { asked: 0 }

const give = (el: HTMLElement) => {
  if (!el.matches('a, button, input, [tabindex]')) el.tabIndex = -1
  el.focus({ preventScroll: true })
}

// The rows of the source list go by names: catch and later, s with a source's
// id, g with a section's, and f with a section's for its fold.
export const rows = () => [...document.querySelectorAll<HTMLElement>('.side [data-row]')]

/** A source that's folded away is where its fold is, or its section. */
export function rowOf(name: string): HTMLElement | undefined {
  const all = rows(), group = state.layout.find(g => g.ids.includes(Number(name.slice(1))))?.section?.id ?? ''
  return [name, 'f' + group, 'g' + group].map(n => all.find(r => r.dataset.row === n)).find(r => r) ?? all[0]
}

export function toRow(row: HTMLElement | undefined) {
  if (!row) return
  state.touched = true // so it isn't sorted meanwhile
  give(row)
  row.scrollIntoView({ block: 'nearest' })
}

/** The list is one stop for Tab: the row with the focus, or else what's open. */
export function setStop() {
  const has = document.activeElement as HTMLElement, stop = has?.dataset?.row ? has : rowOf(spot().row)
  for (const b of document.querySelectorAll<HTMLElement>('.side :is(.places, li, .section) button, .side .rest')) b.tabIndex = b === stop ? 0 : -1
}

/** Gives the focus to what's open, unless something there has it. */
function home() {
  const box = [...document.querySelectorAll<HTMLElement>('.layer:not(.leaving)')].at(-1) ?? document.querySelector<HTMLElement>('.home > .pane')
  if (!box) return toRow(rowOf(''))
  if (box.contains(document.activeElement)) return
  for (const s of box.matches('.over') ? ['input', '[aria-current=true]', 'li button', 'button'] : ['article.cur', '.card.front .title', '.scroll']) {
    const el = box.querySelector<HTMLElement>(s)
    if (el) return give(el)
  }
  give(box)
}

/** Runs after what's open changes. A screen or a menu takes the focus, and
 *  gives it back when it closes. */
export function moved(now: typeof was) {
  const from = was
  was = now
  if (!wide.matches && !keyed) return
  const opener = from.layer && openers.get(from.layer.key)
  for (const key of openers.keys()) if (!nav.layers.some(l => l.key === key && !l.leaving)) openers.delete(key)
  if (now.layer && !openers.has(now.layer.key)) {
    openers.set(now.layer.key, place)
    return home()
  }
  if (!wide.matches && from.layer?.row && !now.layer) return toRow(rowOf(from.layer.row))
  const closed = from.layer !== now.layer && from.asked === now.asked
  if (closed && opener && !(wide.matches && from.layer!.row) && reachable(opener)) give(opener)
  else home()
}

/** If what had the focus has gone, or can't be reached, it goes to what took
 *  its place. */
function recover() {
  const now = document.activeElement
  if (!(last ? wide.matches || keyed : keyed) || (now && now !== document.body && !now.closest('[inert]'))) return
  if (last && reachable(last)) return give(last) // it was only moved
  const all = rows().filter(reachable)
  const row = lastRow.at < 0 ? undefined : all.find(r => r.dataset.row === lastRow.name) ?? all[Math.min(lastRow.at, all.length - 1)]
  if (row) toRow(row)
  else home()
}

/** Starts keeping the focus somewhere useful. */
export function keepFocus(app: HTMLElement) {
  app.addEventListener('focusin', e => {
    last = e.target as HTMLElement
    if (last.closest('.over')) return
    place = last
    const row = last.closest('li, .section, [data-row]')
    const main = row && last.closest('.side') ? row.matches('[data-row]') ? row as HTMLElement : row.querySelector<HTMLElement>('[data-row]') : null
    lastRow = { name: main?.dataset.row ?? '', at: main ? rows().indexOf(main) : -1 }
  })
  // A press on nothing in particular takes it away, and that's fine.
  addEventListener('pointerup', () => { if (document.activeElement === document.body && reachable(last)) last = null }, true)
  new MutationObserver(recover).observe(app, { childList: true, subtree: true, attributeFilter: ['inert'] })
}

export const nowOpen = () => ({ layer: shown(), asked: nav.asked })
