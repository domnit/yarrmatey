// What's playing. It belongs to no screen, so it goes on when its post closes.
import { useEffect, useReducer } from 'preact/hooks'
import { remembered } from '../core/places.ts'
import type { Piece, Speech } from '../core/speech.ts'
import { nameOf, type Item, type Saved } from '../core/types.ts'
import { WEBM, webm } from '../core/webm.ts'
import { SETTLE } from './gestures.ts'
import { showBar, undo } from './parts.tsx'
import { pref, setPref } from './prefs.ts'
import { leave, lineUp, quiet, speakable, speech, upNext } from './spoken.ts'
import { state } from './store.ts'
import { close, film } from './video.ts'

declare global { interface Window { ManagedMediaSource?: typeof MediaSource } } // what an iPhone has instead

const SLACK = 0.1 // seconds that can be missing where two pieces meet
const AHEAD = 60 // seconds before a piece starts that the player gets it
export const SPEEDS = [1, 1.2, 1.5, 2]
const heard = remembered<[at: number, length: number]>('heard')

/** A place in a post that the voice hasn't got to yet. */
interface Ahead {
  span: [from: number, to: number] // about where the sentence is, as Follow.tsx counts
  find: () => number | undefined // when it's said, once that's known
  back: number // where it was before
}

export const sound = { item: null as Item | Saved | null, playing: false, at: 0, length: 0, ahead: null as Ahead | null, queue: [] as (Item | Saved)[] }

const listeners = new Set<() => void>()
export const changed = () => { for (const f of [...listeners]) f() }

/** Re-renders the component as it plays. */
export function useSound() {
  const [, bump] = useReducer((n: number, _: void) => n + 1, 0)
  useEffect(() => {
    const f = () => bump()
    listeners.add(f)
    return () => { listeners.delete(f) }
  }, [])
  return sound
}

export const audible = (i: Item) => !!i.attachUrl && !!i.attachType?.startsWith('audio/')
export const sourceOf = (i: Item | Saved) => { const f = state.feeds.get(i.feed); return f ? nameOf(f) : 'feedTitle' in i ? i.feedTitle : '' }

/** How far a post was heard, and how long it is, or 0 until that's known. */
export const heardOf = (i: Item): [number, number] => (sound.item?.id === i.id ? [sound.at, sound.length] : heard.get(i.id) ?? [0, 0])

export const speed = () => Math.round(Number(pref('speed')) * 10) / 10 || 1 // it could once be set finer
export function setSpeed(v: number) {
  setPref('speed', String(v))
  if (el) el.playbackRate = v
  tell()
  changed()
}

/** Goes to the next of the usual speeds, up or down. */
export function faster(way: -1 | 1) {
  const to = way > 0 ? SPEEDS.find(v => v > speed()) : SPEEDS.findLast(v => v < speed())
  if (to) setSpeed(to)
}

let el: HTMLAudioElement | undefined
let said: Speech | undefined // when it's a post being read aloud
let source: MediaSource | undefined // what it's played from
let into: SourceBuffer | undefined
let given: Piece | undefined // the last piece that went into that
let warned: Speech | undefined // the one that was said to be old
let base = 0 // where in it the post starts
let joined: Speech | undefined // the one that goes on from its end there
let address = ''
let late = false // it had nothing to play, when last heard of
let hitch: ReturnType<typeof setTimeout> | undefined
let kept = 0 // where it was when that was last stored
let due = false // it plays once the video is over

/** Whether it would play, but for what's still on its way. */
export const coming = () => sound.playing && ((!!said && said.find(sound.at) < 0) || (late && el!.readyState < 3))

function keep() {
  if (!sound.item || !sound.length) return
  kept = sound.at
  if (el!.ended) heard.delete(sound.item.id) // the next time, it starts over
  else heard.set(sound.item.id, [sound.at, sound.length])
}

