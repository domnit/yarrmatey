import { useLayoutEffect, useRef } from 'preact/hooks'
import type { Item, Saved } from '../core/types.ts'
import { picture, pictureAt, readable } from '../core/links.ts'
import { SETTLE, reduced } from './gestures.ts'
import { follow, openLinked } from './Linked.tsx'
import { shareInstead } from './parts.tsx'
import { openPicture } from './Picture.tsx'
import { pref } from './prefs.ts'
import { isVideo, place, watch } from './video.ts'

const notes = new WeakMap<Element, HTMLElement>()

/** Makes the numbers of the footnotes that internal/clean/notes.go found into
 *  buttons. The notes stay out of the page until they're asked for. */
function footnotes(t: DocumentFragment) {
  const all = new Map<string, HTMLElement>()
  for (const note of t.querySelectorAll<HTMLElement>('aside[data-note]')) {
    note.remove()
    all.set(note.dataset.note!, note)
  }
  for (const sup of [t, ...all.values()].flatMap(x => [...x.querySelectorAll<HTMLElement>('sup[data-note]')])) {
    const note = all.get(sup.dataset.note!)
    if (!note) continue // too long a post was cut before it
    const b = document.createElement('button')
    b.type = 'button'
    b.className = 'mark'
    b.textContent = sup.textContent
    b.ariaLabel = 'Note ' + sup.textContent
    b.ariaExpanded = 'false'
    notes.set(b, note)
    sup.replaceWith(b)
  }
}

/** Opens a note under the line its number is on, or puts it away. */
function unfold(b: HTMLElement) {
  const open = b.ariaExpanded !== 'true'
  let fold = b.nextElementSibling as HTMLElement | null
  if (!fold?.matches('.fold')) {
    fold = document.createElement('div')
    fold.className = 'fold'
    const says = document.createElement('div')
    says.append(...notes.get(b)!.cloneNode(true).childNodes)
    // A copy's numbers need their notes too.
    const from = notes.get(b)!.querySelectorAll('.mark')
    says.querySelectorAll('.mark').forEach((x, i) => notes.set(x, notes.get(from[i])!))
    fold.append(says)
    b.after(fold)
  }
  const el = fold, was = el.getAnimations().length ? el.offsetHeight : open ? 0 : el.offsetHeight // it can turn back on the way
  for (const a of el.getAnimations()) a.cancel()
  b.ariaExpanded = String(open)
  const done = () => { if (!open) el.remove() }
  if (reduced.matches) return done()
  const to = open ? el.offsetHeight : 0
  el.animate([{ height: was + 'px', opacity: was ? 1 : 0 }, { height: to + 'px', opacity: open ? 1 : 0 }], { duration: SETTLE, easing: 'cubic-bezier(.2,.8,.3,1)' }).onfinish = done
}

/** Whether a tap shows the picture in a link larger, once all of its post shows. */
export const enlarges = (el: Element) => el.matches('a img') && pref('links') !== 'away' && picture(el.closest('a')!.href)

/** Whether there's more to a picture than its post shows. */
const hasMore = (img: HTMLImageElement) => !!img.alt.trim() || img.naturalWidth > img.clientWidth + 1

/** Opens a tapped link here, or else does what tapping a title does. Asking for a new
 *  tab or window still gets one, and only web addresses can be shared. */
function tapped(e: MouseEvent, item?: Item | Saved) {
  const note = (e.target as Element).closest<HTMLElement>('.mark')
  if (note) {
    e.preventDefault()
    return unfold(note)
  }
  const a = (e.target as Element).closest('a')
  if (a?.matches('.video') && !e.ctrlKey && !e.metaKey && !e.shiftKey && !e.altKey) {
    e.preventDefault()
    return watch(a.parentElement!)
  }
  const here = a && pref('links') !== 'away' && !e.ctrlKey && !e.metaKey && !e.shiftKey && !e.altKey
  if (here && picture(a.href)) {
    e.preventDefault()
    const img = a.querySelector('img')
    if (img?.closest('.cut')) return // the rest of it comes first: what it says may give it away
    return openPicture({ src: pictureAt(a.href), link: a.href, words: a.textContent.trim(), alt: img?.alt.trim(), small: img?.naturalWidth ? img.currentSrc : undefined })
  }
  if (here && readable(a.href, !!a.closest('blockquote'), item?.link)) {
    e.preventDefault()
    const words = a.textContent.trim() || a.querySelector('img')?.alt || a.href
    return item ? follow(a.href, words, item) : openLinked(a.href, words)
  }
  if (a) return shareInstead(e, a.textContent.trim() || undefined, a.href)
  const img = e.target as HTMLImageElement
  if (!img.matches('img') || !hasMore(img) || img.closest('.cut')) return
  e.preventDefault()
  openPicture({ src: img.currentSrc || img.src, alt: img.alt.trim() })
}

/** A picture is pressed as a button is. */
function pressed(e: KeyboardEvent) {
  if (!(e.target as Element).matches('img') || (e.key !== 'Enter' && e.key !== ' ')) return
  e.preventDefault()
  ;(e.target as HTMLElement).click()
}

/** The only place feed HTML enters the page. The server has cleaned it. Without
 *  a post for them to be in, videos stay links. */
export function Html({ html, item, class: c }: { html: string; item?: Item | Saved; class?: string }) {
  const ref = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    const t = document.createElement('template')
    t.innerHTML = html
    const videos: HTMLElement[] = []
    for (const a of t.content.querySelectorAll('a')) {
      a.target = '_blank'
      a.rel = 'noopener noreferrer'
      if (!item || !isVideo(a)) continue
      a.className = 'video'
      const spot = document.createElement('span') // keeps its room, whichever of the picture and the player is there
      spot.className = 'spot'
      a.replaceWith(spot)
      spot.append(a)
      videos.push(spot)
    }
    for (const img of t.content.querySelectorAll('img')) {
      img.loading = 'lazy'
      img.decoding = 'async'
      img.referrerPolicy = 'no-referrer'
      if (!img.closest('a')) img.addEventListener('load', () => {
        if (!hasMore(img)) return
        img.role = 'button'
        const post = img.closest('article')
        img.tabIndex = post?.hasAttribute('tabindex') && !post.matches('.cur') ? -1 : 0
      })
      img.addEventListener('error', () => {
        const alt = document.createElement('span')
        alt.className = 'alt'
        alt.textContent = img.alt || 'Image unavailable'
        img.replaceWith(alt)
      })
    }
    for (const table of t.content.querySelectorAll('table')) {
      const box = document.createElement('div')
      box.className = 'wide'
      table.replaceWith(box)
      box.append(table)
    }
    footnotes(t.content)
    ref.current!.replaceChildren(t.content)
    const gone = videos.map((el, n) => place(el, { item: item!, n }))
    return () => { for (const f of gone) f() }
  }, [html])
  return <div ref={ref} class={'html ' + (c ?? '')} onClick={e => tapped(e, item)} onKeyDown={pressed} />
}
