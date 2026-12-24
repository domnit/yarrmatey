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

/** How far along a swipe is: 0 at rest, 1 where letting go acts. */
export const progress = (dx: number, width: number) => Math.min(1, Math.abs(dx) / (width * COMMIT))

/** Something that won't go further still gives a little, less and less. */
export function resist(d: number, limit: number): number {
  const far = Math.abs(d)
  return Math.sign(d) * (1 - 1 / ((far * 0.55) / limit + 1)) * limit
}

export type Track = [time: number, x: number, y: number][]

/** Speed in px per ms as the finger lifts, along its main direction only. */
export function flick(track: Track, now: number): { x: number; y: number } {
  const from = track.find(p => now - p[0] < 90), to = track.at(-1)
  if (!from || !to) return { x: 0, y: 0 }
  const ms = Math.max(1, now - from[0])
  const x = (to[1] - from[1]) / ms, y = (to[2] - from[2]) / ms
  return Math.abs(x) >= Math.abs(y) ? { x, y: 0 } : { x: 0, y }
}
