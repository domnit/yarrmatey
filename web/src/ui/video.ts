// The video that's playing. It's in its post while it shows there, and in the
// bar under everything once it doesn't. It never starts over on the way: the
// player itself is moved. Where a browser can't do that, it ends with its post.
import { remembered } from '../core/places.ts'
import type { Item, Saved } from '../core/types.ts'
import { changed, giveWay, goOn, sound } from './audio.ts'
import { settled } from './gestures.ts'

/** What a player says: how far it is, how long it is, and whether it plays. */
interface Said { at?: unknown; length?: unknown; on?: boolean | 'over' }
interface Site {
  origin: string
  /** The page of a video, which internal/clean/embed.go links to. */
  page: RegExp
  /** `at` is where it was left, in seconds, or 0. */
  src: (id: string, more: string | undefined, at: number) => string
  /** Has it say how it's going. */
  ask: object[]
  play: object
  pause: object
  hear: (m: any) => Said
}

const command = (func: string) => ({ event: 'command', func, args: [] })
const youtube: Site = {
  origin: 'https://www.youtube-nocookie.com',
  page: /^https:\/\/www\.youtube\.com\/watch\?v=([\w-]{11})(?:&t=(\d+)s)?$/,
  src: (id, start = '0', at) => `/embed/${id}?autoplay=1&playsinline=1&rel=0&start=${at || start}&enablejsapi=1`,
  ask: [{ event: 'listening' }],
  play: command('playVideo'),
  pause: command('pauseVideo'),
  hear: ({ info: i }) => ({
    at: i?.progressState?.current ?? i?.currentTime, length: i?.progressState?.duration ?? i?.duration,
    on: i?.playerState === undefined ? undefined : i.playerState === 0 ? 'over' : i.playerState === 1 || i.playerState === 3, // 3 is waiting for more of it
  }),
}
const vimeo: Site = {
  origin: 'https://player.vimeo.com',
  page: /^https:\/\/vimeo\.com\/(\d{1,12})(?:\/([0-9a-f]{6,20}))?$/,
  src: (id, hash, at) => `/video/${id}?${hash ? `h=${hash}&` : ''}autoplay=1&playsinline=1&dnt=1${at ? `#t=${at}s` : ''}`,
  ask: [...['play', 'pause', 'ended', 'timeupdate'].map(value => ({ method: 'addEventListener', value })), { method: 'getPaused' }, { method: 'getDuration' }],
  play: { method: 'play' },
  pause: { method: 'pause' },
  hear: ({ event, data, method, value }) => ({
    at: data?.seconds, length: method === 'getDuration' ? value : data?.duration,
    on: event === 'ended' ? 'over' : event === 'play' ? true : event === 'pause' ? false : method === 'getPaused' && typeof value === 'boolean' ? !value : undefined,
  }),
}
const movable = 'moveBefore' in Element.prototype

/** `away` is whether the bar has it, and `from` where it was just before. */
export const film = { item: null as Item | Saved | null, playing: false, at: 0, length: 0, away: false, from: undefined as DOMRect | undefined }
/** The bar's place for it. */
export const holder = { current: null as HTMLDivElement | null }

/** Which video a place is for: the nth of a post. */
interface Which { item: Item | Saved; n: number }
const spots = new Map<HTMLElement, Which>() // every place on a screen
const seen = new Map<Element, number>() // how much of those for this video shows
const left = remembered<number, string>('watched') // where, by its id
let site = youtube, id = '', frame: HTMLIFrameElement | null = null, n = 0, wanted = false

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

/** Whether a link stands for a video. Of a YouTube player,
 *  internal/clean/embed.go makes a picture, and of Vimeo's a marked link. */
export function isVideo(a: HTMLAnchorElement) {
  if (a.dataset.video === 'vimeo') return vimeo.page.test(a.href)
  const id = a.href.match(youtube.page)?.[1], img = a.childNodes.length === 1 && a.firstElementChild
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
      const on = film.playing
      if (on && movable) leave()
      else {
        close()
        goOn(!on)
      }
    }
    spots.delete(el)
    seen.delete(el)
    eye.unobserve(el)
  }
}

/** Puts a player where its link was, or brings it back there. Players are the
 *  only things here that aren't the app's own, so one's made from an id alone
 *  and kept in a box. It won't play without knowing which site it's on, and
 *  that's all it's told. What it says is only ever how it's going. */
export function watch(el: HTMLElement) {
  const w = spots.get(el)!, a = el.querySelector('a')!
  if (film.away && same(w)) return home(el)
  close()
  giveWay()
  site = a.dataset.video ? vimeo : youtube
  const [, which, more] = a.href.match(site.page)!
  id = which
  const f = frame = document.createElement('iframe')
  f.className = 'video'
  f.title = a.querySelector('img')?.alt ?? a.textContent
  f.referrerPolicy = 'strict-origin'
  f.setAttribute('sandbox', 'allow-scripts allow-same-origin allow-presentation allow-popups allow-popups-to-escape-sandbox')
  f.allow = 'autoplay; encrypted-media; fullscreen; picture-in-picture'
  f.src = site.origin + site.src(id, more, left.get(id) ?? 0)
  n = w.n
  Object.assign(film, { item: w.item, playing: false, at: 0, length: 0, away: false })
  // It says nothing until it's asked, and may not hear that at first.
  f.onload = () => {
    let tries = 40
    const ask = () => { for (const m of site.ask) say(m) }
    const asking = setInterval(() => (frame === f && !film.length && tries-- ? ask() : clearInterval(asking)), 250)
    ask()
  }
  el.append(f)
  for (const [x, w] of spots) if (same(w)) eye.observe(x)
  f.focus({ preventScroll: true })
}

const say = (what: object) => frame?.contentWindow?.postMessage(site === youtube ? JSON.stringify(what) : what, site.origin)

addEventListener('message', e => {
  if (!frame || e.source !== frame.contentWindow || e.origin !== site.origin) return
  let m = e.data
  if (typeof m === 'string') try { m = JSON.parse(m) } catch { return }
  if (typeof m !== 'object' || !m) return
  const { at, length, on } = site.hear(m)
  if (Number.isFinite(at)) film.at = at as number
  if (Number.isFinite(length)) film.length = length as number
  if (on !== undefined) {
    if (on === 'over' && film.away) {
      film.at = 0
      left.delete(id)
      return putAway()
    }
    film.playing = on === true
    if (on === 'over') {
      left.delete(id)
      film.at = 0
      goOn()
    }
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
  say(film.playing ? site.play : site.pause)
  changed()
}

/** Ends it. The picture is there to start it again. */
export function close() {
  if (film.item) end(f => f.remove())
}
/** Ends it from the bar, which takes it along as it goes, unless something else
 *  is to be there. */
export function putAway() {
  end(f => (sound.item ? f.remove() : settled(() => f.remove())))
  goOn()
}

/** Remembers where it is, so that the next time it goes on from there. */
function keep() {
  if (!film.item || film.at < 1) return
  if (film.length && film.at > film.length - 1) left.delete(id)
  else left.set(id, Math.floor(film.at))
}
addEventListener('pagehide', keep)

function end(gone: (f: HTMLIFrameElement) => void) {
  say(site.pause)
  keep()
  const f = frame!, spot = document.activeElement === f && f.parentElement
  frame = null
  wanted = false
  Object.assign(film, { item: null, playing: false, at: 0, length: 0, away: false, from: undefined })
  eye.disconnect()
  seen.clear()
  gone(f)
  if (spot) spot.querySelector('a')?.focus({ preventScroll: true })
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
