import { useLayoutEffect, useRef } from 'preact/hooks'
import { SETTLE, reduced } from './gestures.ts'
import { canShare, share } from './parts.tsx'
import { pref } from './prefs.ts'

const page = /^https:\/\/www\.youtube\.com\/watch\?v=([\w-]{11})(?:&t=(\d+)s)?$/

/** Whether a link is only a video's picture. That's what
 *  internal/clean/embed.go makes of a YouTube player. */
function isVideo(a: HTMLAnchorElement) {
  const id = a.href.match(page)?.[1], img = a.childNodes.length === 1 && a.firstElementChild
  return !!id && img instanceof HTMLImageElement && img.src.startsWith(`https://i.ytimg.com/vi/${id}/`)
}

/** Puts YouTube's player where the picture was. It's the only thing here that
 *  isn't the app's own, so it's made from an id alone and kept in a box. It
 *  won't play without knowing which site it's on, and that's all it's told. */
function play(a: HTMLAnchorElement) {
  const [, id, start = '0'] = a.href.match(page)!
  const f = document.createElement('iframe')
  f.className = 'video'
  f.title = a.querySelector('img')?.alt ?? a.textContent
  f.referrerPolicy = 'strict-origin'
  f.setAttribute('sandbox', 'allow-scripts allow-same-origin allow-presentation allow-popups allow-popups-to-escape-sandbox')
  f.allow = 'autoplay; encrypted-media; fullscreen; picture-in-picture'
  f.src = `https://www.youtube-nocookie.com/embed/${id}?autoplay=1&playsinline=1&rel=0&start=${start}`
  a.replaceWith(f)
  f.focus({ preventScroll: true })
}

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

/** Shares a tapped link, if that's what tapping a title does. Asking for a new
 *  tab or window still gets one, and only web addresses can be shared. */
function tapped(e: MouseEvent) {
  const note = (e.target as Element).closest<HTMLElement>('.mark')
  if (note) {
    e.preventDefault()
    return unfold(note)
  }
  const a = (e.target as Element).closest('a')
  if (a?.matches('.video') && !e.ctrlKey && !e.metaKey && !e.shiftKey && !e.altKey) {
    e.preventDefault()
    return play(a)
  }
  if (!a || !/^https?:/.test(a.href) || e.ctrlKey || e.metaKey || e.shiftKey || e.altKey) return
  if (pref('openIn') !== 'share' || !canShare) return
  e.preventDefault()
  void share({ title: a.textContent.trim() || undefined, link: a.href })
}

/** The only place feed HTML enters the page. The server has cleaned it. */
export function Html({ html, class: c }: { html: string; class?: string }) {
  const ref = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    const t = document.createElement('template')
    t.innerHTML = html
    for (const a of t.content.querySelectorAll('a')) {
      a.target = '_blank'
      a.rel = 'noopener noreferrer'
      if (isVideo(a)) a.className = 'video'
    }
    for (const img of t.content.querySelectorAll('img')) {
      img.loading = 'lazy'
      img.decoding = 'async'
      img.referrerPolicy = 'no-referrer'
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
  }, [html])
  return <div ref={ref} class={'html ' + (c ?? '')} onClick={tapped} />
}
