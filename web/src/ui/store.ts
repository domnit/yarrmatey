// What the main thread knows: one small summary per source, and the order
// the list is currently shown in.
import { useEffect, useReducer } from 'preact/hooks'
import type { Engine } from '../core/engine.ts'
import { foresee, foreseeSaved, type Ahead } from '../core/ahead.ts'
import { fold, groupFeeds, surface } from '../core/order.ts'
import { pref, setPref } from './prefs.ts'
import { nameOf, startsOpen, type Delta, type Feed, type OpBody, type Section, type Status, type Via, type Window } from '../core/types.ts'

type Api = { [K in keyof Engine]: Engine[K] extends (...a: infer A) => infer R ? (...a: A) => Promise<Awaited<R>> : never }

const worker = new Worker(new URL('../worker.ts', import.meta.url), { type: 'module' })
const waiting = new Map<number, { ok: (v: any) => void; no: (e: Error) => void }>()
let calls = 0

/** Calls the engine in the worker. */
export const engine = new Proxy({} as Api, {
  get: (_, method: string) => (...args: unknown[]) =>
    new Promise((ok, no) => {
      waiting.set(++calls, { ok, no })
      worker.postMessage({ n: calls, method, args })
    }),
})

export interface Row { section: Section | null; ids: number[]; shown: number }

export const state = {
  ready: false,
  feeds: new Map<number, Feed>(),
  sections: [] as Section[],
  saved: new Set<number>(),
  status: { syncing: false, refreshing: false, signedOut: false, offline: false, notPrivate: false, reload: false, diskLow: false, speaks: false, lastRun: 0, app: { commit: '' }, backup: null, synced: false, queued: 0 } as Status,
  layout: [] as Row[],
  pending: new Set<number>(), // sources updated since the list was last sorted
  touched: false,
  all: false, // whether the list shows what's read too, until the app closes
  folds: 0, // times something was folded away
  lastExport: 0,
  updating: false, // the app itself, to a new version
  fresh: false, // a newer version of the app is on this device
}

/** What a source on the way to a post is called here, if it's still known. */
export const sourceName = (v: Via) => { const f = v.feed && state.feeds.get(v.feed); return f ? nameOf(f) : v.source }

let ahead: Ahead[] = [] // changes the worker hasn't answered yet

const listeners = new Set<() => void>()
let queued = false

export function changed() {
  if (queued) return
  queued = true
  queueMicrotask(() => {
    queued = false
    for (const f of [...listeners]) f()
  })
}

/** Re-renders the component whenever the state changes. */
export function useStore() {
  const [, bump] = useReducer((n: number, _: void) => n + 1, 0)
  useEffect(() => {
    const f = () => bump()
    listeners.add(f)
    return () => { listeners.delete(f) }
  }, [])
  return state
}

const feedListeners = new Set<(ids: Set<number>, remote: boolean) => void>()
export function onFeeds(f: (ids: Set<number>, remote: boolean) => void) {
  feedListeners.add(f)
  return () => { feedListeners.delete(f) }
}

export const byName = () => pref('order') === 'name'

/** Puts the list in its other order: by name, or the newest first. */
export function reorder() {
  setPref('order', byName() ? '' : 'name')
  adopt()
}

const sorted = (byName: boolean) => groupFeeds([...state.feeds.values()], state.sections, byName).map(g => ({ section: g.section, ids: g.feeds.map(f => f.id), shown: g.shown }))

/** The list, newest first even while it goes by name. Catch up asks
 *  about trials in this order. */
export const byTime = () => (byName() ? sorted(false) : state.layout)

/** Sorts the list afresh. Called only when rows may move. */
export function adopt() {
  state.pending.clear()
  state.layout = sorted(byName())
  changed()
  preload()
}

/** Folds away what was read, and leaves the rest where it is. */
export function tidy() {
  const layout = state.layout.map(g => fold(g, state.feeds, byName()))
  if (layout.every((g, i) => g === state.layout[i])) return
  state.layout = layout
  state.folds++
  changed()
}

/** Shows every source in the list, or again only those with something new. */
export function showAll() {
  state.all = !state.all
  if (!state.all) tidy()
  changed()
}

