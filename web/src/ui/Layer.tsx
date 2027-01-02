import { useLayoutEffect, useRef } from 'preact/hooks'
import { hold, LIFT, release, settled, useDragDown, useGrip, useSwipe } from './gestures.ts'
import { back, type Layer as Open } from './nav.ts'
import { wide } from './wide.ts'

/** What a screen lies on: the screen before it, or the source list. */
function beneath(el: HTMLElement): HTMLElement | null {
  let e = el.previousElementSibling
  while (e && !e.matches('.home, .layer:not(.over, .leaving)')) e = e.previousElementSibling
  return e as HTMLElement | null
}

const FOLLOW = 0.7 // of the finger's way, so that lifting it feels like more than scrolling

/** Lifts the screen this is in off what's beneath, which lies still. If letting
 *  go does more than close it, a sign below its edge fades in to say so. */
export function lift(el: HTMLElement, d: number) {
  const layer = el.closest<HTMLElement>('.layer')!, shade = layer.previousElementSibling as HTMLElement, under = beneath(layer)
  const sign = layer.querySelector<HTMLElement>('.liftsign')
  if (!d) {
    release(layer, shade, sign)
    return settled(() => { if (!layer.style.transform) release(under) }) // once it's covered again
  }
  hold(layer, `translate3d(0,${-d * FOLLOW}px,0)`)
  hold(shade, '', 1 - Math.min(1, (d * FOLLOW) / innerHeight))
  hold(under, 'none')
  hold(sign, '', Math.min(1, d / LIFT))
}

/** Closes the screen this is in, upwards. */
export function backUp(el: HTMLElement) {
  el.closest<HTMLElement>('.layer')!.dataset.out = 'up'
  back()
}

/** One screen or menu over the rest. It leaves the way it came: a screen to
 *  the right, a menu downwards, under a finger or without one. Lifted at its
 *  end, a screen goes on up. */
export function Layer({ layer: l, active, covered }: { layer: Open; active: boolean; covered: boolean }) {
  const ref = useRef<HTMLDivElement>(null)
  const shade = useRef<HTMLDivElement>(null)
  const under = useRef<HTMLElement | null>(null)
  const sheet = () => ref.current!.querySelector<HTMLElement>('.sheet')

  // The stylesheet finishes what the finger began.
  useLayoutEffect(() => {
    if (l.leaving) {
      release(ref.current, shade.current, under.current, sheet())
      if (ref.current!.dataset.out) { // going up, so what's beneath doesn't come in from the side
        const u = beneath(ref.current!)
        hold(u, 'none')
        settled(() => release(u))
      }
    }
    return () => release(under.current)
  }, [l.leaving])

  const paint = (x: number) => {
    if (!x) return release(shade.current, under.current)
    const left = 1 - Math.min(1, x / innerWidth)
    hold(shade.current, '', left)
    under.current = beneath(ref.current!)
    hold(under.current, `translate3d(${-20 * left}%,0,0)`)
  }
  // A card that's still coming back isn't under the finger yet, only its place is.
  useSwipe(ref, (side, start) => (l.sheet || side === 'left' || start.closest('.deck:has(> .card.front)') ? null
    : { el: ref.current!, host: ref.current!, paint, commit: () => { back(); return true } }))
  useDragDown(ref, () => (l.sheet ? ref.current!.querySelector<HTMLElement>('.sheet:not(.near)') : null), left => (left < 1 ? hold(shade.current, '', left) : release(shade.current)), back)
  useGrip(() => (l.sheet ? sheet() : null))

  const state = (l.above ? ' over above' : l.sheet ? ' over' : ' pane') + (l.leaving ? ' leaving' : '')
  return (
    <>
      <div class={'shade' + state} ref={shade} />
      <div class={'layer' + state + (covered ? ' under' : '')} ref={ref} inert={!active} data-row={l.row}
        onClick={l.sheet ? e => { if (e.target === e.currentTarget) back() } : undefined}
        onContextMenu={l.sheet && wide.matches ? e => { if (e.target === e.currentTarget) { e.preventDefault(); back() } } : undefined}>
        {l.view()}
      </div>
    </>
  )
}
