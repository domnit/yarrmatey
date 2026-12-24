// Where the choices go around a held finger, and which one it means.
export interface Point { x: number; y: number }
export interface Ring { centre: Point; points: Point[] }

export const REACH = 106 // px from the finger to a choice
const STEP = 45 // degrees between choices, enough that their labels don't touch
const LEFT = 40, TOP = 40, BOTTOM = 60 // room a choice needs, with its label below

const WAYS = [-90, -60, -120, -30, -150, 0, 180, 30, 150, 60, 120, 90] // up first, down last

function fan(n: number, c: Point, way: number): Point[] {
  const points = Array.from({ length: n }, (_, i) => {
    const a = ((way + (i - (n - 1) / 2) * STEP) * Math.PI) / 180
    return { x: c.x + REACH * Math.cos(a), y: c.y + REACH * Math.sin(a) }
  })
  // Left to right, or top to bottom when it opens sideways.
  const side = Math.abs(Math.cos((way * Math.PI) / 180)) > 0.8
  return points.sort((a, b) => (side ? a.y - b.y : a.x - b.x))
}

/** Fans the choices out around the finger, away from the edges of the display. */
export function ring(n: number, x: number, y: number, width: number, height: number): Ring {
  const over = (points: Point[]): Point => {
    const xs = points.map(p => p.x), ys = points.map(p => p.y)
    return {
      x: Math.max(0, LEFT - Math.min(...xs)) - Math.max(0, Math.max(...xs) - (width - LEFT)),
      y: Math.max(0, TOP - Math.min(...ys)) - Math.max(0, Math.max(...ys) - (height - BOTTOM)),
    }
  }
  const centre = { x, y }
  for (const way of WAYS) {
    const points = fan(n, centre, way), o = over(points)
    if (!o.x && !o.y) return { centre, points }
  }
  // In a corner nothing fits around the finger, so the whole fan moves over.
  const points = fan(n, centre, -90), o = over(points)
  return { centre: { x: x + o.x, y: y + o.y }, points: points.map(p => ({ x: p.x + o.x, y: p.y + o.y })) }
}

/** The choice nearer to the finger than the middle is, or -1. */
export function pick(r: Ring, x: number, y: number): number {
  const far = (p: Point) => Math.hypot(p.x - x, p.y - y)
  let best = -1, least = far(r.centre)
  r.points.forEach((p, i) => { if (far(p) < least) { least = far(p); best = i } })
  return best
}
