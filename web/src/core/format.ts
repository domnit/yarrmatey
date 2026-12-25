export function ago(seconds: number, now = Date.now() / 1000): string {
  const d = now - seconds
  if (d < 60) return 'now'
  if (d < 3600) return Math.floor(d / 60) + 'm'
  if (d < 86400) return Math.floor(d / 3600) + 'h'
  if (d < 7 * 86400) return Math.floor(d / 86400) + 'd'
  const then = new Date(seconds * 1000)
  const sameYear = then.getFullYear() === new Date(now * 1000).getFullYear()
  return then.toLocaleDateString(undefined, sameYear ? { month: 'short', day: 'numeric' } : { year: 'numeric', month: 'short' })
}

const isAge = (s: string) => /^\d+[mhd]$/.test(s)

/** The same with room for a word more: "3h ago", but a date as it is. */
export function posted(seconds: number, now = Date.now() / 1000): string {
  const s = ago(seconds, now)
  return isAge(s) ? s + ' ago' : s
}

/** The same in a sentence. */
export function when(seconds: number, now = Date.now() / 1000): string {
  const s = ago(seconds, now)
  return s === 'now' ? 'just now' : isAge(s) ? s + ' ago' : 'on ' + fullDate(seconds)
}

/** A length of time in seconds, like 1:02:03. */
export function clock(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds)), two = (n: number) => String(n).padStart(2, '0')
  return s < 3600 ? `${Math.floor(s / 60)}:${two(s % 60)}` : `${Math.floor(s / 3600)}:${two(Math.floor(s / 60) % 60)}:${two(s % 60)}`
}

/** How long a post takes to read, or nothing for one that shows in full. */
export const minutes = (characters: number) => (characters < 600 ? '' : `${Math.max(1, Math.round(characters / 1400))} min`)

/** How long something plays for. */
export const playtime = (seconds: number) => `${Math.max(1, Math.round(seconds / 60))} min`

/** How many characters of text cleaned HTML has, without its footnotes. */
export const textLength = (html: string) => html.replace(/<(sup|aside) data-note.*?<\/\1>/gs, '').replace(/<[^>]*>/g, '').replace(/&#?\w+;/g, '_').trim().length

export const fullDate = (seconds: number) =>
  new Date(seconds * 1000).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })

const errors: Record<string, string> = {
  timeout: 'This site took too long to answer.',
  dns: 'This site’s address couldn’t be found.',
  network: 'This site couldn’t be reached.',
  tls: 'This site’s security certificate isn’t valid.',
  blocked: 'This address isn’t allowed. Only public web addresses work.',
  redirects: 'This address redirects too many times.',
  too_large: 'This feed is larger than 10 MB.',
  too_many_items: 'This feed lists more than 20,000 posts.',
  not_feed: 'There’s no feed at this address.',
  parse: 'This feed is damaged or cut off. Your existing posts are kept.',
  internal: 'Something in this feed couldn’t be read.',
  storage: 'The server couldn’t save this feed.',
  exists: 'You already follow this source.',
  not_opml: 'That file isn’t an OPML subscription list.',
  offline: 'You’re offline. Try again when you’re connected.',
  update: 'The new version couldn’t be downloaded.',
  update_checking: 'The new version is still being tested. Try again in a few minutes.',
  update_refused: 'The new version didn’t pass its tests.',
  update_failed: 'The new version couldn’t be installed.',
  signed_out: 'Sign in to do this.',
}

/** Explains a fixed error code in plain words. */
export function errorText(code: string): string {
  if (errors[code]) return errors[code]
  if (/^http_(401|403|429)$/.test(code)) return 'This feed needs a login or is refusing requests.'
  if (code === 'http_404') return 'The feed isn’t at this address anymore.'
  if (code === 'http_410') return 'This feed has ended. Its posts are kept.'
  if (/^http_5/.test(code)) return 'This site is having problems.'
  return 'This feed couldn’t be loaded.'
}
