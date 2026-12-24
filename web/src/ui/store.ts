// What the main thread knows: one small summary per source, and the order
// the list is currently shown in.
import { useEffect, useReducer } from 'preact/hooks'
import type { Engine } from '../core/engine.ts'
import { groupFeeds } from '../core/order.ts'
import type { Delta, Feed, OpBody, Section, Status, Visit, Window } from '../core/types.ts'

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
  status: { syncing: false, refreshing: false, signedOut: false, offline: false, notPrivate: false, reload: false, diskLow: false, lastRun: 0, synced: false, queued: 0 } as Status,
  layout: [] as Row[],
  pending: new Set<number>(), // sources updated since the list was last sorted
  touched: false,
  lastExport: 0,
}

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

/** Sorts the list afresh. Called only when rows may move. */
export function adopt() {
  state.pending.clear()
  state.layout = groupFeeds([...state.feeds.values()], state.sections).map(g => ({ section: g.section, ids: g.feeds.map(f => f.id), shown: g.shown }))
  changed()
  preload()
}

function merge(d: Delta) {
  let sort = false
  if (d.reset) {
    void reload()
    return
  }
  const ids = new Set<number>()
  for (const f of d.feeds ?? []) {
    const old = state.feeds.get(f.id)
    state.feeds.set(f.id, f)
    ids.add(f.id)
    windows.delete(f.id)
    if (!old || (old.section ?? '') !== (f.section ?? '') || !!old.deletedAt !== !!f.deletedAt) sort = true
    else if (d.remote && f.latestId > old.latestId) state.pending.add(f.id)
  }
  if (d.sections) { state.sections = d.sections; sort = true }
  if (d.saved) state.saved = new Set(d.saved)
  if (d.status) state.status = d.status
  if (sort || (d.remote && !state.touched && d.feeds?.length)) adopt()
  changed()
  if (ids.size) for (const f of [...feedListeners]) f(ids, !!d.remote)
}

export async function reload(): Promise<Visit | null> {
  const s = await engine.snapshot()
  state.feeds = new Map(s.feeds.map(f => [f.id, f]))
  state.sections = s.sections
  state.saved = new Set(s.saved)
  state.status = s.status
  state.lastExport = s.lastExport
  state.ready = true
  windows.clear()
  adopt()
  return s.visit
}

worker.onmessage = (e: MessageEvent<{ n?: number; value?: unknown; failed?: boolean; delta?: Delta }>) => {
  const { n, value, failed, delta } = e.data
  if (delta) return merge(delta)
  const w = waiting.get(n!)
  waiting.delete(n!)
  failed ? w?.no(new Error('failed')) : w?.ok(value)
}

/** Makes a change. The screen updates now; the server hears about it later. */
export function act(op: OpBody): Promise<string> {
  const f = 'feed' in op ? state.feeds.get(op.feed) : undefined
  if (f && op.type === 'marker') {
    const all = op.marker >= f.latestId
    state.feeds.set(f.id, { ...f, marker: op.marker, prevMarker: op.prev, unread: all ? 0 : f.unread })
    changed()
  }
  if (op.type === 'save') { state.saved = new Set(state.saved).add(op.item); changed() }
  if (op.type === 'unsave') { state.saved = new Set([...state.saved].filter(i => i !== op.item)); changed() }
  void navigator.serviceWorker?.ready.then(r => (r as any).sync?.register('ops')).catch(() => {})
  return engine.act(op)
}

// Feeds you're likely to open next, ready before you tap.
const windows = new Map<number, Promise<Window>>()

export function feedWindow(id: number): Promise<Window> {
  const w = windows.get(id) ?? engine.window(id)
  windows.delete(id)
  return w
}

let preloading: ReturnType<typeof setTimeout> | undefined
function preload() {
  clearTimeout(preloading)
  preloading = setTimeout(() => {
    const top = state.layout.flatMap(g => g.ids).filter(id => state.feeds.get(id)?.unread).slice(0, 5)
    for (const id of top) if (!windows.has(id)) windows.set(id, engine.window(id))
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
