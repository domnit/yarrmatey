import { useEffect, useRef, useState } from 'preact/hooks'
import { fullDate } from '../core/format.ts'
import { nameOf, type Item, type Saved } from '../core/types.ts'
import { useSwipe } from './gestures.ts'
import { Html } from './Html.tsx'
import { backAfterSwipe } from './nav.ts'
import { Header, Icon, openOriginal, save, share } from './parts.tsx'
import { act, engine, useStore } from './store.ts'

function Attachment({ item }: { item: Item }) {
  if (!item.attachUrl) return null
  const src = item.attachUrl.replace(/^http:/, 'https:')
  const type = item.attachType ?? ''
  if (type.startsWith('audio/')) return <audio controls preload="none" src={src} />
  if (type.startsWith('video/')) return <video controls preload="none" src={src} />
  return <p><a href={item.attachUrl} target="_blank" rel="noopener noreferrer">Open attachment</a></p>
}

export function ArticleView({ item }: { item: Item | Saved }) {
  const s = useStore()
  const ref = useRef<HTMLDivElement>(null)
  const [html, setHtml] = useState<string | null | undefined>(item.html)
  useEffect(() => {
    if (html === undefined) void engine.body(item.feed, item.id).then(setHtml)
  }, [])
  useSwipe(ref, side => side === 'right'
    ? { el: ref.current!.closest<HTMLElement>('.layer')!, leaves: true, commit: backAfterSwipe }
    : { el: ref.current!.querySelector<HTMLElement>('.scroll')!, commit: () => { if (!s.saved.has(item.id)) save(item, 'article') } })
  const feed = s.feeds.get(item.feed)
  const source = feed && !feed.deletedAt ? nameOf(feed) : 'feedTitle' in item ? item.feedTitle : ''
  const saved = s.saved.has(item.id)
  // Opened from Read later, removing it must not lose the text in hand.
  const toggle = () => {
    if (saved || s.feeds.get(item.feed)) save(item, 'article')
    else void act({ type: 'save', item: item.id })
  }
  return (
    <div class="screen" ref={ref}>
      <Header title={source} />
      <div class="scroll">
        <article class="article">
          <h1>{item.title || 'Untitled'}</h1>
          <p class="meta">{item.author && <span>{item.author}</span>}<time>{fullDate(item.published ?? 0)}</time></p>
          <Attachment item={item} />
          {html ? <Html html={html} />
            : html === undefined ? <p>{item.excerpt}</p>
              : <><p>{item.excerpt}</p>{html === null && <p class="quiet">The full text isn’t on this device. Connect to load it.</p>}</>}
          {item.link && <p><a href={item.link} target="_blank" rel="noopener noreferrer">Read the original</a></p>}
        </article>
      </div>
      <nav class="tools" aria-label="Post">
        <button type="button" aria-pressed={saved} onClick={toggle}><Icon name="save" filled={saved} />{saved ? 'Saved' : 'Read later'}</button>
        {item.link && <button type="button" onClick={() => void share(item)}><Icon name="share" />Share</button>}
        {item.link && <button type="button" onClick={() => openOriginal(item.link!)}><Icon name="open" />Original</button>}
      </nav>
    </div>
  )
}
