// Posts read aloud. All of one comes at once, so that the server can go back to
// sleep. It stays on this device as long as its post is in Read later, and
// otherwise only while it plays, or for as long as the browser caches it.
import { useEffect } from 'preact/hooks'
import { textLength } from '../core/format.ts'
import { remembered } from '../core/places.ts'
import { Speech } from '../core/speech.ts'
import type { Item } from '../core/types.ts'
import { changed, engine, state } from './store.ts'

const CACHE = 'spoken-2' // the number goes up when what internal/speak sends changes, there too
const SECOND_THOUGHT = 60000 // ms, in which a post can come back to Read later
const TRIES = 5

const kept = new Map<number, { url: string; length: number; stale?: boolean }>() // what's on this device; stale once its post was edited
const wanted = remembered<boolean>('spoken') // what should be
const failed = new Set<number>() // couldn't come, for now
let job: Speech | undefined // the one that's coming
let line: Item[] = [] // what plays next, in order
let onMore = (_: Speech) => {}
const lined = new Map<number, Speech>() // theirs, for as long as they're in it
let playing: Speech | undefined

/** One in no source brings its own text. */
const speechOf = (i: Item) => new Speech(i.id, i.feed ? undefined : i.html)

const idOf = (url: string) => Number(url.match(/(-?\d+)-\w*\?length=/)?.[1])
const nameOf = (url: string) => url.match(/-(\w*)\?length=/)?.[1]
const lengthOf = (url: string) => Number(new URL(url).searchParams.get('length'))

export const cutOff = () => !navigator.onLine || state.status.offline || state.status.signedOut || state.status.notPrivate

/** Whether what's on this device will do: it's of the text as it is now, or all there is. */
const good = (id: number) => kept.has(id) && (!kept.get(id)!.stale || !state.status.speaks || cutOff())

export const isHere = (id: number) => kept.has(id)
export const lengthHere = (id: number) => kept.get(id)?.length ?? 0
export const isComing = (id: number) => !!wanted.get(id) && (kept.get(id)?.stale ?? !kept.has(id)) && !failed.has(id)

/** Whether a post can be read aloud now: by the server, or from this device. */
export const speakable = (i: Item) => !i.attachType?.startsWith('audio/') && (kept.has(i.id) || (state.status.speaks && !cutOff()))

/** Whether it can be asked for to listen to later. */
export const offerable = (i: Item) =>
  state.status.speaks && !i.attachType?.startsWith('audio/') && !kept.has(i.id) && !(isComing(i.id) && state.saved.has(i.id)) && (i.textLen ?? textLength(i.html ?? '')) >= 600

/** Asks for a post in Read later. It comes as soon as it can. */
export function want(i: Item) {
  wanted.set(i.id, true)
  failed.delete(i.id)
  changed()
  if (playing?.id === i.id) hold(playing)
  next()
}

/** Sees to it that what plays is kept, if its post is in Read later: now, or
 *  once it's all here, even if it's stopped before. */
function hold(s: Speech) {
  if (!state.saved.has(s.id) || (kept.has(s.id) && !kept.get(s.id)!.stale)) return
  wanted.set(s.id, true)
  if (s.done) void keep(s)
}

/** The speech of a post that's about to play. It comes before any other. */
export function speech(i: Item): Speech {
  playing = upNext(i.id) ?? (job?.id === i.id ? job : begin(speechOf(i)))
  hold(playing)
  return playing
}

/** The speech of a post that plays later, once it's on its way. */
export function upNext(id: number): Speech | undefined {
  const s = lined.get(id)
  return s && !s.failed && !s.stop.signal.aborted ? s : undefined
}

/** Has what plays next come before it's needed, so that nothing has to be asked
 *  for by then. `was` is what played until now: it may be among them. */
export function lineUp(items: Item[], more: (s: Speech) => void, was?: Speech) {
  line = items
  onMore = more
  const ids = new Set(items.map(i => i.id)), old = [...lined.values()]
  if (was && ids.has(was.id)) lined.set(was.id, was)
  for (const id of lined.keys()) if (!ids.has(id)) lined.delete(id)
  for (const s of [...old, ...(was ? [was] : [])]) if (s !== playing && lined.get(s.id) !== s) leave(s)
  next()
}

/** Nothing is playing, for now. */
export const quiet = () => { playing = undefined }

/** It won't play any more, so it stops coming unless it was asked for. */
export function leave(s: Speech) {
  if (playing === s) playing = undefined
  s.more = undefined
  if (job === s && !isComing(s.id)) s.cancel()
}

function begin(s: Speech): Speech {
  if (!good(s.id)) {
    job?.cancel()
    job = s
  }
  void run(s).catch(() => {}).then(() => {
    if (job === s) job = undefined
    if (!s.done && !s.stop.signal.aborted) {
      s.failed = true
      if (!s.outdated) failed.add(s.id)
      changed()
    }
    s.more?.()
    next()
  })
  return s
}