function player(): HTMLAudioElement {
  if (el) return el
  const a = el = new Audio()
  a.preload = 'none'
  const on = (type: string, f: () => void) => a.addEventListener(type, () => { if (sound.item) { f(); changed() } })
  on('loadedmetadata', () => {
    a.playbackRate = speed()
    if (!said) sound.length = Number.isFinite(a.duration) ? a.duration : 0 // a live one has no end
    if (sound.at && sound.at < sound.length) a.currentTime = base + sound.at
    tell()
  })
  on('timeupdate', () => {
    if (!a.readyState || a.seeking || pass() || (said && said.find(sound.at) < 0)) return
    sound.at = Math.max(0, a.currentTime - base)
    feed()
    if (Math.abs(sound.at - kept) > 5) keep()
  })
  on('seeked', () => { sound.at = Math.max(0, a.currentTime - base); keep(); tell() })
  on('play', () => { sound.playing = true })
  // Going to what's already here takes a moment too, which isn't worth showing.
  on('waiting', () => { pass(); clearTimeout(hitch); hitch = setTimeout(() => { late = true; changed() }, SETTLE) })
  on('playing', () => { clearTimeout(hitch); late = false; tell() })
  on('pause', () => { if (!a.ended) { sound.playing = false; keep() } })
  on('ended', () => {
    if (said && !said.done) return fail() // the rest can't come
    if (advance()) return
    Object.assign(sound, { playing: false, at: sound.length || a.currentTime })
    keep()
  })
  on('error', fail)
  addEventListener('pagehide', keep)
  const m = navigator.mediaSession
  if (m) for (const [what, f] of [
    ['play', () => { if (!sound.playing) toggle() }], ['pause', () => { if (sound.playing) toggle() }], ['stop', () => stop()],
    ['seekbackward', d => seek(sound.at - (d.seekOffset ?? 15))], ['seekforward', d => seek(sound.at + (d.seekOffset ?? 30))],
    ['seekto', d => seek(d.seekTime ?? sound.at)],
  ] as [MediaSessionAction, MediaSessionActionHandler][]) try { m.setActionHandler(what, f) } catch { /* not in this browser */ }
  return a
}

function fail() {
  if (said?.outdated) { // from about there, in the new text
    const { item, playing, at } = sound
    start(item!, at)
    if (playing) toggle()
    return
  }
  if (filming() && !sound.playing) return // it's tried again after the video
  if (!advance()) stop(false)
  showBar({ text: navigator.onLine ? 'This can’t be played' : 'You’re offline, so this can’t be played' })
}

/** Whether the player has all of a piece that's still to be heard. */
function has(p: Piece, start: number) {
  const slack = Math.min(SLACK, p.length / 4), from = Math.max(start, base + sound.at) + slack, to = start + p.length - slack, b = into!.buffered
  for (let i = 0; i < b.length; i++) if (b.start(i) <= from && b.end(i) >= to) return true
  return from >= to
}

/** Sees to it that the player has the piece it's at, and those that are soon to
 *  come. One may not do: once it ran out, it waits for a few seconds' worth. All
 *  of it could be too much, and it drops what it has no room for. `but` is one that it
 *  has just been given, so that one it can't use isn't given again at once. */
function feed(but?: Piece) {
  if (!said || !into || into.updating) return
  const { pieces, done, failed } = said, n = said.find(sound.at)
  if (n < 0) {
    if (failed) fail()
    return // it waits until that's here
  }
  const i = sound.queue[0], next = done && i && !audible(i) ? upNext(i.id) : undefined, end = base + said.length
  if (joined && joined !== next) { // something else comes next, so what's there of that one goes
    joined = given = undefined
    const b = into.buffered
    if (b.length && b.end(b.length - 1) > end + SLACK) return into.remove(end, Infinity)
  }
  joined = next
  const now = base + sound.at, lacks = pieces.slice(n).map(p => ({ p, from: base + p.at, due: base + p.at - now }))
  if (next) {
    const at = placeOf(next.id), first = next.find(at)
    if (first >= 0) lacks.push(...next.pieces.slice(first).map(p => ({ p, from: end + p.at, due: end + p.at - at - now })))
  }
  const left = lacks.filter(({ p, from }) => p !== but && !has(p, from)), one = left.find(x => x.due < AHEAD)
  try {
    if (one) {
      if (source!.readyState === 'open') source!.duration = next?.pieces.length ? end + next.length : end // first, since a phone treats what's short as a mere beep
      into.timestampOffset = one.from
      into.appendBuffer(webm(one.p.sound, one.p.length))
      given = one.p
    } else if (!left.length && !next && (done || failed) && source!.readyState === 'open') source!.endOfStream()
  } catch { /* no room until more of it was heard */ }
}

const placeOf = (id: number) => heard.get(id)?.[0] ?? 0

/** Goes from the end of one post read aloud into the next. The player doesn't
 *  notice: to it, they're one thing. */
function pass(): boolean {
  if (!joined || !said || el!.paused || el!.currentTime < base + said.length - SLACK) return false
  const was = said, [item, ...queue] = sound.queue
  heard.delete(sound.item!.id)
  base += was.length
  joined = undefined
  said = speech(item)
  Object.assign(sound, { item, queue, at: kept = placeOf(item.id), length: said.length, ahead: null })
  relink(was)
  if (sound.at) el!.currentTime = base + sound.at
  name(item)
  feed()
  tell()
  warn()
  return true
}

