import type { Item, Via } from './types.ts'

// Which links are likely to lead to something to read. The rest go straight to
// the browser, since nothing could be made of them here.

const NOT_READING = `youtube.com youtu.be vimeo.com twitch.tv tiktok.com spotify.com soundcloud.com podcasts.apple.com music.apple.com apps.apple.com play.google.com
  x.com twitter.com t.co facebook.com instagram.com threads.net threads.com bsky.app linkedin.com reddit.com redd.it news.ycombinator.com discord.com discord.gg t.me
  github.com gitlab.com docs.google.com drive.google.com maps.google.com maps.app.goo.gl figma.com
  amazon.com amzn.to ebay.com etsy.com imgur.com flickr.com giphy.com zoom.us eventbrite.com patreon.com ko-fi.com paypal.com`.split(/\s+/)
const FILE = /\.(pdf|epub|zip|gz|dmg|exe|apk|docx?|xlsx?|pptx?|csv|json|xml|rss|atom|jpe?g|png|gif|webp|avif|svg|mp3|m4a|ogg|wav|mp4|m4v|mov|webm)$/i

const PICTURE = /\.(jpe?g|png|gif|webp|avif|svg)$/i
// A page about a picture, on wikis (File:Cat.jpg) and where code is kept.
const ABOUT = /\/[^/:]+:[^/]*$|\/blob\//

// One post on X. internal/fetch/xpost.go has the same, and reads it.
const X_POST = /^https?:\/\/(?:(?:www|mobile)\.)?(?:x|twitter)\.com\/\w{1,15}\/status\/\d{1,19}\/?(?:[?#].*)?$/

// One post on Bluesky. internal/fetch/bluesky.go has the same, and reads it.
// One on Mastodon looks like any page, since that can be anywhere.
const SKY_POST = /^https?:\/\/(?:www\.)?bsky\.app\/profile\/[\w.:-]+\/post\/\w+\/?(?:[?#].*)?$/

/** `quoted` is whether it's in a quote. One of a post on X or Bluesky has its text
 *  already. So has the post it's in, `at`, which links to itself for its video. */
export function readable(link: string, quoted = false, at?: string): boolean {
  if (X_POST.test(link) || SKY_POST.test(link)) return !quoted && link !== at
  let u: URL
  try { u = new URL(link) } catch { return false }
  if (!/^https?:$/.test(u.protocol) || FILE.test(u.pathname)) return false
  if (u.pathname === '/' && !u.search) return false // a site, not something on it
  if (/^\/@[^/]+\/?$/.test(u.pathname)) return false // someone, as Mastodon's mentions are
  return !elsewhere(u.hostname)
}

const elsewhere = (host: string) => NOT_READING.some(s => host === s || host.endsWith('.' + s))

/** What two addresses of one site share: a.example.com and b.example.com are one. */
const owner = (link: string) => siteOf(link).split('.').slice(/\.(com?|org|net|ac|gov|edu)\.\w\w$/.test(siteOf(link)) ? -3 : -2).join('.')

/** Whether a post's own link leads to another site than its source's, as on a blog
 *  of links. In doubt it doesn't: the post itself may be all there is to read there. */
export const leadsAway = (link: string, site?: string) => !!site && URL.canParse(link) && URL.canParse(site) && owner(link) !== owner(site)

/** Whether a site could be a source, and isn't one of those at these addresses. */
export const couldFollow = (site: string, known: (string | undefined)[]) => !elsewhere(site) && !known.some(x => x && URL.canParse(x) && siteOf(x) === site)

/** Whether it likely leads to a picture. One that doesn't fails to load as one. */
export function picture(link: string): boolean {
  let u: URL
  try { u = new URL(link) } catch { return false }
  if (!/^https?:$/.test(u.protocol)) return false
  return PICTURE.test(u.pathname) ? !ABOUT.test(u.pathname) : u.hostname === 'pbs.twimg.com' && u.pathname.startsWith('/media/')
}

/** Pictures only ever come over https, as in posts. */
export const pictureAt = (link: string) => link.replace(/^http:/i, 'https:')

export const siteOf = (link: string) => new URL(link).hostname.replace(/^www\./, '')

/** The id of what a link leads to, on every device. It's below 0, so it's no
 *  post's in a source. This is cyrb53, which has 53 bits, as many as a number holds. */
export function linkId(link: string): number {
  let a = 0xdeadbeef, b = 0x41c6ce57
  for (const c of link.replace(/#.*/, '')) {
    a = Math.imul(a ^ c.codePointAt(0)!, 2654435761)
    b = Math.imul(b ^ c.codePointAt(0)!, 1597334677)
  }
  a = Math.imul(a ^ (a >>> 16), 2246822507) ^ Math.imul(b ^ (b >>> 13), 3266489909)
  b = Math.imul(b ^ (b >>> 16), 2246822507) ^ Math.imul(a ^ (a >>> 13), 3266489909)
  return -(4294967296 * (2097151 & b) + (a >>> 0)) || -1
}

const MOST = 10 // maxVia in internal/store/ingest.go is the same

/** The way to what a link in a post leads to. If it was on the way already, that
 *  ends there. The source is always the first, however long it gets. */
export function through(item: Item, source: string, link: string): Via[] {
  const { via = [], id, feed, title, excerpt, published } = item, to = linkId(link)
  const all = [...via, { item: id, feed: feed || undefined, source, title: title || excerpt?.slice(0, 80), link: item.link, published }]
  const at = all.findIndex(v => v.item === to)
  if (at >= 0) all.length = at
  return all.length > MOST ? [all[0], ...all.slice(1 - MOST)] : all
}

/** A post's title and address, and those of what led to it, the nearest first. */
export const credit = ({ title, link, via = [] }: Item) =>
  [title, link, ...via.toReversed().map(v => ['via', v.source, v.link !== link && v.link].filter(Boolean).join(' '))].filter(Boolean).join('\n')
