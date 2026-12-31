// When scrolling reads a post: once its title is off the top, which `FeedView`
// sees. What follows is for those at the end, whose titles can't get there.
export const UNDER = 12 // px at a post's bottom with nothing in them
const SHORT = 2 // px. A phone's own are smaller, and what a list says of itself is rounded, so its end isn't exact.

export const atEnd = (el: Pick<Element, 'scrollTop' | 'clientHeight' | 'scrollHeight'>) =>
  el.scrollHeight - el.clientHeight - el.scrollTop <= SHORT

const SLIP = 48 // px, too few to say anything

/** How far it's scrolled into the space at the end, and how much of that there is,
 *  with this much `left` of it. It's shorter if there was only `room` for so much
 *  when it was put where it is, or something was put back there. */
export const into = (left: number, whole: number, room: number) => {
  const there = Math.min(whole, room)
  return { x: Math.max(0, there - left), whole: there < SLIP ? whole : there }
}

/** The last posts take turns, in order: how many of `n` had theirs, `x` into the
 *  `whole` space at the end, where the very last has its own. Any that are left
 *  there, since they were put back with less to scroll, or there's nothing to scroll, have theirs as it's
 *  pulled `pull` of `lift` on past it. */
export const turns = (n: number, x: number, whole: number, pull: number, lift: number) => {
  const part = (n: number, x: number, whole: number) =>
    whole <= 0 ? 0 : Math.min(n, Math.floor((n * Math.max(0, x)) / whole))
  const scrolled = whole > 0 && x >= whole - SHORT ? n : part(n, x, whole)
  return scrolled + part(n - scrolled, pull, lift)
}
