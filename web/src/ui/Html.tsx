import { useLayoutEffect, useRef } from 'preact/hooks'
import { canShare, share } from './parts.tsx'
import { pref } from './prefs.ts'

/** Shares a tapped link, if that's what tapping a title does. Asking for a new
 *  tab or window still gets one, and only web addresses can be shared. */
function tapped(e: MouseEvent) {
  const a = (e.target as Element).closest('a')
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
