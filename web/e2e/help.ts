import { expect, type Locator, type Page } from '@playwright/test'

/** Long posts start collapsed, so that a test can open the one it's about, unless `posts` says otherwise. */
export async function start(page: Page, profile = 'small', path = '/', posts = 'collapsed') {
  await page.addInitScript(posts => { if (localStorage.getItem('posts') === null) localStorage.setItem('posts', posts) }, posts)
  await page.request.get('/test/reset?profile=' + profile)
  await page.goto(path)
  if (profile !== 'empty') await expect(page.locator('li[data-feed]').first()).toBeVisible({ timeout: 15000 })
  // The first sync arrives in parts. Wait until rows stop moving.
  await page.evaluate(async () => {
    const at = () => [...document.querySelectorAll('#sources section, #sources li')].map(e => Math.round(e.getBoundingClientRect().y)).join()
    for (let last = '', same = 0; same < 6; await new Promise(requestAnimationFrame)) {
      const now = at()
      same = now === last ? same + 1 : 0
      last = now
    }
  })
}

/** A real touch drag, so browser gesture rules apply. */
export async function drag(page: Page, from: [number, number], to: [number, number], opts: { lift?: boolean; ms?: number } = {}) {
  const cdp = await page.context().newCDPSession(page)
  const at = (x: number, y: number) => [{ x, y, id: 1 }]
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: at(...from) })
  const steps = 12
  for (let i = 1; i <= steps; i++) {
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: at(from[0] + ((to[0] - from[0]) * i) / steps, from[1] + ((to[1] - from[1]) * i) / steps) })
    await page.waitForTimeout((opts.ms ?? 240) / steps)
  }
  if (opts.lift !== false) await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
}

export async function swipe(page: Page, on: Locator, way: 'left' | 'right') {
  const b = (await on.boundingBox())!
  const y = b.y + Math.min(b.height / 2, 200)
  await drag(page, way === 'right' ? [80, y] : [330, y], way === 'right' ? [330, y] : [80, y])
  await page.waitForTimeout(400) // Chrome ignores taps right after a flick
}

export const row = (page: Page, name: string) => page.locator('li[data-feed]', { has: page.locator('.name', { hasText: new RegExp(`^${name}$`) }) })

/** Opens a source, and waits for it to have slid in. A tap on something in it
 *  that still moves would scroll it to its end first, which reads it. */
export async function open(page: Page, name: string) {
  await row(page, name).locator('.main').tap()
  await page.waitForTimeout(260)
}

/** Catch up goes in the list's order, for what needs a certain card first. Call
 *  it before `start`. */
export const unshuffled = (page: Page) => page.addInitScript(() => { Math.random = () => 0.5 })

/** Opens Catch up or Read later, and waits for it to have slid in. */
export async function goTo(page: Page, name: 'Catch up' | 'Read later') {
  await page.locator('.places button', { hasText: name }).tap()
  await expect(title(page)).toHaveText(name)
  await page.waitForTimeout(260)
}

/** Goes back, and waits for what closes to be gone. Until then a test can
 *  still find it, and lose it a moment later. */
export async function goBack(page: Page) {
  const open = await page.locator('.layer:not(.leaving)').count()
  await page.goBack()
  await expect(page.locator('.layer')).toHaveCount(open - 1)
}

/** The button over the list that shows every source in it. */
export const showsAll = (page: Page) => page.getByRole('button', { name: 'All sources' })

/** Shows the sources with nothing new as well. */
export async function unfold(page: Page) {
  await expect(page.locator('li[data-feed]').first()).toBeVisible()
  await showsAll(page).evaluate((b: HTMLElement) => { if (b.getAttribute('aria-pressed') !== 'true') b.click() })
  await expect(showsAll(page)).toHaveAttribute('aria-pressed', 'true')
  await page.waitForTimeout(260)
}

/** Notes what the app asks the browser to open, and the titles it leaves to it,
 *  instead of opening them. */
export const opens = (page: Page) => page.addInitScript(() => {
  const w = window as any
  w.opened = []
  w.open = (u?: string | URL) => { w.opened.push(String(u)); return null }
  addEventListener('click', e => {
    const a = (e.target as Element).closest<HTMLAnchorElement>('h3 a')
    if (!a || e.defaultPrevented) return
    e.preventDefault()
    w.opened.push(a.href)
  })
})
export const opened = (page: Page) => page.evaluate(() => (window as any).opened)

export const undo = (page: Page) => page.locator('.toast button')

/** The current card, not the ones behind it or flying away. */
export const card = (page: Page) => page.locator('.card.front')

