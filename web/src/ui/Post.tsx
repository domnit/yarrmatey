import type { ComponentChildren } from 'preact'
import { memo } from 'preact/compat'
import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks'
import { ago } from '../core/format.ts'
import type { Item, Saved } from '../core/types.ts'
import { slideFrom, spots } from './gestures.ts'
import { Html } from './Html.tsx'
import { Icon, IconButton, canShare, openOriginal, share } from './parts.tsx'
import { usePref } from './prefs.ts'
import { engine } from './store.ts'

const SHORT = 600 // characters; the server counts them

function Attachment({ item }: { item: Item }) {
  const src = item.attachUrl!.replace(/^http:/, 'https:')
  const type = item.attachType ?? ''
  if (type.startsWith('audio/')) return <audio controls preload="none" src={src} />
  if (type.startsWith('video/')) return <video controls preload="none" src={src} />
  return <p><a href={item.attachUrl} target="_blank" rel="noopener noreferrer">Open attachment</a></p>
}

function Thumb({ src }: { src: string }) {
  const [ok, set] = useState(true)
  return <span class="thumb">{ok && <img src={src} alt="" width="72" height="72" loading="lazy" decoding="async" referrerpolicy="no-referrer" onError={() => set(false)} />}</span>
}

/** Holding a picture or a link is for the browser, whose menu shows a
 *  picture's description. */
export const browsersOwn = (el: Element) => !!el.closest('img, audio, video, .html a')

export interface PostProps {
  item: Item | Saved
  unread?: boolean
  saved?: boolean
  /** Where it's from, when the list doesn't say. */
  from?: string
  /** Starts open, because this is the one that was asked for. */
  start?: boolean
  /** It only ever shows how it begins here, and opens somewhere else. */
  onOpen?: (item: Item) => void
  /** It's the whole screen, so it's open and stays open. */
  alone?: boolean
  hint: ComponentChildren
  /** Runs when the text opens (true) or closes, and when the original opens. */
  onRead?: (item: Item, inline: boolean) => void
  onMenu: (item: Item) => void
}

/** One post in a list. Short ones show in full. Long ones show how they begin
 *  and open in place when that's tapped. The title opens the original. */
export const Post = memo(function Post({ item, unread, saved, from, start = false, onOpen, alone, hint, onRead, onMenu }: PostProps) {
  const short = !onOpen && item.html !== undefined && item.textLen !== undefined && item.textLen < SHORT
  const [open, setOpen] = useState(start || !!alone)
  const shares = usePref('openIn')[0] === 'share' && canShare // what tapping the title does
  const [html, setHtml] = useState<string | null | undefined>(item.html)
  const [cut, setCut] = useState(false)
  const root = useRef<HTMLElement>(null)
  const clip = useRef<HTMLDivElement>(null)
  const from0 = useRef<Map<Element, number> | null>(null)

  useEffect(() => {
    if (open && html === undefined) void engine.body(item.feed, item.id).catch(() => null).then(setHtml)
  }, [])

  // Pictures can make even a short post tall, whenever they arrive.
  useLayoutEffect(() => {
    if (!short || open) return
    const el = clip.current!
    const look = new ResizeObserver(() => setCut(el.scrollHeight > el.clientHeight + 4))
    look.observe(el.firstElementChild!)
    return () => look.disconnect()
  }, [short, open])

  // The posts below move to make room rather than jumping.
  useLayoutEffect(() => {
    if (from0.current) slideFrom(from0.current)
    from0.current = null
  }, [open])

  const turn = async (to: boolean) => {
    if (alone) return
    if (onOpen) return onOpen(item)
    if (to && html === undefined) setHtml(await engine.body(item.feed, item.id).catch(() => null))
    const el = root.current
    if (!el) return
    from0.current = spots(el.nextElementSibling)
    setOpen(to)
    onRead?.(item, true)
    const list = el.closest<HTMLElement>('.scroll')
    if (!to && list) requestAnimationFrame(() => { if (el.offsetTop < list.scrollTop) list.scrollTop = el.offsetTop - 8 })
  }
  const original = () => {
    if (!item.link) return void turn(!open)
    onRead?.(item, false)
    if (shares) void share(item)
    else openOriginal(item.link)
  }
  const longer = !short || cut
  const tap = (e: MouseEvent) => {
    if ((e.target as HTMLElement).closest('a, button, audio, video') || open || !longer) return
    void turn(true)
  }
  // With no "Show more" to press, the text itself is the button.
  const opens = onOpen && { role: 'button' as const, tabIndex: 0, onKeyDown: (e: KeyboardEvent) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onOpen(item) } } }
  const name = item.title || item.excerpt?.slice(0, 80) || 'Untitled'
  return (
    <article ref={root} class={'swipe' + (unread ? ' unread' : '') + (open ? (html === undefined ? ' open waiting' : ' open') : longer ? ' longer' : '')} data-item={item.id}>
      {hint}
      <div class="post" onClick={tap}>
        <div class="text">
          <h3><button type="button" class="plain" onClick={original}>{name}{item.link && <Icon name={shares ? 'share' : 'open'} />}</button></h3>
          <p class="meta">{from && <span>{from}</span>}<time>{ago(item.published ?? 0)}</time>{item.author && <span>{item.author}</span>}{saved && <span>Saved</span>}{item.attachUrl && <span>Attachment</span>}</p>
          {!short && !open && item.excerpt && (item.title || item.excerpt.length > 80) && <p class="excerpt" {...opens}>{item.excerpt}</p>}
        </div>
        {item.thumbnail && !short && !open && <Thumb src={item.thumbnail} />}
        <IconButton icon="more" label={`Options for ${item.title || 'this post'}`} onClick={() => onMenu(item)} />
        {(short || open) && (
          <div class="body">
            {item.attachUrl && <Attachment item={item} />}
            <div class={'clip' + (cut && !open ? ' cut' : '')} ref={clip}>
              {html ? <Html html={html} /> : html === null ? <p class="quiet">The full text isn’t on this device. Connect to load it.</p> : <p>{item.excerpt}</p>}
            </div>
          </div>
        )}
        {(longer || open) && !alone && !onOpen && (
          <div class="ends">
            <button type="button" class="more" aria-expanded={open} onClick={() => void turn(!open)}>{open ? 'Show less' : 'Show more'}<Icon name="down" /></button>
          </div>
        )}
      </div>
    </article>
  )
})
