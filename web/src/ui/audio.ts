// What's playing. It belongs to no screen, so it goes on when its post closes.
import { useEffect, useReducer } from 'preact/hooks'
import { remembered } from '../core/places.ts'
import type { Speech } from '../core/speech.ts'
import { nameOf, type Item, type Saved } from '../core/types.ts'
import { SETTLE } from './gestures.ts'
import { showBar } from './parts.tsx'
import { pref, setPref } from './prefs.ts'
import { leave, speakable, speech } from './spoken.ts'
import { state } from './store.ts'
import { close } from './video.ts'

const SPEEDS = [1, 1.25, 1.5, 2]
const heard = remembered<[at: number, length: number]>('heard')

export const sound = { item: null as Item | Saved | null, playing: false, at: 0, length: 0 }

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

/** Whether a post has a place to go on from, or is playing. */
export const begun = (i: Item) => sound.item?.id === i.id || !!heard.get(i.id)

/** How far a post was heard, and how long it is, or 0 until that's known. */
export const heardOf = (i: Item): [number, number] => (sound.item?.id === i.id ? [sound.at, sound.length] : heard.get(i.id) ?? [0, 0])

export const speed = () => Number(pref('speed')) || 1
export function faster() {
  setPref('speed', String(SPEEDS[(SPEEDS.indexOf(speed()) + 1) % SPEEDS.length]))
  if (el) el.playbackRate = speed()
  changed()
}

let el: HTMLAudioElement | undefined
let said: Speech | undefined // when it's a post being read aloud
let piece = -1 // the one of it that's in the player, if any is
let address = ''
let late = false // it had nothing to play, when last heard of
let hitch: ReturnType<typeof setTimeout> | undefined
let kept = 0 // where it was when that was last stored

/** Whether it would play, but for what's still on its way. */
export const coming = () => sound.playing && (said ? piece < 0 : late && el!.readyState < 3)

function keep() {
  if (!sound.item || !sound.length) return
  kept = sound.at
  heard.set(sound.item.id, [sound.at, sound.length])
}

function player(): HTMLAudioElement {
  if (el) return el
  const a = el = new Audio()
  a.preload = 'none'
  const on = (type: string, f: () => void) => a.addEventListener(type, () => { if (sound.item) { f(); changed() } })
  on('loadedmetadata', () => {
    a.playbackRate = speed()
    if (said) {
      if (piece >= 0) a.currentTime = sound.at - said.pieces[piece].at
      return tell()
    }
    sound.length = Number.isFinite(a.duration) ? a.duration : 0 // a live one has no end
    if (sound.at && sound.at < sound.length) a.currentTime = sound.at
    tell()
  })
  on('timeupdate', () => {
    if (!a.readyState || a.seeking || (said && piece < 0)) return
    sound.at = where()
    if (Math.abs(sound.at - kept) > 5) keep()
  })
  on('seeked', () => { if (!said || piece >= 0) { sound.at = where(); keep(); tell() } })
  on('play', () => { sound.playing = true })
  // Going to what's already here takes a moment too, which isn't worth showing.
  on('waiting', () => { clearTimeout(hitch); hitch = setTimeout(() => { late = true; changed() }, SETTLE) })
  on('playing', () => { clearTimeout(hitch); late = false })
  on('pause', () => { if (!a.ended) { sound.playing = false; keep() } })
  on('ended', () => {
    if (said) {
      if (piece < 0) return // that was only the silence
      const p = said.pieces[piece]
      sound.at = p.at + p.length
      if (!said.done || said.pieces[piece + 1]) return put()
    }
    const { id } = sound.item!
    clear()
    heard.delete(id)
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

const where = () => el!.currentTime + (said ? said.pieces[piece].at : 0)

/** A moment of silence. A browser only lets something start by itself in a
 *  player that a tap has started, and speech takes a moment to come. */
const silence = () => {
  const b = new DataView(new ArrayBuffer(844)), text = (at: number, s: string) => [...s].forEach((c, i) => b.setUint8(at + i, c.charCodeAt(0)))
  text(0, 'RIFF'); b.setUint32(4, 836, true); text(8, 'WAVEfmt '); b.setUint32(16, 16, true); b.setUint16(20, 1, true); b.setUint16(22, 1, true)
  b.setUint32(24, 8000, true); b.setUint32(28, 16000, true); b.setUint16(32, 2, true); b.setUint16(34, 16, true); text(36, 'data'); b.setUint32(40, 800, true)
  return new Blob([b], { type: 'audio/wav' })
}

function load(b: Blob) {
  URL.revokeObjectURL(address)
  el!.src = address = URL.createObjectURL(b)
  if (sound.playing) void el!.play().catch(() => {})
}

/** Puts in the piece of speech it's at. Until that's here, it waits. */
function put() {
  const n = said!.find(sound.at)
  if (n < 0) {
    if (said!.failed) return fail()
    if (piece < 0) return
    keep()
    piece = -1
    return load(silence())
  }
  piece = n
  load(said!.pieces[n].sound)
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
      piece = -1
      load(silence())
      s.more = () => {
        sound.length = s.length
        if (piece < 0) put()
        tell()
        changed()
      }
      if (s.pieces.length) s.more()
    } else {
      late = true
      a.src = i.attachUrl!.replace(/^http:/, 'https:')
    }
    if (navigator.mediaSession) {
      const art = i.thumbnail || state.feeds.get(i.feed)?.icon
      navigator.mediaSession.metadata = new MediaMetadata({ title: i.title || i.excerpt || '', artist: sourceOf(i), artwork: art ? [{ src: art }] : [] })
    }
  }
  if (!sound.playing) {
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
    sound.at = Math.max(0, Math.min(to, sound.length || to))
    if (said && (piece < 0 || said.find(sound.at) !== piece)) put()
    else if (el!.readyState) el!.currentTime = sound.at - (said ? said.pieces[piece].at : 0)
  } else heard.set(i.id, [to, heard.get(i.id)?.[1] ?? 0])
  changed()
}

function clear() {
  clearTimeout(hitch)
  Object.assign(sound, { item: null, playing: false, at: 0, length: 0 })
  el!.pause()
  el!.removeAttribute('src')
  el!.load()
  if (said) leave(said)
  said = undefined
  URL.revokeObjectURL(address)
  if (navigator.mediaSession) navigator.mediaSession.metadata = null
}

/** Puts it away. It starts from there the next time. */
export function stop() {
  keep()
  clear()
  changed()
}
