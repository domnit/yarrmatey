import { useLayoutEffect, useRef } from 'preact/hooks'
import { canShare, share } from './parts.tsx'
import { pref } from './prefs.ts'

/** The video a link is of, if its picture is all the link holds. That's what
 *  internal/clean/embed.go makes of a YouTube player. */
function videoOf(a: HTMLAnchorElement): { id: string; start: string } | undefined {
  const [, id, start = '0'] = a.href.match(/^https:\/\/www\.youtube\.com\/watch\?v=([\w-]{11})(?:&t=(\d+)s)?$/) ?? []
  const img = a.childNodes.length === 1 && a.firstElementChild
  return id && img instanceof HTMLImageElement && img.src.startsWith(`https://i.ytimg.com/vi/${id}/`) ? { id, start } : undefined
}

/** Puts YouTube's player where the picture was. It's the only thing here that
 *  isn't the app's own, so it's made from an id alone and kept in a box. It
 *  won't play without knowing which site it's on, and that's all it's told. */
function play(a: HTMLAnchorElement) {
  const { id, start } = videoOf(a)!
  const f = document.createElement('iframe')
  f.className = 'video'
  f.title = a.querySelector('img')!.alt
  f.referrerPolicy = 'strict-origin'
  f.setAttribute('sandbox', 'allow-scripts allow-same-origin allow-presentation allow-popups allow-popups-to-escape-sandbox')
  f.allow = 'autoplay; encrypted-media; fullscreen; picture-in-picture'
  f.src = `https://www.youtube-nocookie.com/embed/${id}?autoplay=1&playsinline=1&start=${start}`
  a.replaceWith(f)
  f.focus({ preventScroll: true })
}

/** Shares a tapped link, if that's what tapping a title does. Asking for a new
 *  tab or window still gets one, and only web addresses can be shared. */
function tapped(e: MouseEvent) {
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
      if (videoOf(a)) a.className = 'video'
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
    ref.current!.replaceChildren(t.content)
  }, [html])
  return <div ref={ref} class={'html ' + (c ?? '')} onClick={tapped} />
}
