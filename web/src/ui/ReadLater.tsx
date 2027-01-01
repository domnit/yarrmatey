import { memo } from 'preact/compat'
import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks'
import { posted } from '../core/format.ts'
import { type Item, type Saved } from '../core/types.ts'
import { useBar } from './bar.ts'
import { postKeys, useCurrent } from './current.ts'
import { openFeed } from './feedactions.tsx'
import { atEnd, useGlide, useLift, useSwipe } from './gestures.ts'
import { tip, useKeyed, useKeys } from './keys.ts'
import { backUp, lift } from './Layer.tsx'
import { back, push } from './nav.ts'
import { Header, Hint, Icon, itemChoices, moreChoices, moreMenu, openMenu, undo } from './parts.tsx'
import { Post } from './Post.tsx'
import { sendPlaces, usePlace } from './place.ts'
import { useHold } from './hold.ts'
import { act, engine, state, useStore } from './store.ts'
import { showVia } from './Via.tsx'
import { useWide } from './wide.ts'

const hint = <Hint left="close" />

const remove = (i: Item) => {
  void act({ type: 'unsave', item: i.id })
  undo('Removed from Read later', () => void act({ type: 'save', item: i.id }))
}

/** Opens the source of a saved post there, over it, unless it was unsubscribed from. */
const toSource = (i: Item) => {
  const f = state.feeds.get(i.feed)
  return !!f && !f.deletedAt && !f.erased && (() => openFeed(i.feed, 'catchup', undefined, i.id))
}

/** What can be done with a saved post in the list, where only the menu removes it. */
const choices = (i: Item) => {
  const { title, items: [save, ...rest] } = itemChoices(i, 'feed')
  return { title, items: [{ ...save, run: () => remove(i) }, ...rest] }
}

/** One saved post. Going back keeps it; lifting it away at its end is being
 *  done with it. */
function SavedPost({ item }: { item: Saved }) {
  useStore()
  const desk = useWide(), on = useKeyed()
  const box = useRef<HTMLDivElement>(null)
  usePlace(box, item)
  const menu = useRef(() => moreMenu(item)).current
  const done = useRef(() => back(() => remove(item))).current
  useKeys(box, () => ({ ...postKeys(box.current, item), s: done, g: toSource(item), v: !!item.via && (() => box.current!.querySelector<HTMLElement>('.via')!.click()) }))
  useBar(box)
  useHold(box, start => (start.closest('.dots') ? moreChoices(item) : null))
  useLift(box, d => lift(box.current!, d), () => { backUp(box.current!); remove(item) }, () => atEnd(box.current!))
  return (
    <div class="screen">
      <Header title={item.feedTitle} onTitle={toSource(item) || undefined} tip={tip('Go to its source', 'g')} />
      <div class="scroll steady" ref={box}>
        <Post item={item} alone hint={null} onMenu={menu} desk={desk} cur={on || undefined} saved onSave={done} onVia={item.via && (() => showVia(item))} />
      </div>
      <p class="liftsign" aria-hidden="true"><Icon name="close" />Remove</p>
    </div>
  )
}

export const read = (item: Item) => push(() => <SavedPost item={item as Saved} />)

export const ReadLater = memo(function ReadLater() {
  const s = useStore()
  const desk = useWide()
  const list = useRef<HTMLDivElement>(null)
  const { cur, on, set: setCur, look, go, find: article } = useCurrent(list)
  const [items, setItems] = useState<Saved[] | null>(null)
  const loaded = useRef<Set<number> | null>(null) // what was saved when these were asked for
  useEffect(() => {
    let live = true
    const saved = s.saved // more may be by the time it answers
    void engine.savedList().then(v => { if (live) { loaded.current = saved; setItems(v); sendPlaces(v) } })
    return () => { live = false }
  }, [s.saved, s.ready])
  const shown = items?.filter(i => s.saved.has(i.id)) ?? []
  useGlide(list, shown.map(i => i.id).join())
  // When the current one goes, it's the one that takes its place.
  const place = useRef(0)
  const at = shown.findIndex(i => i.id === cur)
  if (at >= 0) place.current = at
  useLayoutEffect(() => { if (at < 0) setCur((shown[place.current] ?? shown.at(-1))?.id ?? 0) })
  // It opens on the first that shows, once what was saved last is there too.
  const settled = useRef(false)
  useLayoutEffect(() => {
    if (!settled.current && loaded.current === s.saved) { settled.current = true; look(true) }
  }, [items])
  const item = shown[at]
  useKeys(list, () => ({
    ...postKeys(article(cur), item),
    j: () => { if (shown[at + 1]) go(shown[at + 1].id) }, k: () => { if (shown[at - 1]) go(shown[at - 1].id) },
    Enter: !!item && (() => read(item)), s: !!item && (() => remove(item)), g: !!item && toSource(item),
  }))
  const menu = (i: Item) => { const c = choices(i); openMenu(c.title, c.items) }
  const find = (el: HTMLElement) => {
    const a = el.closest<HTMLElement>('article')
    const item = a && shown.find(i => i.id === Number(a.dataset.item))
    return item ? { a, item } : null
  }
  useHold(list, start => {
    const f = start.closest('.dots') && find(start)
    return f ? choices(f.item) : null
  })
  useSwipe(list, (side, start) => {
    const f = side === 'left' && find(start) // right is the whole screen's
    return f ? { el: f.a.querySelector<HTMLElement>('.post')!, leaves: true, label: 'Remove', commit: () => remove(f.item) } : null
  })
  return (
    <div class="screen">
      <Header title="Read later" />
      <div class="scroll" ref={list} onScroll={() => look()}>
        {items && !shown.length && <p class="empty">Nothing saved.</p>}
        {shown.map(i => <Post key={i.id} item={i} onOpen={read} from={`${i.feedTitle} · saved ${posted(i.savedAt / 1000)}`} hint={hint} onMenu={menu}
          desk={desk} cur={on ? i.id === cur : undefined} saved={desk} onSave={remove} />)}
      </div>
    </div>
  )
})
