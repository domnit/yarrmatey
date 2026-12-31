// When scrolling reads a post: once its title is off the top, which `FeedView`
// sees. What follows is for those at the end, whose titles can't get there.
export const UNDER = 12 // px at a post's bottom with nothing in them

/** The last posts take turns, in order: how many of `n` had theirs, `x` into the
 *  `whole` space at the end and pulled `pull` of `lift` on past it. All but the
 *  very last have theirs in the space, so any of them can be the last one that's
 *  read. That one takes the pull, or the end of the space if there's no pulling
 *  (`lift` is 0). */
export const turns = (n: number, x: number, whole: number, pull: number, lift: number) => {
  const part = (n: number, x: number, whole: number) => whole > 0 ? Math.min(n, Math.floor((n * Math.max(0, x)) / whole + 0.02)) : 0
  const scrolled = Math.min(part(n, x, whole), lift ? Math.max(0, n - 1) : n)
  return scrolled + part(n - scrolled, pull, lift)
}
