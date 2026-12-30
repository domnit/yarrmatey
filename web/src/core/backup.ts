import { when } from './format.ts'
import type { Backup } from './types.ts'

const MONTH = 30 * 24 * 3600

/** What the list says about backups, if anything. Where the server sends them
 *  elsewhere, only that it stopped. Otherwise that the owner's own, which
 *  `mine` is when they last made, is a month old. */
export function aboutBackups(sent: Backup | null, mine: number, now = Date.now() / 1000): { text: string; make?: boolean } | null {
  if (sent) return sent.late ? { text: sent.at ? `Backups have stopped. The last one was ${when(sent.at, now)}.` : 'Backups aren’t working.' } : null
  return mine && now - mine > MONTH ? { text: 'It’s been a month since your last backup.', make: true } : null
}
