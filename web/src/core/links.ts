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

/** `quoted` is whether it's in a quote. One of a post on X has its text already. */
export function readable(link: string, quoted = false): boolean {
  if (X_POST.test(link)) return !quoted
  let u: URL
  try { u = new URL(link) } catch { return false }
  if (!/^https?:$/.test(u.protocol) || FILE.test(u.pathname)) return false
  if (u.pathname === '/' && !u.search) return false // a site, not something on it
  return !NOT_READING.some(s => u.hostname === s || u.hostname.endsWith('.' + s))
}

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
