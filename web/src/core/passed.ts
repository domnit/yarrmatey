// When scrolling reads a post: once its title is off the top, which `FeedView`
// sees. What follows is for those at the end, whose titles can't get there.
export const UNDER = 12 // px at a post's bottom with nothing in them

/** The last posts take turns, evenly over what
 *  can still be scrolled and pulled. How many of `n` had theirs at `x` of `whole`. */
export const turns = (n: number, x: number, whole: number) =>
  whole > 0 ? Math.min(n, Math.floor((n * Math.max(0, x)) / whole + 0.02)) : 0
