export const COMMIT = 0.35 // of the width
export const EDGE = 24 // px left to Android's back gesture
const FLICK = 0.5 // px per ms
const MIN_FLICK = 24

export type Side = 'left' | 'right'

export const canStart = (x: number, width: number) => x >= EDGE && x <= width - EDGE

/** What a finished swipe means, or null to spring back. */
export function swipeResult(dx: number, width: number, velocity: number): Side | null {
  const side: Side = dx > 0 ? 'right' : 'left'
  const along = dx > 0 ? velocity : -velocity
  if (Math.abs(dx) >= width * COMMIT && along > -FLICK) return side
  return Math.abs(dx) >= MIN_FLICK && along >= FLICK ? side : null
}
