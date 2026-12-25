// Whether to keep the sources whose trials are over: all of them on Catch up's
// last card, and each under its own last post.
import { useLayoutEffect, useRef } from 'preact/hooks'
import { answer, says } from '../core/trial.ts'
import { nameOf, type Feed, type Trial } from '../core/types.ts'
import { openFeed } from './feedactions.tsx'
import { useGrip } from './gestures.ts'
import { Icon, SiteIcon } from './parts.tsx'
import { act, state, useStore } from './store.ts'

/** What was asked about, with the trials to go back to. */
export type Asked = [id: number, was: Trial][]

const reply = (id: number, keep: boolean) => void act(keep ? { type: 'trial', feed: id, trial: null } : { type: 'unsubscribe', feed: id })

/** Takes an answer back, however it was given. */
export const unanswer = (id: number, was: Trial) => void act(state.feeds.get(id)?.deletedAt ? { type: 'restore', feed: id } : { type: 'trial', feed: id, trial: was })

/** One source. The answer takes the place of the buttons, and nothing moves. */
export function Ask({ feed: f, was, inside, onReply, onUndo }: { feed: Feed; was: Trial; inside?: boolean; onReply?: () => void; onUndo?: () => void }) {
  const box = useRef<HTMLDivElement>(null), said = answer(f), name = nameOf(f)
  const focused = !!box.current?.querySelector('.answers')!.contains(document.activeElement)
  useLayoutEffect(() => { if (focused) box.current!.querySelector<HTMLElement>('.answers button')!.focus({ preventScroll: true }) }, [said])
  const on = (keep: boolean) => () => { reply(f.id, keep); onReply?.() }
  const facts = <small>{says(f.trial ?? was)}</small>
  return (
    <div class={'ask' + (said ? ' answered' : '')} ref={box}>
      {inside
        ? <div class="about"><strong>Keep {name}?</strong>{facts}</div>
        : <button type="button" class="main" disabled={!!f.deletedAt} onClick={() => openFeed(f.id)}><SiteIcon feed={f} /><span class="about"><span class="name">{name}</span>{facts}</span></button>}
      <div class="answers">
        <span role="status">{said}</span>
        {said
          ? <button type="button" class="link" key="undo" aria-label={`Undo for ${name}`} onClick={() => { unanswer(f.id, was); onUndo?.() }}>Undo</button>
          : <><button type="button" key="keep" aria-label={`Keep ${name}`} onClick={on(true)}>Keep</button><button type="button" key="drop" aria-label={`Unsubscribe from ${name}`} onClick={on(false)}>Unsubscribe</button></>}
      </div>
    </div>
  )
}

/** All of them. Swiping it away answers nothing. */
export function TrialCard({ asked, done, onReply, onUndo }: { asked: Asked; done: boolean; onReply: (id: number, was: Trial) => void; onUndo: (id: number) => void }) {
  const s = useStore(), text = useRef<HTMLDivElement>(null)
  useGrip(() => text.current)
  return (
    <>
      <div class="scroll" ref={text}>
        <div class="title"><h2>{asked.length === 1 ? 'Keep this?' : 'Keep these?'}</h2></div>
        <ul>{asked.map(([id, was]) => {
          const f = s.feeds.get(id)
          return f && <li key={id}><Ask feed={f} was={was} onReply={() => onReply(id, was)} onUndo={() => onUndo(id)} /></li>
        })}</ul>
      </div>
      <span class="stamp" data-side="right" aria-hidden="true"><Icon name={done ? 'check' : 'later'} />{done ? 'Done' : 'Tomorrow'}</span>
      <span class="stamp" data-side="left" aria-hidden="true"><Icon name={done ? 'check' : 'toLeft'} />{done ? 'Done' : 'Skip'}</span>
    </>
  )
}
