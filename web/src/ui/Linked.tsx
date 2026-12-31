import { useEffect, useMemo, useRef, useState } from 'preact/hooks'
import { linkId, siteOf } from '../core/links.ts'
import type { Article, Item } from '../core/types.ts'
import { postKeys } from './current.ts'
import { useKeyed, useKeys } from './keys.ts'
import { back, push } from './nav.ts'
import { canShare, Header, Icon, itemChoices, openMenu, openOriginal, save, share } from './parts.tsx'
import { browsersOwn, ours, Post } from './Post.tsx'
import { notePlace } from './place.ts'
import { usePref } from './prefs.ts'
import { byFinger, useHold } from './Ring.tsx'
import { engine, state, useStore } from './store.ts'
import { useWide } from './wide.ts'

/** What a link in a post leads to, as a post of its own. It's in no source, so
 *  it's gone once it closes, unless it was saved or plays. `had` is it, if it's
 *  known already. */
function Linked({ link, words, had }: { link: string; words: string; had?: Item }) {
  const s = useStore(), desk = useWide(), on = useKeyed()
  const shares = usePref('openIn')[0] === 'share' && canShare
  const onward = () => (shares ? void share({ title: words, link }) : openOriginal(link))
  const box = useRef<HTMLDivElement>(null)
  const [got, set] = useState<Article | Item | null | undefined>(had) // null when there's nothing to read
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
      if (box.current!.closest<HTMLElement>('.layer')!.inert) return // it's on its way out
      // A browser opens nothing by itself for long after a tap. Then there's a button.
      if (!navigator.userActivation?.isActive) return set(null)
      onward()
      back()
    })
    return () => { live = false }
  }, [])
  const item = useMemo(() => ({ ...got, id, feed: 0, link, title: got?.title || words, html: got === null ? '' : got?.html, feedTitle: siteOf(link), savedAt: 0 }), [got])
  const pass = useRef((i: Item) => notePlace(box.current!, i.id)).current
  const menu = useRef((i: Item) => { const c = itemChoices(i, 'feed', undefined, pass); openMenu(c.title, c.items) }).current
  const keep = useRef((i: Item) => save(i, 'feed', pass)).current
  useKeys(box, () => ({ ...postKeys(box.current, item, pass), s: !!item.html && (() => keep(item)) }))
  useHold(box, start => (item.html && start.closest('article') && !browsersOwn(start) ? itemChoices(item, 'feed', undefined, pass) : null))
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

export const openLinked = (link: string, words: string, had?: Item) => push(() => <Linked link={link} words={words} had={had} />)
