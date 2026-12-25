// The video that's playing. It's in its post while it shows there, and in the
// bar under everything once it doesn't. It never starts over on the way: the
// player itself is moved. Where a browser can't do that, it ends with its post.
import type { Item, Saved } from '../core/types.ts'
import { changed, sound, stop } from './audio.ts'
import { settled } from './gestures.ts'

const PLAYER = 'https://www.youtube-nocookie.com'
const page = /^https:\/\/www\.youtube\.com\/watch\?v=([\w-]{11})(?:&t=(\d+)s)?$/
const movable = 'moveBefore' in Element.prototype

/** `away` is whether the bar has it, and `from` where it was just before. */
export const film = { item: null as Item | Saved | null, playing: false, at: 0, length: 0, away: false, from: undefined as DOMRect | undefined }
/** The bar's place for it. */
export const holder = { current: null as HTMLDivElement | null }

/** Which video a place is for: the nth of a post. */
interface Which { item: Item | Saved; n: number }
const spots = new Map<HTMLElement, Which>() // every place on a screen
const seen = new Map<Element, number>() // how much of those for this video shows
let frame: HTMLIFrameElement | null = null, n = 0, wanted = false

const same = (w: Which) => film.item?.id === w.item.id && n === w.n
const covered = (el: Element) => !!el.closest('.leaving, .under')
const eye = new IntersectionObserver(all => {
  for (const e of all) seen.set(e.target, e.intersectionRatio)
  look()
}, { threshold: [0, .5] })
// Filling the display turns the page beneath it, so what shows is asked afresh.
document.addEventListener('fullscreenchange', () => {
  if (!document.fullscreenElement) for (const [el, w] of spots) if (same(w)) { eye.unobserve(el); eye.observe(el) }
})

/** Whether a link is only a video's picture. That's what
 *  internal/clean/embed.go makes of a YouTube player. */
export function isVideo(a: HTMLAnchorElement) {
  const id = a.href.match(page)?.[1], img = a.childNodes.length === 1 && a.firstElementChild
  return !!id && img instanceof HTMLImageElement && img.src.startsWith(`https://i.ytimg.com/vi/${id}/`)
}

/** Has a place known while it's on a screen. What it returns ends that. */
export function place(el: HTMLElement, w: Which) {
  spots.set(el, w)
  if (same(w)) {
    eye.observe(el)
    if (wanted) requestAnimationFrame(() => goTo(el))
  }
  return () => {
    if (frame?.parentElement === el) {
      if (film.playing && movable) leave()
      else close()
    }
    spots.delete(el)
    seen.delete(el)
    eye.unobserve(el)
  }
}

/** Puts YouTube's player where the picture was, or brings it back there. It's
 *  the only thing here that isn't the app's own, so it's made from an id alone
 *  and kept in a box. It won't play without knowing which site it's on, and
 *  that's all it's told. What it says is only ever how it's going. */
export function watch(el: HTMLElement) {
  const w = spots.get(el)!, a = el.querySelector('a')!
  if (film.away && same(w)) return home(el)
  close()
  if (sound.item) stop()
  const [, id, start = '0'] = a.href.match(page)!
  const f = frame = document.createElement('iframe')
  f.className = 'video'
  f.title = a.querySelector('img')?.alt ?? a.textContent
  f.referrerPolicy = 'strict-origin'
  f.setAttribute('sandbox', 'allow-scripts allow-same-origin allow-presentation allow-popups allow-popups-to-escape-sandbox')
  f.allow = 'autoplay; encrypted-media; fullscreen; picture-in-picture'
  f.src = `${PLAYER}/embed/${id}?autoplay=1&playsinline=1&rel=0&start=${start}&enablejsapi=1`
  n = w.n
  Object.assign(film, { item: w.item, playing: false, at: Number(start), length: 0, away: false })
  // It says nothing until it's asked, and may not hear that at first.
  f.onload = () => {
    let left = 40
    const asking = setInterval(() => (frame === f && !film.length && left-- ? say({ event: 'listening' }) : clearInterval(asking)), 250)
    say({ event: 'listening' })
  }
  el.append(f)
  for (const [x, w] of spots) if (same(w)) eye.observe(x)
  f.focus({ preventScroll: true })
}

const say = (what: object) => frame?.contentWindow?.postMessage(JSON.stringify(what), PLAYER)

addEventListener('message', e => {
  if (!frame || e.source !== frame.contentWindow || e.origin !== PLAYER) return
  let i: any
  try { i = JSON.parse(e.data).info } catch { return }
  if (typeof i !== 'object' || !i) return
  const at = i.progressState?.current ?? i.currentTime, length = i.progressState?.duration ?? i.duration
  if (Number.isFinite(at)) film.at = at
  if (Number.isFinite(length)) film.length = length
  if (Number.isFinite(i.playerState)) {
    if (i.playerState === 0 && film.away) return putAway() // it's over
    film.playing = i.playerState === 1 || i.playerState === 3 // 3 is waiting for more of it
    look()
  }
  if (film.away) changed()
})

/** Moves it to where it should be. Runs whenever what shows changes. */
export function look() {
  if (!film.item || !movable || document.fullscreenElement) return
  if (film.away) {
    for (const [el, w] of spots) if (same(w) && !covered(el) && (seen.get(el) ?? 0) >= .5) return home(el)
  } else if (film.playing) {
    const el = frame!.parentElement!
    if (covered(el) || seen.get(el) === 0) leave()
  }
}

function leave() {
  const el = frame!.parentElement!, b = frame!.getBoundingClientRect(), focused = document.activeElement === frame
  film.from = b.width && b.bottom > 0 && b.top < innerHeight ? b : undefined
  film.away = true
  holder.current!.moveBefore(frame!, null)
  if (focused) el.querySelector('a')!.focus({ preventScroll: true })
  changed()
}

function home(el: HTMLElement) {
  film.away = wanted = false
  el.moveBefore(frame!, null)
  frame!.tabIndex = el.querySelector('a')!.tabIndex
  changed()
}

export function toggleFilm() {
  film.playing = !film.playing // at once, whatever the player does
  say({ event: 'command', func: film.playing ? 'playVideo' : 'pauseVideo', args: [] })
  changed()
}

/** Ends it. The picture is there to start it again. */
export function close() {
  if (film.item) end(f => f.remove())
}
/** Ends it from the bar, which takes it along as it goes. */
export const putAway = () => end(f => settled(() => f.remove()))

function end(gone: (f: HTMLIFrameElement) => void) {
  say({ event: 'command', func: 'pauseVideo', args: [] })
  const f = frame!
  frame = null
  wanted = false
  Object.assign(film, { item: null, playing: false, at: 0, length: 0, away: false, from: undefined })
  eye.disconnect()
  seen.clear()
  gone(f)
  changed()
}

const goTo = (el: HTMLElement) => el.scrollIntoView({ block: 'center' })

/** Goes to its place in a post, or once there's one, wherever that is. */
export function goToFilm(post?: HTMLElement | null) {
  const el = post && [...spots].find(([el, w]) => same(w) && post.contains(el))?.[0]
  wanted = !el
  if (el) goTo(el)
  return !!el
}
