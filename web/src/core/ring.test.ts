import { describe, expect, test } from 'vitest'
import { pick, REACH, ring } from './ring.ts'

const far = (a: { x: number; y: number }, b: { x: number; y: number }) => Math.hypot(a.x - b.x, a.y - b.y)

describe('the menu around a held finger', () => {
  test('opens above the finger, where the hand doesn’t cover it', () => {
    const r = ring(5, 206, 500, 412, 839)
    expect(r.centre).toEqual({ x: 206, y: 500 })
    expect(r.points).toHaveLength(5)
    for (const p of r.points) {
      expect(p.y).toBeLessThanOrEqual(500.5)
      expect(far(p, r.centre)).toBeCloseTo(REACH)
    }
    expect(r.points[0].x).toBeLessThan(r.points[4].x) // reads left to right
  })
  test('is all on the display and never crowded, wherever the finger is', () => {
    for (const [w, h] of [[412, 839], [360, 640]]) for (const n of [2, 3, 4, 5]) {
      for (let x = 24; x < w; x += 20) for (let y = 60; y < h; y += 20) {
        const { points } = ring(n, x, y, w, h)
        for (const [i, p] of points.entries()) {
          expect(p.x).toBeGreaterThanOrEqual(38)
          expect(p.x).toBeLessThanOrEqual(w - 38)
          expect(p.y).toBeGreaterThanOrEqual(36)
          expect(p.y).toBeLessThanOrEqual(h - 56)
          for (const q of points.slice(i + 1)) expect(far(p, q)).toBeGreaterThan(74)
        }
      }
    }
  })
  test('picks what the finger is nearest, or nothing near the middle', () => {
    const r = ring(5, 206, 500, 412, 839)
    expect(pick(r, 206, 500)).toBe(-1)
    expect(pick(r, 206, 470)).toBe(-1)
    expect(pick(r, 206, 420)).toBe(2)
    expect(pick(r, 206, 300)).toBe(2) // overshooting still counts
    expect(pick(r, 130, 500)).toBe(0)
    expect(pick(r, 206, 640)).toBe(-1) // the other way
  })
})
