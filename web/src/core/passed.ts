// When scrolling reads a post.
const GONE = 0.2 // of a post that must have left the top
const UP = 48 // px its end must have come up from the bottom
export const UNDER = 12 // px at a post's bottom with nothing in them

/** Whether a post was gone through, from where it is in a display this tall. */
export const passed = (top: number, bottom: number, height: number) =>
  bottom <= UNDER || (bottom <= height - UP && -top >= (bottom - top) * GONE)

/** The last posts can't get that far. They take turns instead, evenly over what
 *  can still be scrolled and pulled. How many of `n` had theirs at `x` of `whole`. */
export const turns = (n: number, x: number, whole: number) =>
  whole > 0 ? Math.min(n, Math.floor((n * Math.max(0, x)) / whole + 0.02)) : 0
