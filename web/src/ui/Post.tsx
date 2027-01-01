import type { ComponentChildren } from 'preact'
import { memo } from 'preact/compat'
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'preact/hooks'
import { minutes, posted, textLength } from '../core/format.ts'
import { picture, pictureAt } from '../core/links.ts'
import type { Item, Saved } from '../core/types.ts'
import { audible } from './audio.ts'
import { useFold } from './bar.ts'
import { ABOVE } from './current.ts'
import { Follow } from './Follow.tsx'
import { following, scrollTo, slideFrom, spots } from './gestures.ts'
import { enlarges, Html } from './Html.tsx'
import { tip } from './keys.ts'
import { follow } from './Linked.tsx'
import { Kept, Left, ListenButton } from './Listen.tsx'
import { Icon, IconButton, canShare, shareInstead, titleStays } from './parts.tsx'
import { openPicture } from './Picture.tsx'
import { usePref } from './prefs.ts'
import { engine, sourceName } from './store.ts'
import { touch } from './wide.ts'

const SHORT = 600 // characters; the server counts them

function Attachment({ item }: { item: Item }) {
  const src = item.attachUrl!.replace(/^http:/, 'https:')
  const type = item.attachType ?? ''
  if (type.startsWith('video/')) return <video controls preload="none" src={src} />
  return <p><a href={item.attachUrl} target="_blank" rel="noopener noreferrer">Open attachment</a></p>
}

function Thumb({ src }: { src: string }) {
  const [ok, set] = useState(true)
  return <span class="thumb">{ok && <img src={src} alt="" width="72" height="72" loading="lazy" decoding="async" referrerpolicy="no-referrer" onError={() => set(false)} />}</span>
}

export interface PostProps {
  item: Item | Saved
  unread?: boolean
  saved?: boolean
  /** Where it's from, when the list doesn't say. */
  from?: string
  /** Starts open, because this is the one that was asked for. */
  start?: boolean
  /** All of them start open here. One whose text isn't on the device can't. */
  full?: boolean
  /** It only ever shows how it begins here, and opens somewhere else. */
  onOpen?: (item: Item) => void
  /** It's the whole screen, so it's open and stays open. */
  alone?: boolean
  hint: ComponentChildren
  /** Runs when the text opens (true) or closes, and when the original opens. */
  /** Runs when it's opened, here or where it's from. */
  onOpened?: (item: Item) => void
  onMenu: (item: Item) => void
  /** Beside the source list, the buttons are in the margin. */
  desk?: boolean
  /** Whether it's the current one. Only that one is on the way of Tab. */
  cur?: boolean
  onSave?: (item: Item) => void
  onTurn?: (item: Item) => void
  /** Shows what led to it. Only a saved one says that anything did. */
  onVia?: () => void
}

/** One post in a list. Short ones show in full. Long ones do if `full` says so,
 *  or else show how they begin and open in place when that's tapped. The title opens the
 *  original, or here what a blog of links points to. */
