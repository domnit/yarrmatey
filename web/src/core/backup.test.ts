import { expect, test } from 'vitest'
import { aboutBackups } from './backup.ts'

const now = 1_800_000_000, day = 86400

test('asks for a backup only if nobody else makes them, and says when that stopped', () => {
  const says = (...a: [Parameters<typeof aboutBackups>[0], number]) => aboutBackups(...a, now)
  expect(says(null, now - 31 * day)).toMatchObject({ make: true })
  expect(says(null, now - 29 * day)).toBe(null)
  expect(says(null, 0)).toBe(null) // the app is new
  expect(says({ at: now - 5 * day }, now - 90 * day)).toBe(null) // this copy is old, which says nothing about them
  expect(says({ at: now - 5 * day, late: true }, now)).toEqual({ text: 'Backups have stopped. The last one was 5d ago.' })
  expect(says({ at: 0, late: true }, now)).toEqual({ text: 'Backups aren’t working.' })
})
