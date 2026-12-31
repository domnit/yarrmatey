// When scrolling reads a post: once its title is off the top, which `FeedView`
// sees. What follows is for those at the end, whose titles can't get there.
export const UNDER = 12 // px at a post's bottom with nothing in them

/** The last posts take turns, in order: how many of `n` had theirs, `x` into the
 *  `whole` space at the end, where the very last has its own. Any that are left
 *  there, since they were put back with less to scroll, or there's nothing to scroll, have theirs as it's
 *  pulled `pull` of `lift` on past it. */
export const turns = (n: number, x: number, whole: number, pull: number, lift: number) => {
  const part = (n: number, x: number, whole: number) =>
    whole <= 0 ? 0 : Math.min(n, Math.floor((n * Math.max(0, x)) / whole))
  const scrolled = whole > 0 && x >= whole - 1 ? n : part(n, x, whole) // it can stop short by part of a pixel
  return scrolled + part(n - scrolled, pull, lift)
}
