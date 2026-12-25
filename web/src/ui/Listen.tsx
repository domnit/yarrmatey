import { clock, playtime } from '../core/format.ts'
import type { Item } from '../core/types.ts'
import { audible, coming, faster, heardOf, seek, speed, toggle, useSound } from './audio.ts'
import { IconButton } from './parts.tsx'
import { isComing, isHere, lengthHere, speakable } from './spoken.ts'
import { useStore } from './store.ts'

/** Plays or pauses a post. It spins until there's something to hear. */
function PlayButton({ item, label, class: more = '', tab }: { item: Item; label: string; class?: string; tab?: number }) {
  const s = useSound(), on = s.item?.id === item.id && s.playing, busy = on && coming()
  return <IconButton icon={busy ? 'coming' : on ? 'pause' : 'play'} filled={!on} class={busy ? more + ' spin' : more} busy={busy} label={on ? 'Pause' : label} hotkey="p" tabIndex={tab} onClick={() => toggle(item)} />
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
      <button type="button" class="speed" aria-label={`Speed, ${speed()}×`} onClick={faster}>{speed()}×</button>
    </div>
  )
}

/** Plays or pauses a post, from beside its title. All else there is to do with
 *  what plays is in the bar. */
export function ListenButton({ item, tab }: { item: Item; tab?: number }) {
  const mine = useSound().item?.id === item.id, comes = audible(item)
  useStore()
  if (!comes && !mine && !speakable(item)) return null
  return <PlayButton item={item} label={comes ? 'Play' : 'Listen'} class={(mine ? 'mine' : '') + (mine || comes ? ' on' : '')} tab={tab} />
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
