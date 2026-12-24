// The keyboard, and where its focus is. One listener takes every key. A screen
// says what keys do in it, and they do it while that screen is open.
import type { RefObject } from 'preact'
import { useEffect, useLayoutEffect, useReducer, useRef } from 'preact/hooks'
import { back, goTab, nav, top, type Layer } from './nav.ts'
import { useWide, wide } from './wide.ts'

export type Keys = Record<string, ((e: KeyboardEvent) => void) | false | null | undefined>
interface Screen { box: RefObject<HTMLElement | null>; keys: () => Keys; everywhere: boolean }

const screens = new Set<Screen>()
let keyed = false // whether any key was used, which is how a phone with a keyboard shows
const listeners = new Set<() => void>()

/** What keys do while the screen in `box` is open, or `everywhere`. */
export function useKeys(box: RefObject<HTMLElement | null>, keys: () => Keys, everywhere = false) {
  const latest = useRef(keys)
  latest.current = keys
  useLayoutEffect(() => { // before it shows, so no key is too early
    const s = { box, keys: () => latest.current(), everywhere }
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

const reachable = (el: Element | null | undefined) => !!el?.isConnected && !el.closest('[inert]') && el.getClientRects().length > 0
const typing = (el: Element) => el.matches('textarea, select, input:not([type=checkbox], [type=radio], [type=file])')
const again = new Set(['j', 'k', 'ArrowDown', 'ArrowUp']) // what holding a key down repeats

document.addEventListener('keydown', e => {
  const on = e.target as Element, ctrl = e.ctrlKey || e.metaKey
  const key = !ctrl && !e.altKey ? e.key : ctrl && !e.altKey && !e.shiftKey && e.key.toLowerCase() === 'z' ? 'undo' : ''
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
  if (menu) return choose(menu, key)
  if (key === 'Enter' && on.closest('a, button, label, input, summary, audio, video, [role=button]')) return undefined
  const open = [...screens].filter(s => reachable(s.box.current)).sort((a, b) => +a.everywhere - +b.everywhere)
  for (const s of open) {
    const run = s.keys()[key]
    if (run) return run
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
  return nav.tab && !wide.matches ? () => goTab(0) : undefined
}

// --- Focus ---

let last: HTMLElement | null = null // what had it last
let place: HTMLElement | null = null // and last outside any menu
const openers = new Map<number, HTMLElement | null>() // what had it when each screen opened
let was: { layer?: Layer; tab: number; asked: number } = { tab: 0, asked: 0 }

const give = (el: HTMLElement) => {
  if (!el.matches('a, button, input, [tabindex]')) el.tabIndex = -1
  el.focus({ preventScroll: true })
}

/** Gives the focus to what's open, unless something there has it. */
function home() {
  const box = [...document.querySelectorAll<HTMLElement>('.layer:not(.leaving)')].at(-1) ?? document.querySelector<HTMLElement>('.tab.pane:not(.off)')
  if (!box || box.contains(document.activeElement)) return
  for (const s of box.matches('.over') ? ['input', '[aria-current=true]', 'button'] : ['article.cur', '.card.front .title', '.scroll']) {
    const el = box.querySelector<HTMLElement>(s)
    if (el) return give(el)
  }
}

/** Runs after what's open changes. A screen or a menu takes the focus, and
 *  gives it back when it closes. */
export function moved(now: typeof was) {
  const from = was
  was = now
  if (!wide.matches && !keyed) return
  if (now.layer && !openers.has(now.layer.key)) {
    openers.set(now.layer.key, place)
    return home()
  }
  const opener = from.layer && from.layer !== now.layer && from.tab === now.tab && from.asked === now.asked && !(wide.matches && from.layer.row) ? openers.get(from.layer.key) : null
  if (opener && reachable(opener)) give(opener)
  else home()
}

/** If what had the focus has gone, or can't be reached, it goes to what took
 *  its place. */
function recover() {
  const now = document.activeElement
  if (!(last ? wide.matches || keyed : keyed) || (now && now !== document.body && reachable(now))) return
  if (last && reachable(last)) give(last) // it was only moved
  else home()
}

/** Starts keeping the focus somewhere useful. */
export function keepFocus(app: HTMLElement) {
  app.addEventListener('focusin', e => {
    last = e.target as HTMLElement
    if (!last.closest('.over')) place = last
  })
  // A press on nothing in particular takes it away, and that's fine.
  addEventListener('pointerup', () => { if (document.activeElement === document.body && reachable(last)) last = null }, true)
  new MutationObserver(recover).observe(app, { childList: true, subtree: true, attributeFilter: ['inert'] })
}

export const nowOpen = () => ({ layer: top(), tab: nav.tab, asked: nav.asked })
