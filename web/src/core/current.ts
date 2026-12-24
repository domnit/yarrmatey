// Beside the source list one post is current: the one whose buttons show, and
// that keys act on.
export interface Spot { id: number; top: number; bottom: number; title: number } // title: where its title starts

const SLIVER = 40 // px of a post that don't count as showing it

/** The current post stays while it shows. After that it's the first whose
 *  title shows, or whatever fills the display. None is 0. */
export function current(cur: number, spots: Spot[], top: number, bottom: number): number {
  const shows = (s: Spot) => s.bottom > top + SLIVER && s.top < bottom - SLIVER
  const now = spots.find(s => s.id === cur)
  if (now && shows(now)) return cur
  return (spots.find(s => s.title >= top && s.title < bottom) ?? spots.find(shows) ?? now ?? { id: 0 }).id
}