/** Says so if what's read aloud isn't what the post says now. */
function warn() {
  if (!said?.stale || warned === said) return
  warned = said
  showBar({ text: 'This audio is from before the post was edited' })
}

/** Runs when there's more of a post that's read aloud. */
function came(s: Speech) {
  if (s === said) {
    warn()
    sound.length = s.length
    arrive(s)
    tell()
  }
  feed()
  changed()
}

const relink = (was?: Speech) => lineUp(sound.queue.filter(i => !audible(i)), came, was)

/** Has the player play a post from start to end as one thing. If it went from
 *  one file to the next, a phone would stop it there in the background, where
 *  nothing may start. */
function open() {
  const a = el!, managed = self.ManagedMediaSource, s = source = new (managed ?? MediaSource)()
  a.disableRemotePlayback = !!managed // an iPhone wants that
  s.addEventListener('sourceopen', () => {
    if (source !== s || into) return
    const b = into = s.addSourceBuffer(WEBM)
    b.addEventListener('updateend', () => { if (into === b) feed(given) })
    feed()
  })
  a.src = address = URL.createObjectURL(s)
}

/** Tells the lock screen how far it is. */
function tell() {
  if (sound.length) navigator.mediaSession?.setPositionState?.({ duration: sound.length, position: Math.min(sound.at, sound.length), playbackRate: speed() })
}

/** Tells the lock screen what it is. */
function name(i: Item | Saved) {
  if (!navigator.mediaSession) return
  const art = i.thumbnail || state.feeds.get(i.feed)?.icon
  navigator.mediaSession.metadata = new MediaMetadata({ title: i.title || i.excerpt || '', artist: sourceOf(i), artwork: art ? [{ src: art }] : [] })
}

/** Puts a post in the player, in place of what was there. */
function start(i: Item | Saved, at = placeOf(i.id)) {
  const a = player(), was = said
  keep()
  drop()
  Object.assign(sound, { item: i, playing: false, at: kept = at, length: heard.get(i.id)?.[1] ?? 0, ahead: null, queue: sound.queue.filter(q => q.id !== i.id) })
  if (audible(i)) {
    late = true
    a.disableRemotePlayback = false
    a.src = i.attachUrl!.replace(/^http:/, 'https:')
  } else {
    const s = said = speech(i)
    open()
    s.more = () => came(s)
    if (s.pieces.length) s.more()
  }
  relink(was)
  name(i)
}

/** Plays or pauses a post, or without one, whatever was playing. */
export function toggle(i: Item | Saved | null = sound.item) {
  if (!i) return
  if (sound.item?.id !== i.id) {
    if (!audible(i) && !speakable(i) && !upNext(i.id)) return
    start(i)
  }
  const a = player()
  if (!sound.playing) {
    if (a.ended) seek(0)
    due = false
    close() // only one thing plays
    sound.playing = true // at once, whatever the network does
    void a.play().catch(e => { // what's wrong is said by 'error', but for a phone that wants a tap first
      if (e.name !== 'NotAllowedError' || !a.paused) return
      sound.playing = false
      changed()
    })
  } else {
    sound.playing = false
    a.pause()
  }
  changed()
}

// --- What plays next ---

/** Whether what's in the player was heard to its end, or there's nothing. */
export const idle = () => !sound.item || (!sound.playing && !!sound.length && sound.at >= sound.length)

/** Whether there's a video to interrupt. One that's paused in its post isn't. */
export const filming = () => !!film.item && (film.away || film.playing)

/** What plays next, in order. While a video has the bar, what it interrupted is
 *  the first of it. */
export const queued = () => (film.away && sound.item ? [sound.item, ...sound.queue] : sound.queue)

export const isQueued = (i: Item) => queued().some(q => q.id === i.id)

/** Sets what plays next. Behind a video, or with `all`, the first of it waits in the player. */
function setQueue(queue: (Item | Saved)[], all = film.away || !sound.item) {
  if (all) {
    const [first, ...rest] = queue
    if (!first) return sound.item ? stop(false) : undefined
    sound.queue = rest
    if (first.id !== sound.item?.id) start(first)
  } else sound.queue = queue
  relink()
  feed()
  changed()
}

/** Changes what plays next, until that's taken back. */
function change(text: string, queue: (Item | Saved)[]) {
  const was = queued(), all = film.away || !sound.item, wasDue = due
  setQueue(queue)
  undo(text, () => {
    const now = sound.item, rest = was.filter(i => i.id !== now?.id)
    if (all && !sound.playing) setQueue(was, true)
    else if (now) setQueue(film.away ? [now, ...rest] : rest)
    if (filming()) due = wasDue
  })
}

