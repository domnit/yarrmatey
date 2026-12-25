// What's playing. It belongs to no screen, so it goes on when its post closes.
import { useEffect, useReducer } from 'preact/hooks'
import { remembered } from '../core/places.ts'
import { nameOf, type Item, type Saved } from '../core/types.ts'
import { showBar } from './parts.tsx'
import { pref, setPref } from './prefs.ts'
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

/** How far a post was heard, and how long it is, or 0 until that's known. */
export const heardOf = (i: Item): [number, number] => (sound.item?.id === i.id ? [sound.at, sound.length] : heard.get(i.id) ?? [0, 0])

export const speed = () => Number(pref('speed')) || 1
export function faster() {
  setPref('speed', String(SPEEDS[(SPEEDS.indexOf(speed()) + 1) % SPEEDS.length]))
  if (el) el.playbackRate = speed()
  changed()
}

let el: HTMLAudioElement | undefined
let kept = 0 // where it was when that was last stored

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
    sound.length = Number.isFinite(a.duration) ? a.duration : 0 // a live one has no end
    if (sound.at && sound.at < sound.length) a.currentTime = sound.at
    a.playbackRate = speed()
    tell()
  })
  on('timeupdate', () => {
    if (!a.readyState || a.seeking) return
    sound.at = a.currentTime
    if (Math.abs(sound.at - kept) > 5) keep()
  })
  on('seeked', () => { sound.at = a.currentTime; keep(); tell() })
  on('play', () => { sound.playing = true })
  on('pause', () => { sound.playing = false; keep() })
  on('ended', () => { const { id } = sound.item!; clear(); heard.delete(id) })
  on('error', () => { stop(); showBar({ text: navigator.onLine ? 'This can’t be played' : 'You’re offline, so this can’t be played' }) })
  addEventListener('pagehide', keep)
  const m = navigator.mediaSession
  if (m) for (const [what, f] of [
    ['play', () => { if (!sound.playing) toggle() }], ['pause', () => { if (sound.playing) toggle() }], ['stop', stop],
    ['seekbackward', d => seek(sound.at - (d.seekOffset ?? 15))], ['seekforward', d => seek(sound.at + (d.seekOffset ?? 30))],
    ['seekto', d => seek(d.seekTime ?? sound.at)],
  ] as [MediaSessionAction, MediaSessionActionHandler][]) try { m.setActionHandler(what, f) } catch { /* not in this browser */ }
  return a
}

/** Tells the lock screen how far it is. */
function tell() {
  if (sound.length) navigator.mediaSession?.setPositionState?.({ duration: sound.length, position: Math.min(sound.at, sound.length), playbackRate: speed() })
}

/** Plays or pauses a post, or without one, whatever was playing. */
export function toggle(i: Item | Saved | null = sound.item) {
  if (!i) return
  const a = player()
  if (sound.item?.id !== i.id) {
    if (sound.item) stop()
    const [at, length] = heard.get(i.id) ?? [0, 0]
    Object.assign(sound, { item: i, at, length })
    kept = at
    a.src = i.attachUrl!.replace(/^http:/, 'https:')
    if (navigator.mediaSession) {
      const art = i.thumbnail || state.feeds.get(i.feed)?.icon
      navigator.mediaSession.metadata = new MediaMetadata({ title: i.title || i.excerpt || '', artist: sourceOf(i), artwork: art ? [{ src: art }] : [] })
    }
  }
  if (!sound.playing) {
    close() // only one thing plays
    sound.playing = true // at once, whatever the network does
    void a.play().catch(() => {}) // what's wrong is said by 'error'
  } else a.pause()
  changed()
}

export function seek(to: number, i: Item | null = sound.item) {
  if (!i) return
  if (sound.item?.id === i.id) {
    sound.at = Math.max(0, Math.min(to, sound.length || to))
    if (el!.readyState) el!.currentTime = sound.at
  } else heard.set(i.id, [to, heard.get(i.id)?.[1] ?? 0])
  changed()
}

function clear() {
  Object.assign(sound, { item: null, playing: false, at: 0, length: 0 })
  el!.pause()
  el!.removeAttribute('src')
  el!.load()
  if (navigator.mediaSession) navigator.mediaSession.metadata = null
}

/** Puts it away. It starts from there the next time. */
export function stop() {
  keep()
  clear()
  changed()
}