export const Post = memo(function Post({ item, unread, saved, from, start = false, full, onOpen, alone, hint, onOpened, onMenu, desk, cur, onSave, onTurn, onVia }: PostProps) {
  const bare = !item.feed && !item.html // what a link leads to, before it's here, if it ever is
  const short = !onOpen && item.html !== undefined && item.textLen !== undefined && item.textLen < SHORT
  const [open, setOpen] = useState(start || !!alone || (!!full && item.html !== undefined))
  const shares = usePref('openIn')[0] === 'share' && canShare // what tapping the title does
  usePref('links')
  const stays = titleStays(item) // or it opens here
  const [html, setHtml] = useState<string | null | undefined>(item.html)
  const [cut, setCut] = useState(false)
  const root = useRef<HTMLElement>(null)
  const clip = useRef<HTMLDivElement>(null)
  const top = useRef<HTMLDivElement>(null), bars = !desk && !onOpen // its title can come back as a bar
  useFold(top, bars)
  const from0 = useRef<Map<Element, number> | null>(null)

  useEffect(() => {
    if (open && html === undefined && item.feed) void engine.body(item.feed, item.id).catch(() => null).then(setHtml)
  }, [])

  useEffect(() => { if (!item.feed) setHtml(item.html) }, [item.html]) // it opened before there was any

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
    from0.current = spots(following(el))
    setOpen(to)
    onOpened?.(item)
    const list = el.closest<HTMLElement>('.scroll')
    if (!to && list) requestAnimationFrame(() => { if (el.offsetTop < list.scrollTop) list.scrollTop = el.offsetTop - 8 })
  }
  const titled = (e: MouseEvent) => {
    onOpened?.(item)
    const link = item.link!
    if (!stays || e.ctrlKey || e.metaKey || e.shiftKey || e.altKey) return shareInstead(e, item.title, link)
    e.preventDefault()
    if (picture(link)) openPicture({ src: pictureAt(link), link, words: name })
    else follow(link, name, item)
  }
  /** The bar leads back to where the post begins. */
  const toStart = (e: MouseEvent) => {
    e.stopPropagation()
    const a = root.current!
    scrollTo(a.closest<HTMLElement>('.scroll')!, () => a.offsetTop - ABOVE, () => {})
  }
  const longer = !short || cut
  const comes = audible(item), aloud = open && !!html && !comes && !bare
  const plays = aloud || (comes && (short || open))
  const tap = (e: MouseEvent) => {
    if (e.defaultPrevented && !open && longer && ((e.target as HTMLElement).closest('.video, .mark') || (cut && enlarges(e.target as Element)))) return void turn(true) // none of what opens is cut off
    if ((e.target as HTMLElement).closest('a, button, video') || open || !longer) return
    void turn(true)
  }
  // One that shows in full doesn't say.
  const time = useMemo(() => (alone || onOpen ? minutes(textLength(item.html ?? '')) : short ? '' : minutes(item.textLen ?? 0)), [item])
  const tab = cur === undefined || cur ? undefined : -1
  // With no "Show more" to press, the text itself is the button.
  const opens = onOpen && { role: 'button' as const, tabIndex: tab ?? 0, onKeyDown: (e: KeyboardEvent) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onOpen(item) } } }
  useLayoutEffect(() => {
    if (cur !== undefined) for (const el of root.current!.querySelectorAll<HTMLElement>('.body :is(a, video, iframe, .mark, img[role=button])')) el.tabIndex = cur ? 0 : -1
  }, [cur, open, html])
  const name = item.title || item.excerpt?.slice(0, 80) || 'Untitled'
  const via = onVia && item.via?.[0]
  const meta = <p class="meta">{from && <span>{from}</span>}<span class="byline">{(!!item.feed || !!item.published) && <time>{posted(item.published ?? 0)}</time>}{time && <span>{time} read</span>}{item.author && <span class="by">{item.author}</span>}{via && <button type="button" class="via" tabIndex={tab} title={tip('What led to it', 'v')} onClick={onVia}><span>via {sourceName(via)}</span></button>}</span>{(alone || onOpen) && !bare && <Kept item={item} />}{item.paid && <span>Paid</span>}{comes ? <Left item={item} /> : item.attachUrl && <span>Attachment</span>}</p>
  const heading = (
    <h3>{item.link // a real one, for all a browser does with links
      ? <a class="plain" href={item.link} target="_blank" rel="noopener noreferrer" tabIndex={tab} title={tip(stays ? 'Open what it links to' : shares ? 'Share' : 'Open the original', 'o')} onClick={titled} onAuxClick={e => { if (e.button === 1) onOpened?.(item) }}>{name}{!stays && <Icon name={shares ? 'share' : 'open'} />}</a>
      : <button type="button" class="plain" tabIndex={tab} onClick={() => void turn(!open)}>{name}</button>}{bars && <span class="brief" aria-hidden="true" data-title={name} onClick={toStart} />}</h3>
  )
  const excerpt = !short && !open && item.excerpt && (item.title || item.excerpt.length > 80) && <p class="excerpt" {...opens}>{item.excerpt}</p>
  const thumb = item.thumbnail && !short && !open && <Thumb src={item.thumbnail} />
  const keep = !bare && onSave && <IconButton icon="save" filled={saved} class={saved ? 'on' : ''} label={saved ? 'Remove from Read later' : 'Save to Read later'} hotkey="s" tabIndex={tab} onClick={() => onSave(item)} />
  const dots = !bare && <IconButton icon="more" class="dots" label={`Options for ${item.title || 'this post'}`} tabIndex={tab} onClick={() => onMenu(item)} />
  return (
    <article ref={root} class={'swipe' + (unread ? ' unread' : '') + (open ? (html === undefined ? ' open waiting' : ' open') : longer ? ' longer' : '') + (cur ? ' cur' : '')} data-item={item.id} tabIndex={cur === undefined ? undefined : cur ? 0 : -1} aria-label={cur === undefined ? undefined : name}>
      {hint}
      <div class="post" onClick={tap}>
        {desk || onOpen ? (
          <>
            <div class="text">{heading}{!via && meta}{excerpt}</div>
            {thumb}
            {!desk ? <>{plays && <ListenButton item={item} />}{dots}</> : (
              <div class="acts"><div>
                {keep}
                {plays && <ListenButton item={item} tab={tab} />}
                {touch.matches ? dots : onTurn && !unread && <IconButton icon="unread" label="Mark unread from here" hotkey="u" tabIndex={tab} onClick={() => onTurn(item)} />}
              </div></div>
            )}
            {via && meta} {/* under the buttons, where there's room for it */}
          </>
        ) : (
          <>
            <div class="top" ref={top}>
              <div class="text">{heading}{!via && meta}</div>
              {plays && <ListenButton item={item} />}
              {keep}
              {dots}
              {via && meta}
            </div>
            <div class="under-top" />
            {excerpt && <div class="text">{excerpt}</div>}
            {thumb}
          </>
        )}
        {(short || open) && (
          <div class="body">
            {item.attachUrl && !comes && <Attachment item={item} />}
            <div class={'clip' + (cut && !open ? ' cut' : '')} ref={clip}>
              {html ? <Html html={html} item={item} /> : html === null ? <p class="quiet">The full text isn’t on this device. Connect to load it.</p> : <p>{item.excerpt}</p>}
            </div>
            {aloud && <Follow item={item} text={clip} />} {/* after the text, which has to be there first */}
          </div>
        )}
        {(longer || open) && !alone && !onOpen && !(full && short) && (
          <div class="ends">
            <button type="button" class="more" tabIndex={tab} title={tip(open ? 'Show less' : 'Show more', 'Enter')} aria-expanded={open} onClick={() => void turn(!open)}>{open ? 'Show less' : 'Show more'}<Icon name="down" /></button>
          </div>
        )}
      </div>
    </article>
  )
})
