import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks'
import { clock } from '../core/format.ts'
import type { Item, Saved } from '../core/types.ts'
import { aloudFrom, queued, sourceOf, stop, useSound } from './audio.ts'
import { openFeed } from './feedactions.tsx'
import { goToSaid } from './Follow.tsx'
import { glide, reduced, scrollTo, settled, useSwipe } from './gestures.ts'
import { tip } from './keys.ts'
import { openLinked } from './Linked.tsx'
import { Listen } from './Listen.tsx'
import { back, top, useNav } from './nav.ts'
import { Icon, IconButton } from './parts.tsx'
import { read } from './ReadLater.tsx'
import { onPlayer, showQueue } from './Queue.tsx'
import { state } from './store.ts'
import { film, goToFilm, holder, look, putAway, toggleFilm } from './video.ts'

/** Goes to the post it's in, on the screen that's open or over it, and there to
 *  the video or to what's being said. */
function show(i: Item | Saved) {
  const open = [...document.querySelectorAll<HTMLElement>('.home > .pane, .layer:not(.over, .leaving)')].at(-1)
  const a = open?.dataset.row !== 'later' && open?.querySelector<HTMLElement>(`article[data-item="${i.id}"]`), list = a && a.closest<HTMLElement>('.scroll')
  const aloud = !film.away && !!aloudFrom(i)
  if (film.away || aloud) {
    if (aloud ? goToSaid(i, a || null) : goToFilm(a || null)) return
    if (a) a.querySelector<HTMLElement>('.more[aria-expanded=false]')?.click()
  }
  if (list) scrollTo(list, a, () => {})
  else if ('feedTitle' in i && state.saved.has(i.id)) read(i)
  else if (!i.feed) openLinked(i.link!, i.title ?? '', i)
  else openFeed(i.feed, 'catchup', undefined, i.id)
}

/** Has a video shrink into the bar from where it was. */
function shrink() {
  const { from } = film, el = holder.current!, bar = el.parentElement!
  film.from = undefined
  if (!from || reduced.matches) return
  const rising = new DOMMatrixReadOnly(getComputedStyle(bar).transform).m42 // the bar brings it up as well
  el.animate([{ transform: `translate(${from.x - bar.offsetLeft}px,${from.y - bar.offsetTop - rising}px) scale(${from.width / el.offsetWidth})` }, { transform: 'none' }], glide)
}

/** What's playing, under everything, until it ends or is put away. A video is
 *  here only while it doesn't show in its post. */
export function Playing() {
  useNav()
  const s = useSound(), seen = film.away
  const { item, playing, at, length } = seen ? film : s
  const [last, setLast] = useState<Item | Saved | null>(null) // still sliding away
  const pushed = useRef(false)
  const was = useRef(false)
  if (item) was.current = !!seen
  const filmed = was.current // or it was, as it slides away
  const next = queued().length
  const box = useRef<HTMLDivElement>(null)
  const end = seen ? putAway : stop
  useEffect(() => {
    if (item) { pushed.current = false; return setLast(item) }
    if (pushed.current) { pushed.current = false; setLast(null) }
    else settled(() => setLast(now => (now === last ? null : now)))
  }, [item])
  useLayoutEffect(() => {
    if (seen) shrink() // not before the bar shows
    look()
  })
  // What lies on the player goes with it.
  const lost = !!top()?.above && !item
  useEffect(() => { if (lost) back() }, [lost])
  useSwipe(box, () => ({ el: box.current!.firstElementChild as HTMLElement, host: box.current!, leaves: true, commit: () => { pushed.current = true; end() } }))
  const i = item ?? last
  return (
    <div ref={box}>
      {/* Always there, because a video has to have somewhere to go before the bar shows. */}
      <aside class={i ? (item ? 'playing' : 'playing leaving') : undefined} hidden={!i} aria-label="Playing" inert={!item || (!!top()?.sheet && !top()?.above)}>
        <div class="film" ref={holder} inert />
        {i && (
          <>
            {filmed && <span class="far" style={{ transform: `scaleX(${length ? Math.min(1, at / length) : 0})` }} />}
            {filmed && <IconButton icon={playing ? 'pause' : 'play'} filled={!playing} label={playing ? 'Pause' : 'Play'} hotkey="p" onClick={toggleFilm} />}
            <button type="button" class="what" onClick={() => onPlayer(() => show(i))}><span class="name">{i.title || i.excerpt || 'Untitled'}</span><small>{sourceOf(i)}</small></button>
            {filmed && <span class="left">{length > at ? '−' + clock(length - at) : ''}</span>}
            {!!next && <button type="button" class="queued" aria-label={`Queue, ${next}`} title={tip('Queue', 'q')} onClick={showQueue}><Icon name="queue" />{next}</button>}
            <IconButton icon="close" label="Stop" onClick={() => end()} />
            {!filmed && <Listen item={i} />}
          </>
        )}
      </aside>
    </div>
  )
}
