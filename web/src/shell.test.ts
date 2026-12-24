// An installed app keeps its stored files until the version changes, so every
// one of them has to count towards it.
import { expect, test, vi } from 'vitest'
import type { Plugin, UserConfig } from 'vite'
import config from '../vite.config.ts'

const disk = vi.hoisted(() => new Map<string, string>())
vi.mock('node:fs', () => ({ readFileSync: (f: string) => disk.get(f) ?? 'as it was' }))

function shell(): { version: string; files: string[] } {
  const sw = { type: 'chunk', code: '' }
  const plugin = ((config as UserConfig).plugins as Plugin[]).find(p => p.name === 'app-shell')!
  const { handler } = plugin.generateBundle as unknown as { handler: (o: unknown, b: unknown) => void }
  handler(null, { 'index.html': { type: 'asset', source: '<p>' }, 'sw.js': sw })
  return JSON.parse(sw.code.replace('self.__SHELL=', '').replace(/;$/, '').replace('version:', '"version":').replace('files:', '"files":'))
}

test('a change to any stored file makes a new version', () => {
  const was = shell()
  const stored = was.files.filter(f => f !== '/')
  expect(stored).toContain('/icon-192.png')
  for (const f of stored) {
    disk.set('public' + f, 'changed')
    expect(shell().version, f).not.toBe(was.version)
    disk.clear()
  }
})
