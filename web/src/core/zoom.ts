// Where a picture is while it's looked at closely. It's drawn around the middle
// of its room: `s` times as big as when all of it shows, and moved by x and y.

export interface View { s: number; x: number; y: number }
interface Size { w: number; h: number }

export const WHOLE: View = { s: 1, x: 0, y: 0 }

/** Goes to another size. What was at one place is then at the other, or still there. */
export const toward = (v: View, s: number, x: number, y: number, toX = x, toY = y): View =>
  ({ s, x: toX - ((x - v.x) * s) / v.s, y: toY - ((y - v.y) * s) / v.s })

/** The nearest one that leaves no gap where there could be picture. */
export function bound({ s, x, y }: View, size: Size, room: Size, most: number): View {
  if (s <= 1) return WHOLE
  s = Math.min(s, most)
  const fit = (at: number, long: number, has: number) => {
    const edge = (long - has) / 2 // how far it goes until its edge is at the room's
    return edge <= 0 ? 0 : Math.max(-edge, Math.min(edge, at))
  }
  return { s, x: fit(x, size.w * s, room.w), y: fit(y, size.h * s, room.h) }
}

/** As close as it goes: every pixel of it is then two wide. */
export const closest = (size: Size, natural: number) => Math.max(4, (2 * natural) / size.w)

/** How close a double tap goes. A long picture fills the room from side to side. */
export const near = (size: Size, room: Size, most: number) => Math.min(most, Math.max(2.5, room.w / size.w, room.h / size.h))