function merge(d: Delta) {
  let sort = false
  if (d.reset) {
    void reload()
    return
  }
  const ids = new Set<number>()
  for (const said of d.feeds ?? []) {
    const f = ahead.reduce(foresee, said)
    const old = state.feeds.get(f.id)
    state.feeds.set(f.id, f)
    ids.add(f.id)
    windows.delete(f.id)
    if (!old || (old.section ?? '') !== (f.section ?? '') || !!old.deletedAt !== !!f.deletedAt || (byName() && old.name !== f.name)) sort = true
    else if (d.remote && f.latestId > old.latestId) state.pending.add(f.id)
  }
  if (d.sections) { state.sections = d.sections; sort = true }
  if (d.saved) state.saved = foreseeSaved(d.saved, ahead)
  if (d.status) state.status = d.status
  if (sort || (d.remote && !state.touched && d.feeds?.length)) adopt()
  changed()
  if (ids.size) for (const f of [...feedListeners]) f(ids, !!d.remote)
}

export async function reload(): Promise<void> {
  const s = await engine.snapshot()
  state.feeds = new Map(s.feeds.map(f => [f.id, ahead.reduce(foresee, f)]))
  state.sections = s.sections
  state.saved = foreseeSaved(s.saved, ahead)
  state.status = s.status
  state.lastExport = s.lastExport
  state.ready = true
  windows.clear()
  adopt()
}

worker.onmessage = (e: MessageEvent<{ n?: number; value?: unknown; failed?: boolean; delta?: Delta }>) => {
  const { n, value, failed, delta } = e.data
  if (delta) return merge(delta)
  const w = waiting.get(n!)
  waiting.delete(n!)
  failed ? w?.no(new Error('failed')) : w?.ok(value)
}

/** Makes a change. The screen updates now; the server hears about it later.
 *  `unread` is how many posts a marker leaves unread, when that's known. */
export async function act(op: OpBody, unread?: number): Promise<string> {
  const mine: Ahead = { op, unread }
  if (op.type === 'marker' || op.type === 'read' || op.type === 'unread') {
    const f = state.feeds.get(op.feed)
    if (f) state.feeds.set(f.id, foresee(f, mine))
    windows.delete(op.feed)
    state.layout = state.layout.map(g => surface(g, op.feed, state.feeds, byName()))
    changed()
  }
  if (op.type === 'save' || op.type === 'unsave') { state.saved = foreseeSaved(state.saved, [mine]); changed() }
  void navigator.serviceWorker?.ready.then(r => (r as any).sync?.register('ops')).catch(() => {})
  ahead.push(mine)
  try {
    return await engine.act(op)
  } catch (e) {
    ahead = ahead.filter(a => a !== mine)
    void reload() // it didn't happen, so stop showing it
    throw e
  } finally {
    ahead = ahead.filter(a => a !== mine)
  }
}

// Feeds you're likely to open next, ready before you tap.
const windows = new Map<number, { full: boolean; w: Promise<Window> }>()

/** Whether a source's posts start open here. */
export const full = (id: number) => startsOpen(state.feeds.get(id), pref('posts'))

export function feedWindow(id: number): Promise<Window> {
  const ready = windows.get(id), all = full(id)
  windows.delete(id)
  return ready?.full === all ? ready.w : engine.window(id, undefined, all)
}

let preloading: ReturnType<typeof setTimeout> | undefined
function preload() {
  clearTimeout(preloading)
  preloading = setTimeout(() => {
    const top = state.layout.flatMap(g => g.ids).filter(id => state.feeds.get(id)?.unread).slice(0, 5)
    for (const id of top) if (!windows.has(id)) windows.set(id, { full: full(id), w: engine.window(id, undefined, full(id)) })
  }, 150)
}

const newest = (id?: number) => (id ? state.feeds.get(id)?.latestId ?? 0 : [...state.feeds.values()].reduce((n, f) => n + f.latestId, 0))

/** Checks one source, or all. Says whether anything new came, or that it
 *  couldn't tell, which the screen says by itself. */
export async function refreshed(id?: number): Promise<boolean> {
  const before = newest(id)
  await engine.refresh('manual', id)
  const { offline, signedOut, notPrivate, reload } = state.status
  return newest(id) !== before || offline || signedOut || notPrivate || reload
}