/** Holds a finger down so a test can look at the screen half way through. */
export async function finger(page: Page, x: number, y: number) {
  const cdp = await page.context().newCDPSession(page)
  const send = (type: 'touchStart' | 'touchMove' | 'touchEnd', at?: [number, number]) =>
    cdp.send('Input.dispatchTouchEvent', { type, touchPoints: at ? [{ x: at[0], y: at[1], id: 1 }] : [] })
  let now: [number, number] = [x, y]
  await send('touchStart', now)
  return {
    /** Moves there in small steps, then rests, so letting go is not a flick. */
    async to(x: number, y: number) {
      const from = now
      for (let i = 1; i <= 8; i++) {
        await send('touchMove', now = [from[0] + ((x - from[0]) * i) / 8, from[1] + ((y - from[1]) * i) / 8])
        await page.waitForTimeout(16)
      }
      await page.waitForTimeout(130)
      await send('touchMove', now)
      await page.waitForTimeout(40)
    },
    lift: () => send('touchEnd'),
  }
}

/** Where something is drawn, transforms included. */
export const place = (l: Locator) => l.evaluate(e => { const b = e.getBoundingClientRect(); return { x: b.x + b.width / 2, y: b.y + b.height / 2, w: b.width, h: b.height } })

/** Notes every place things are drawn, from now on. What it returns gives them
 *  so far, to poll. Movements play slowly from here, or a busy computer would
 *  draw too few frames of one to tell. */
export async function track(page: Page, what: string) {
  const cdp = await page.context().newCDPSession(page)
  await cdp.send('Animation.enable')
  await cdp.send('Animation.setPlaybackRate', { playbackRate: 0.2 })
  const all = await page.evaluateHandle(what => {
    const all: { x: number; y: number }[] = []
    const look = () => {
      for (const e of document.querySelectorAll(what)) { const b = e.getBoundingClientRect(); all.push({ x: Math.round(b.x), y: Math.round(b.y) }) }
      requestAnimationFrame(look)
    }
    look()
    return all
  }, what)
  return () => all.jsonValue()
}

export const seen = (l: Locator) => l.evaluate(e => Number(getComputedStyle(e).opacity))

/** Scrolls a feed to its end, a little at a time, as more of it loads. */
export const toEnd = (page: Page) => page.locator('.scroll.feed').evaluate(async (e: Element) => {
  for (let same = 0, last = -1; same < 8; await new Promise(r => setTimeout(r, 30))) {
    e.scrollTop += e.clientHeight * 0.8
    same = e.scrollTop === last ? same + 1 : 0
    last = e.scrollTop
  }
})

/** What an open post has once it's saved. */
export const isSaved = (post: Locator) => post.getByLabel('Remove from Read later')

/** Reads a feed to its end and pulls on past it, which closes it. */
export async function finish(page: Page) {
  const open = await page.locator('.layer:not(.leaving)').count()
  await toEnd(page)
  await page.waitForTimeout(300)
  await drag(page, [200, 600], [200, 380])
  await expect(page.locator('.layer')).toHaveCount(open - 1)
}

/** A minute of silence. */
export function wav() {
  const n = 60 * 8000, b = Buffer.alloc(44 + n, 128)
  b.write('RIFF', 0); b.writeUInt32LE(36 + n, 4); b.write('WAVEfmt ', 8); b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22)
  b.writeUInt32LE(8000, 24); b.writeUInt32LE(8000, 28); b.writeUInt16LE(1, 32); b.writeUInt16LE(8, 34); b.write('data', 36); b.writeUInt32LE(n, 40)
  return b
}

// --- In a wide window, with a mouse and keys ---

export const desk = { viewport: { width: 1440, height: 900 }, isMobile: false, hasTouch: false, deviceScaleFactor: 1 }
const pane = '.pane:not([inert])'
export const title = (page: Page) => page.locator(pane + ' .bar h1').last()
export const click = (page: Page, name: string) => row(page, name).locator('.main').click()
export const post = (page: Page, text: string) => page.locator(pane + ' article', { hasText: text })
/** The current post's title. */
export const cur = (page: Page) => page.locator(pane + ' article.cur h3')
export const front = async (page: Page) => (await page.locator('.card.front h2').textContent())!
export const menu = (page: Page) => page.locator('.layer:not(.leaving) .sheet')
/** What has the focus, in a word or two. */
export const focus = (page: Page) => page.evaluate(() => {
  const e = document.activeElement as HTMLElement
  if (e === document.body) return 'nothing'
  if (e.closest('[inert]')) return 'something out of reach'
  if (e.classList.contains('swipe')) return 'post ' + e.querySelector('h3')!.textContent
  if (e.classList.contains('title')) return 'card ' + e.querySelector('h2')!.textContent
  if (e.dataset.row) return 'row ' + (e.querySelector('h2, .name') ?? e).textContent
  return e.getAttribute('aria-label') ?? (e.classList.contains('scroll') ? 'screen' : e.textContent)
})