export function enqueue(i: Item | Saved) {
  change('Added to queue', [...queued(), i])
  if (filming()) due = true
}
export const unqueue = (i: Item | Saved) => change('Removed from queue', queued().filter(q => q.id !== i.id))
export const clearQueue = () => change('Queue cleared', [])

/** Moves one to another place in the queue. */
export function reorder(id: number, to: number) {
  const i = queued().find(q => q.id === id)
  if (!i) return
  const queue = queued().filter(q => q !== i)
  queue.splice(Math.max(0, to), 0, i)
  setQueue(queue)
}

/** Plays a post at once. What it interrupts comes right after it. */
export function playNow(i: Item | Saved) {
  if (sound.item && sound.item.id !== i.id && !idle()) sound.queue = [sound.item, ...sound.queue]
  toggle(i)
}

/** Makes way for a video. What was playing waits, and so does what comes after it. */
export function giveWay() {
  if (!sound.item) return
  due ||= sound.playing
  if (!idle()) {
    sound.playing = false
    el!.pause()
    return changed()
  }
  setQueue(sound.queue, true) // it was heard to its end, so what's next takes its place
}

/** A video is over. What it interrupted goes on, unless it's `quietly`. */
export function goOn(quietly = false) {
  if (due && !quietly && sound.item) {
    toggle()
    feed() // if the rest couldn't come meanwhile, this finds out
  }
  due = false
}

/** Goes on to the next one that can be played, and says if there was one. */
function advance(): boolean {
  const n = sound.queue.findIndex(i => (audible(i) ? navigator.onLine : speakable(i) || !!upNext(i.id)?.done))
  if (n < 0) return false
  const i = sound.queue[n]
  sound.queue = sound.queue.slice(n)
  toggle(i)
  return true
}

/** What a post is being read aloud from, if it's the one that plays. */
export const aloudFrom = (i: Item) => (sound.item?.id === i.id ? said : undefined)

/** Goes a sentence back or on, or some seconds where there are none. */
export function skip(way: -1 | 1) {
  if (film.away) return // it isn't what plays
  if (!said) return seek(sound.at + (way < 0 ? -15 : 30))
  const n = said.sentence(sound.at), here = said.starts[n]
  const to = way < 0 && here && sound.at - here.at > 2 ? here : said.starts[n + way] // well into one, back is to its start
  if (to) seek(to.at)
}

export function seek(to: number, i: Item | null = sound.item) {
  if (!i) return
  if (sound.item?.id === i.id) {
    sound.ahead = null
    move(to)
    feed()
  } else heard.set(i.id, [to, heard.get(i.id)?.[1] ?? 0])
  changed()
}

function move(to: number) {
  sound.at = Math.max(0, Math.min(to, sound.length || to))
  if (el!.readyState) el!.currentTime = base + sound.at
}

/** Goes to a place that the voice hasn't got to yet, once it has. `part` is
 *  about how much of what's still to come is before it. */
export function seekAhead(span: Ahead['span'], find: Ahead['find'], part: number) {
  if (!said) return
  sound.ahead = { span, find, back: sound.ahead?.back ?? sound.at }
  move(said.here + SLACK + said.left * part)
  changed()
}

/** Goes there if it can now. Until then, it's never at what is here already. */
function arrive(s: Speech) {
  if (!sound.ahead) return
  const to = sound.ahead.find() ?? (s.done ? sound.ahead.back : undefined)
  if (to === undefined) return move(Math.max(sound.at, s.here + SLACK))
  sound.ahead = null
  move(to)
}

/** Lets go of what the player was playing from. */
function drop() {
  clearTimeout(hitch)
  said = joined = source = into = given = undefined
  base = 0
  late = false
  quiet()
  URL.revokeObjectURL(address)
}

/** Puts it away, and the queue with it. It starts from there the next time. */
export function stop(undoable = true) {
  const { item, playing, at, queue } = sound, was = said, wasDue = due
  due = false
  keep()
  drop()
  Object.assign(sound, { item: null, playing: false, at: 0, length: 0, ahead: null, queue: [] })
  el!.pause()
  el!.removeAttribute('src')
  el!.load()
  if (was) leave(was)
  relink()
  if (navigator.mediaSession) navigator.mediaSession.metadata = null
  changed()
  if (undoable && queue.length) undo('Queue cleared', () => {
    sound.queue = queue
    start(item!, at)
    if (playing) return toggle()
    if (filming()) due = wasDue
    changed()
  })
}
