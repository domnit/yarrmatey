import { clock, playtime } from '../core/format.ts'
import type { Item } from '../core/types.ts'
import { audible, coming, enqueue, filming, heardOf, idle, isQueued, playNow, seek, sound, speed, toggle, unqueue, useSound } from './audio.ts'
import { IconButton, openMenu } from './parts.tsx'
import { isComing, isHere, lengthHere, speakable } from './spoken.ts'
import { useStore } from './store.ts'
import { film } from './video.ts'
import { showSpeed } from './Queue.tsx'

/** Plays or pauses a post. If another is playing, it asks what's to become of it. */
export function press(item: Item) {
  if (sound.item?.id === item.id ? !film.away : idle() && !filming()) return toggle(item)
  openMenu(item.title || item.excerpt || 'Post', [
    { label: 'Play now', run: () => playNow(item) },
    isQueued(item) ? { label: 'Remove from queue', run: () => unqueue(item) } : { label: 'Add to queue', run: () => enqueue(item) },
  ])
}

/** Plays or pauses a post. It spins until there's something to hear. */
function PlayButton({ item, label, class: more = '', tab }: { item: Item; label: string; class?: string; tab?: number }) {
  const s = useSound(), on = s.item?.id === item.id && s.playing, busy = on && coming()
  return <IconButton icon={busy ? 'coming' : on ? 'pause' : 'play'} filled={!on} class={busy ? more + ' spin' : more} busy={busy} label={on ? 'Pause' : label} hotkey="p" tabIndex={tab} onClick={() => press(item)} />
}

/** All there is to do with what plays. */
export function Listen({ item }: { item: Item }) {
  useSound()
  const [at, length] = heardOf(item)
  return (
    <div class="listen">
      <PlayButton item={item} label="Play" />
      <input type="range" aria-label="How far" aria-valuetext={clock(at)} min={0} max={length || 1} step="any" value={length ? at : 0} disabled={!length} onInput={e => seek(Number(e.currentTarget.value), item)} />
      <span class="left">{length ? '−' + clock(length - at) : ''}</span>
      <button type="button" class="speed" aria-label={`Speed, ${speed()}×`} onClick={showSpeed}>{speed()}×</button>
    </div>
  )
}

/** Plays or pauses a post, from beside its title. All else there is to do with
 *  what plays is in the bar. */
export function ListenButton({ item, tab }: { item: Item; tab?: number }) {
  const mine = useSound().item?.id === item.id, comes = audible(item)
  useStore()
  if (!comes && !mine && !speakable(item)) return null
  return <PlayButton item={item} label={comes ? 'Play' : 'Listen'} class={(mine ? 'hear mine' : 'hear') + (mine || comes ? ' on' : '')} tab={tab} />
}

/** Says how much of the audio that comes with a post is left to hear. */
export function Left({ item }: { item: Item }) {
  useSound()
  const [at, length] = heardOf(item)
  return <span class="heard">{at && length > at ? `${playtime(length - at)} left` : 'Audio'}</span>
}

/** Says of a post in Read later that it can be listened to anywhere. */
export function Kept({ item }: { item: Item }) {
  useStore()
  return isHere(item.id) ? <span>{playtime(lengthHere(item.id))} audio</span> : isComing(item.id) ? <span>Getting audio</span> : null
}
