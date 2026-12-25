import { memo } from 'preact/compat'
import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks'
import { ago } from '../core/format.ts'
import { type Item, type Saved } from '../core/types.ts'
import { postKeys, useCurrent } from './current.ts'
import { atEnd, useGlide, useLift, useSwipe } from './gestures.ts'
import { useKeyed, useKeys } from './keys.ts'
import { backUp, lift } from './Layer.tsx'
import { back, push } from './nav.ts'
import { Header, Hint, Icon, itemChoices, openMenu, undo } from './parts.tsx'
import { browsersOwn, ours, Post } from './Post.tsx'
import { byFinger, useHold } from './Ring.tsx'
import { act, engine, useStore } from './store.ts'
import { useWide } from './wide.ts'

const hint = <Hint right="close" />

const remove = (i: Item) => {
  void act({ type: 'unsave', item: i.id })
  undo('Removed from Read later', () => void act({ type: 'save', item: i.id }))
}

/** What can be done with a saved post. `gone` runs if it's taken away. */
const choices = (i: Item, gone = () => remove(i)) => {
  const c = itemChoices(i, 'feed')
  return { ...c, items: c.items.map(x => (x.icon === 'save' ? { ...x, run: gone } : x)) }
}

/** One saved post. Going back keeps it; lifting it away at its end is being
 *  done with it. */
function SavedPost({ item }: { item: Saved }) {
  const desk = useWide(), on = useKeyed()
  const box = useRef<HTMLDivElement>(null)
  const mine = () => choices(item, () => back(() => remove(item)))
  const menu = useRef(() => { const c = mine(); openMenu(c.title, c.items) }).current
  const done = useRef(() => back(() => remove(item))).current
  useKeys(box, () => ({ ...postKeys(box.current, item), s: done }))
  useHold(box, start => (start.closest('article') && !browsersOwn(start) ? mine() : null))
  useLift(box, d => lift(box.current!, d), () => { backUp(box.current!); remove(item) }, () => atEnd(box.current!))
  return (
    <div class="screen">
      <Header title={item.feedTitle} />
      <div class="scroll" ref={box} onContextMenu={e => { if ((e.target as Element).closest('article') && ours(e)) { e.preventDefault(); if (!byFinger(e)) menu() } }}>
        <Post item={item} alone hint={null} onMenu={menu} desk={desk} cur={on || undefined} saved={desk} onSave={done} />
      </div>
      <p class="liftsign" aria-hidden="true"><Icon name="close" />Remove</p>
    </div>
  )
}

const read = (item: Item) => push(() => <SavedPost item={item as Saved} />)

export const ReadLater = memo(function ReadLater({ shown: open }: { shown: boolean }) {
  const s = useStore()
  const desk = useWide()
  const list = useRef<HTMLDivElement>(null)
  const { cur, on, set: setCur, look, go, find: article } = useCurrent(list)
  const [items, setItems] = useState<Saved[] | null>(null)
  const loaded = useRef<Set<number> | null>(null) // what was saved when these were asked for
  useEffect(() => {
    let live = true
    const saved = s.saved // more may be by the time it answers
    void engine.savedList().then(v => { if (live) { loaded.current = saved; setItems(v) } })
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
  // That's chosen before it opens, for the focus to find.
  const settled = useRef(false)
  useLayoutEffect(() => {
    if (!open) { settled.current = false; look(true) }
    else if (!settled.current && loaded.current === s.saved) { settled.current = true; look(true) }
  }, [open, items])
  const item = shown[at]
  useKeys(list, () => ({
    ...postKeys(article(cur), item),
    j: () => { if (shown[at + 1]) go(shown[at + 1].id) }, k: () => { if (shown[at - 1]) go(shown[at - 1].id) },
    Enter: !!item && (() => read(item)), s: !!item && (() => remove(item)),
  }))
  const menu = (i: Item) => { const c = choices(i); openMenu(c.title, c.items) }
  const find = (el: HTMLElement) => {
    const a = el.closest<HTMLElement>('article')
    const item = a && shown.find(i => i.id === Number(a.dataset.item))
    return item ? { a, item } : null
  }
  useHold(list, start => {
    const f = !browsersOwn(start) && find(start)
    return f ? choices(f.item) : null
  })
  useSwipe(list, (side, start) => {
    const f = side === 'right' && find(start)
    return f ? { el: f.a.querySelector<HTMLElement>('.post')!, leaves: true, label: 'Remove', commit: () => remove(f.item) } : null
  })
  return (
    <>
      <header class="bar"><h1>Read later</h1></header>
      <div class="scroll" ref={list} onScroll={() => look()} onContextMenu={e => { const f = find(e.target as HTMLElement); if (f && ours(e)) { e.preventDefault(); if (!byFinger(e)) menu(f.item) } }}>
        {items && !shown.length && <p class="empty">Nothing saved.</p>}
        {shown.map(i => <Post key={i.id} item={i} onOpen={read} from={`${i.feedTitle} · saved ${ago(i.savedAt / 1000)}`} hint={hint} onMenu={menu}
          desk={desk} cur={on ? i.id === cur : undefined} saved={desk} onSave={remove} />)}
      </div>
    </>
  )
})