/** Goes on to what was asked for and isn't here. */
function next() {
  for (const i of line) {
    if (job) return
    if (playing?.id === i.id || upNext(i.id) || failed.has(i.id) || (!kept.has(i.id) && (!state.status.speaks || cutOff()))) continue
    const s = speechOf(i)
    s.more = () => onMore(s)
    lined.set(i.id, s)
    begin(s)
  }
  if (job || !state.status.speaks || cutOff()) return
  const id = [...state.saved].find(id => isComing(id) && !(playing?.id === id && playing.done))
  if (id) begin(new Speech(id))
}

async function run(s: Speech) {
  const had = kept.get(s.id)
  const old = async () => {
    const r = await (await caches.open(CACHE)).match(had!.url)
    if (!r) return void kept.delete(s.id) // the browser needed the room
    s.name = nameOf(had!.url)!
    s.stale = !!had!.stale
    await s.read(r.body!)
  }
  if (good(s.id)) await old()
  if (s.done) return
  let tag = await engine.tag(s.id, CACHE, s.html).catch(() => '')
  for (let tries = 0; tries < (kept.has(s.id) ? 2 : TRIES) && !s.done; tries++) {
    if (tries) await new Promise(ok => setTimeout(ok, 500 * 2 ** tries))
    const from = s.pieces.length
    // Not send.ts's `call`: the service worker can't share code with the app.
    // It may come from the browser's cache, since the same address is always the same sound.
    const own = s.id < 0 && { method: 'POST', body: JSON.stringify({ html: (await engine.text(s.id).catch(() => undefined)) ?? s.html ?? '' }) }
    const r = await fetch(`/api/spoken/${s.id}?v=${tag}&from=${from}`, { redirect: 'manual', headers: { 'X-Reader': '1' }, signal: s.stop.signal, ...own }).catch(() => null)
    if (s.stop.signal.aborted) return
    if (!r?.status) continue // out of reach, or signed out
    if (r.ok) {
      tag = s.name = r.headers.get('X-Spoken') ?? tag // the server may have a newer text
      await s.read(r.body!).catch(() => {}) // cut off, so it goes on from there
    } else if (r.status === 409) { s.outdated = true; return }
    else if (r.status < 500) { wanted.delete(s.id); break } // there's nothing to read
    if (s.stop.signal.aborted) return
    if (s.pieces.length > from) tries = 0
  }
  if (s.done) await keep(s)
  else if (kept.has(s.id) && !s.pieces.length) { // better than nothing
    failed.add(s.id)
    await old()
  }
}

/** Keeps one whose post is in Read later. */
async function keep(s: Speech) {
  const had = kept.get(s.id)
  if (!state.saved.has(s.id) || s.stale) return
  if (had && nameOf(had.url) === s.name) { // it's the same after all
    had.stale = false
    wanted.delete(s.id)
    return
  }
  const url = `/spoken/${s.id}-${s.name}?length=${Math.round(s.length)}`
  try { await (await caches.open(CACHE)).put(url, new Response(s.whole())) } catch { failed.add(s.id); return } // no room
  if (had) await (await caches.open(CACHE)).delete(had.url)
  kept.set(s.id, { url, length: s.length })
  wanted.delete(s.id)
  changed()
}

/** Has what's of an older text come again. Until it's here, the old one stays. */
async function check() {
  for (const [id, k] of kept) {
    const tag = state.saved.has(id) && await engine.tag(id, CACHE)
    if (!tag) continue
    k.stale = tag !== nameOf(k.url)
    if (k.stale) wanted.set(id, true)
  }
  changed()
  next()
}

async function tidy() {
  if (!state.ready || !state.status.synced) return
  const cache = await caches.open(CACHE)
  for (const { url } of await cache.keys()) if (!state.saved.has(idOf(url))) {
    kept.delete(idOf(url))
    await cache.delete(url)
  }
  changed()
}

/** Keeps to what's in Read later: fetches what was asked for, and deletes what
 *  was taken out, once that can't be undone any more. */
export function useKeeping() {
  const { saved, ready, status } = state, off = cutOff()
  useEffect(() => {
    void caches.keys().then(all => Promise.all(all.filter(c => c.startsWith('spoken') && c !== CACHE).map(c => caches.delete(c)))).then(() => caches.open(CACHE)).then(c => c.keys()).then(all => {
      for (const { url } of all) kept.set(idOf(url), { url, length: lengthOf(url) })
      changed()
    }).then(tidy).then(check).catch(() => {}) // there's nowhere to keep any
    const f = () => changed()
    addEventListener('online', f)
    addEventListener('offline', f)
    return () => { removeEventListener('online', f); removeEventListener('offline', f) }
  }, [ready])
  useEffect(() => {
    if (!ready) return
    if (playing) hold(playing)
    failed.clear()
    next()
    void check().catch(() => {})
    const t = setTimeout(() => void tidy().catch(() => {}), SECOND_THOUGHT)
    return () => clearTimeout(t)
  }, [saved, ready, status.speaks, off])
}
