import { expect, test } from 'vitest'
import { when } from './format.ts'
import { aboutUpdate } from './update.ts'

const now = 1_800_000_000, app = { commit: 'a', checked: now - 300 }, newer = { ...app, passed: now - 7200, changes: 3 }
const say = (...a: [Parameters<typeof aboutUpdate>[0], Parameters<typeof aboutUpdate>[1]?, boolean?]) => aboutUpdate(a[0], a[1] ?? null, a[2] ?? false, now)

test('says whether there is a newer version', () => {
  expect(say({ commit: 'a' })).toBe('') // nobody knows
  expect(say(app)).toBe('Up to date, checked 5m ago')
  expect(say(newer)).toBe('3 changes, ready 2h ago')
  expect(say({ ...newer, changes: 1, passed: now - 5 })).toBe('1 change, ready just now')
  expect(say(newer, null, true)).toBe('Ready to open')
})

test('says how an update is going', () => {
  expect(say(newer, { state: 'running', at: now - 20 })).toBe('Downloading')
  expect(say(newer, { state: 'running', step: 'building', at: now - 130 })).toBe('Building · 2 min')
  expect(say(newer, { state: 'running', step: 'restarting', at: now + 90 })).toBe('Restarting') // this clock is behind
  expect(say(newer, { state: 'running', step: 'installing', at: now }, true)).toBe('Installing')
})

test('says that one failed, until there is another to try', () => {
  const failed = { state: 'failed', at: now - 3600 }
  expect(say(newer, failed)).toBe('Couldn’t be installed, 1h ago')
  expect(say({ commit: 'a' }, failed)).toBe('Couldn’t be installed, 1h ago')
  expect(say({ ...newer, passed: now - 60 }, failed)).toBe('3 changes, ready 1m ago')
  expect(say(app, failed)).toBe('Up to date, checked 5m ago')
  expect(say(newer, { state: 'failed' })).toBe('3 changes, ready 2h ago') // there never was one
})

test('a time in a sentence', () => {
  expect(when(now - 9 * 86400, now)).toMatch(/^on /)
})
