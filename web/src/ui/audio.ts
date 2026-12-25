// What's playing. It belongs to no screen, so it goes on when its post closes.
import { useEffect, useReducer } from 'preact/hooks'
import { remembered } from '../core/places.ts'
import type { Piece, Speech } from '../core/speech.ts'
import { nameOf, type Item, type Saved } from '../core/types.ts'
import { WEBM, webm } from '../core/webm.ts'
import { SETTLE } from './gestures.ts'
import { showBar } from './parts.tsx'
import { pref, setPref } from './prefs.ts'
import { leave, speakable, speech } from './spoken.ts'
import { state } from './store.ts'
import { close } from './video.ts'

declare global { interface Window { ManagedMediaSource?: typeof MediaSource } } // what an iPhone has instead

const SLACK = 0.1 // seconds that can be missing where two pieces meet
const AHEAD = 60 // seconds before a piece starts that the player gets it
const SPEEDS = [1, 1.25, 1.5, 2]
const heard = remembered<[at: number, length: number]>('heard')

/** A place in a post that the voice hasn't got to yet. */
interface Ahead {
  span: [from: number, to: number] // about where the sentence is, as Follow.tsx counts
  find: () => number | undefined // when it's said, once that's known
  back: number // where it was before
}

export const sound = { item: null as Item | Saved | null, playing: false, at: 0, length: 0, ahead: null as Ahead | null }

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

export const speed = () => Number(pref('speed')) || 1
export function faster() {
  setPref('speed', String(SPEEDS[(SPEEDS.indexOf(speed()) + 1) % SPEEDS.length]))
  if (el) el.playbackRate = speed()
  tell()
  changed()
}

let el: HTMLAudioElement | undefined
let said: Speech | undefined // when it's a post being read aloud
let source: MediaSource | undefined // what it's played from
let into: SourceBuffer | undefined
let given = -1 // the last piece that went into that
let address = ''
let late = false // it had nothing to play, when last heard of
let hitch: ReturnType<typeof setTimeout> | undefined
let kept = 0 // where it was when that was last stored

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
    if (sound.at && sound.at < sound.length) a.currentTime = sound.at
    tell()
  })
  on('timeupdate', () => {
    if (!a.readyState || a.seeking || (said && said.find(sound.at) < 0)) return
    sound.at = a.currentTime
    feed()
    if (Math.abs(sound.at - kept) > 5) keep()
  })
  on('seeked', () => { sound.at = a.currentTime; keep(); tell() })
  on('play', () => { sound.playing = true })
  // Going to what's already here takes a moment too, which isn't worth showing.
  on('waiting', () => { clearTimeout(hitch); hitch = setTimeout(() => { late = true; changed() }, SETTLE) })
  on('playing', () => { clearTimeout(hitch); late = false; tell() })
  on('pause', () => { if (!a.ended) { sound.playing = false; keep() } })
  on('ended', () => {
    if (said && !said.done) return fail() // the rest can't come
    Object.assign(sound, { playing: false, at: sound.length || a.currentTime })
    keep()
  })
  on('error', fail)
  addEventListener('pagehide', keep)
  const m = navigator.mediaSession
  if (m) for (const [what, f] of [
    ['play', () => { if (!sound.playing) toggle() }], ['pause', () => { if (sound.playing) toggle() }], ['stop', stop],
    ['seekbackward', d => seek(sound.at - (d.seekOffset ?? 15))], ['seekforward', d => seek(sound.at + (d.seekOffset ?? 30))],
    ['seekto', d => seek(d.seekTime ?? sound.at)],
  ] as [MediaSessionAction, MediaSessionActionHandler][]) try { m.setActionHandler(what, f) } catch { /* not in this browser */ }
  return a
}

function fail() {
  stop()
  showBar({ text: navigator.onLine ? 'This can’t be played' : 'You’re offline, so this can’t be played' })
}

/** Whether the player has all of a piece that's still to be heard. */
function has(p: Piece) {
  const slack = Math.min(SLACK, p.length / 4), from = Math.max(p.at, sound.at) + slack, to = p.at + p.length - slack, b = into!.buffered
  for (let i = 0; i < b.length; i++) if (b.start(i) <= from && b.end(i) >= to) return true
  return from >= to
}

/** Sees to it that the player has the piece it's at, and those that are soon to
 *  come. One may not do: once it ran out, it waits for a few seconds' worth. All
 *  of it could be too much, and it drops what it has no room for. `but` is one that it
 *  has just been given, so that one it can't use isn't given again at once. */
function feed(but = -1) {
  if (!said || !into || into.updating) return
  const { pieces, done, failed, length } = said, n = said.find(sound.at)
  if (n < 0) {
    if (failed) fail()
    return // it waits until that's here
  }
  const lacks = [...pieces.keys()].filter(i => i >= n && i !== but && !has(pieces[i]))
  const next = lacks.find(i => pieces[i].at - sound.at < AHEAD)
  try {
    if (next !== undefined) {
      if (source!.readyState === 'open') source!.duration = length // first, since a phone treats what's short as a mere beep
      into.timestampOffset = pieces[next].at
      into.appendBuffer(webm(pieces[next].sound, pieces[next].length))
      given = next
    } else if (!lacks.length && (done || failed) && source!.readyState === 'open') source!.endOfStream()
  } catch { /* no room until more of it was heard */ }
}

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

/** Plays or pauses a post, or without one, whatever was playing. */
export function toggle(i: Item | Saved | null = sound.item) {
  if (!i) return
  const a = player(), aloud = !audible(i)
  if (aloud && sound.item?.id !== i.id && !speakable(i)) return
  if (sound.item?.id !== i.id) {
    if (sound.item) stop()
    const [at, length] = heard.get(i.id) ?? [0, 0]
    Object.assign(sound, { item: i, at, length })
    kept = at
    if (aloud) {
      const s = said = speech(i)
      open()
      s.more = () => {
        sound.length = s.length
        arrive(s)
        feed()
        tell()
        changed()
      }
      if (s.pieces.length) s.more()
    } else {
      late = true
      a.disableRemotePlayback = false
      a.src = i.attachUrl!.replace(/^http:/, 'https:')
    }
    if (navigator.mediaSession) {
      const art = i.thumbnail || state.feeds.get(i.feed)?.icon
      navigator.mediaSession.metadata = new MediaMetadata({ title: i.title || i.excerpt || '', artist: sourceOf(i), artwork: art ? [{ src: art }] : [] })
    }
  }
  if (!sound.playing) {
    if (a.ended) seek(0)
    close() // only one thing plays
    sound.playing = true // at once, whatever the network does
    void a.play().catch(() => {}) // what's wrong is said by 'error'
  } else {
    sound.playing = false
    a.pause()
  }
  changed()
}

/** What a post is being read aloud from, if it's the one that plays. */
export const aloudFrom = (i: Item) => (sound.item?.id === i.id ? said : undefined)

/** Goes a sentence back or on, or some seconds where there are none. */
export function skip(way: -1 | 1) {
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
  if (el!.readyState) el!.currentTime = sound.at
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

function clear() {
  clearTimeout(hitch)
  Object.assign(sound, { item: null, playing: false, at: 0, length: 0, ahead: null })
  el!.pause()
  el!.removeAttribute('src')
  el!.load()
  if (said) leave(said)
  said = source = into = undefined
  late = false
  URL.revokeObjectURL(address)
  if (navigator.mediaSession) navigator.mediaSession.metadata = null
}

/** Puts it away. It starts from there the next time. */
export function stop() {
  keep()
  clear()
  changed()
}
