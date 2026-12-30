import { useEffect, useMemo, useRef, useState } from 'preact/hooks'
import type { Article, Item } from '../core/types.ts'
import { useKeyed, useKeys } from './keys.ts'
import { back, push } from './nav.ts'
import { canShare, copy, Header, Icon, openOriginal, share } from './parts.tsx'
import { Post } from './Post.tsx'
import { usePref } from './prefs.ts'
import { engine } from './store.ts'
import { useWide } from './wide.ts'

/** What a link in a post leads to, as a post of its own. It's nowhere else, so
 *  it can't be saved or read aloud. */
function Linked({ link, words }: { link: string; words: string }) {
  const desk = useWide(), on = useKeyed()
  const shares = usePref('openIn')[0] === 'share' && canShare
  const onward = () => (shares ? void share({ title: words, link }) : openOriginal(link))
  const box = useRef<HTMLDivElement>(null)
  const [got, set] = useState<Article | null>() // null when there's nothing to read
  useEffect(() => {
    let live = true
    void engine.article(link).catch(() => ({ error: 'internal' }) as const).then(a => {
      if (!live || a.error === undefined) return live && set(a as Article)
      if (box.current!.closest<HTMLElement>('.layer')!.inert) return // it's on its way out
      // A browser opens nothing by itself for long after a tap. Then there's a button.
      if (!navigator.userActivation?.isActive) return set(null)
      onward()
      back()
    })
    return () => { live = false }
  }, [])
  const item = useMemo((): Item => ({ id: 0, feed: 0, link, title: got?.title || words, author: got?.author, published: got?.published, html: got === null ? '' : got?.html }), [got])
  useKeys(box, () => ({ o: () => box.current!.querySelector<HTMLElement>('h3 .plain')!.click(), c: () => void copy(link) }))
  return (
    <div class="screen">
      <Header title={new URL(link).hostname.replace(/^www\./, '')}>{got === undefined && <span class="icon spin" role="status" aria-label="Loading"><Icon name="coming" /></span>}</Header>
      <div class="scroll steady" ref={box}>
        <Post item={item} alone bare hint={null} onMenu={() => {}} desk={desk} cur={on || undefined} />
        {got === null && <div class="empty"><button type="button" class="primary" onClick={onward}>{shares ? 'Share' : 'Open'}</button></div>}
      </div>
    </div>
  )
}

export const openLinked = (link: string, words: string) => push(() => <Linked link={link} words={words} />)
