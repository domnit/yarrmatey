import { useEffect, useMemo, useRef, useState } from 'preact/hooks'
import { linkId, pictureAt, siteOf, through } from '../core/links.ts'
import type { Article, Item, Saved, Via } from '../core/types.ts'
import { postKeys } from './current.ts'
import { useKeyed, useKeys } from './keys.ts'
import { push } from './nav.ts'
import { Header, Icon, itemChoices, openMenu, save } from './parts.tsx'
import { Picture, useOnward } from './Picture.tsx'
import { browsersOwn, ours, Post } from './Post.tsx'
import { notePlace } from './place.ts'
import { byFinger, useHold } from './Ring.tsx'
import { engine, state, useStore } from './store.ts'
import { useWide } from './wide.ts'

/** What a link in a post leads to, as a post of its own. It's in no source, so
 *  it's gone once it closes, unless it was saved or plays. `had` is it, if it's
 *  known already. `via` is what led to it, which is kept if it's saved. */
function Linked({ link, words, had, via }: { link: string; words: string; had?: Item; via?: Via[] }) {
  const s = useStore(), desk = useWide(), on = useKeyed()
  const { shares, onward, leave } = useOnward(link, words)
  const box = useRef<HTMLDivElement>(null)
  const [got, set] = useState<Article | Item | 'picture' | null | undefined>(had) // null when there's nothing to read
  const id = linkId(link)
  const find = async () => {
    const saved = state.saved.has(id) && (await engine.savedList()).find(i => i.id === id)
    return saved || engine.article(link)
  }
  useEffect(() => {
    if (had) return
    let live = true
    void find().catch(() => ({ error: 'internal' }) as const).then(a => {
      if (!live || !('error' in a) || a.error === undefined) return live && set(a as Article)
      if (a.error === 'picture') return set('picture')
      if (!leave(box.current)) set(null)
    })
    return () => { live = false }
  }, [])
  const read = got === 'picture' ? undefined : got
  const item = useMemo(() => ({ via, ...read, id, feed: 0, link, title: read?.title || words, html: got === null ? '' : read?.html, feedTitle: siteOf(link), savedAt: 0 }), [got])
  const pass = useRef((i: Item) => notePlace(box.current!, i.id)).current
  const menu = useRef((i: Item) => { const c = itemChoices(i, 'feed', undefined, pass); openMenu(c.title, c.items) }).current
  const keep = useRef((i: Item) => save(i, 'feed', pass)).current
  useKeys(box, () => ({ ...postKeys(box.current, item, pass), s: !!item.html && (() => keep(item)) }))
  useHold(box, start => (item.html && start.closest('article') && !browsersOwn(start) ? itemChoices(item, 'feed', undefined, pass) : null))
  if (got === 'picture') return <Picture src={pictureAt(link)} link={link} words={words} />
  return (
    <div class="screen">
      <Header title={siteOf(link)}>{got === undefined && <span class="icon spin" role="status" aria-label="Loading"><Icon name="coming" /></span>}</Header>
      <div class="scroll steady" ref={box} onContextMenu={e => { if (item.html && (e.target as Element).closest('article') && ours(e)) { e.preventDefault(); if (!byFinger(e)) menu(item) } }}>
        <Post item={item} alone hint={null} onMenu={menu} desk={desk} cur={on || undefined} saved={s.saved.has(id)} onSave={keep} />
        {got === null && <div class="empty"><button type="button" class="primary" onClick={onward}>{shares ? 'Share' : 'Open'}</button></div>}
      </div>
    </div>
  )
}

export const openLinked = (link: string, words: string, had?: Item, via?: Via[]) => push(() => <Linked link={link} words={words} had={had} via={via} />)

/** Opens what a link in a post leads to. The source goes by the name it gives itself. */
export const follow = (link: string, words: string, from: Item | Saved) =>
  openLinked(link, words, undefined, through(from, state.feeds.get(from.feed)?.title || ('feedTitle' in from && from.feedTitle) || 'Untitled source', link))
