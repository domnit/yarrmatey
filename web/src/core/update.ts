// What Settings says about newer versions of the app.
import { when } from './format.ts'
import type { App, Progress } from './types.ts'

const steps: Record<string, string> = { building: 'Building', installing: 'Installing', restarting: 'Restarting' }

/** One line on where things are. `fresh` is a newer version that's already on
 *  this device, and `last` how the server's last update went or is going. */
export function aboutUpdate(app: App, last: Progress | null, fresh: boolean, now = Date.now() / 1000): string {
  if (last?.state === 'running') {
    const min = Math.floor((now - (last.at ?? now)) / 60)
    return (steps[last.step ?? ''] ?? 'Downloading') + (min > 0 ? ` · ${min} min` : '')
  }
  if (fresh) return 'Ready to open'
  const { checked, passed = 0, changes } = app
  if (last?.state === 'failed' && last.at && last.at > passed && (changes || !checked)) return `Couldn’t be installed, ${when(last.at, now)}`
  if (changes) return `${changes} ${changes === 1 ? 'change' : 'changes'}, ready ${when(passed, now)}`
  return checked ? `Up to date, checked ${when(checked, now)}` : ''
}
