// Pictures, looked at closely.
import { expect, test, type Page } from '@playwright/test'
import { click, desk, drag, focus, goBack, open, place, start, title, unfold } from './help.ts'

const top = (page: Page) => page.locator('.layer:not(.leaving)').last()
const picture = (page: Page) => top(page).locator('.moves img:not(.coming)')
const says = (page: Page) => top(page).locator('.says')
const svg = (w: number, h: number) => ({ contentType: 'image/svg+xml', body: `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}"><rect width="100%" height="100%" fill="teal"/></svg>` })
const opened = (page: Page) => page.evaluate(() => (window as any).opened)

test.beforeEach(async ({ page }) => {
  await page.route('https://example.com/**', r => r.abort())
  await page.route('https://example.com/cat.png', r => r.fulfill(svg(300, 2000)))
  await page.route('https://example.com/full*', r => r.fulfill(svg(2000, 1500)))
  await page.route('https://example.com/photo', r => r.fulfill(svg(2000, 1500)))
  await page.addInitScript(() => { (window as any).opened = []; window.open = ((u: string) => { (window as any).opened.push(u); return null }) as any })
})

/** Opens the first post with a picture, and puts something at its start. */
async function begin(page: Page, html = '') {
  await start(page)
  await unfold(page)
  await open(page, 'Pictures')
  const post = page.locator('.feed article').first()
  await post.getByRole('button', { name: 'Show more' }).tap()
  await page.waitForTimeout(260)
  if (html) await post.locator('.html').evaluate((e: Element, html) => e.insertAdjacentHTML('afterbegin', html), html)
  return post
}
/** Opens a large one from a link, and waits for it to lie still. */
async function large(page: Page) {
  await begin(page, '<p><a href="http://example.com/full.jpg">large</a></p>')
  await page.locator('.feed .html a', { hasText: 'large' }).tap()
  await expect(title(page)).toHaveText('example.com')
  await expect(top(page).getByLabel('Loading')).toHaveCount(0)
  await page.waitForTimeout(260)
  return place(picture(page))
}
const settled = (page: Page) => page.waitForTimeout(260)

test('tapping a picture shows it whole with what it says, once all of its post shows', async ({ page }) => {
  await start(page)
  await unfold(page)
  await open(page, 'Pictures')
  const post = page.locator('.feed article').first(), small = post.locator('.html img')
  await expect(post.getByRole('button', { name: 'Show more' })).toBeVisible()
  await small.tap({ position: { x: 100, y: 100 } })
  await expect(post).toHaveClass(/open/)
  await expect(page.locator('.layer')).toHaveCount(1)
  await settled(page)
  await small.tap({ position: { x: 100, y: 100 } })
  await expect(says(page)).toHaveText('A cat asleep on a keyboard')
  await settled(page)
  await expect(picture(page)).toBeInViewport({ ratio: 1 })
  await drag(page, [80, 400], [330, 400]) // a swipe goes back, as anywhere
  await expect(title(page)).toHaveText('Pictures')
  await expect(post).toHaveClass(/open/)
})

test('one finger looks closer, moves it, and can’t lose it', async ({ page }) => {
  const was = await large(page)
  const twice = async (x: number, y: number) => { await page.touchscreen.tap(x, y); await page.touchscreen.tap(x, y) }
  await twice(200, 450)
  await settled(page)
  const near = await place(picture(page))
  expect(near.w).toBeGreaterThan(was.w * 2)
  await drag(page, [80, 450], [330, 450]) // moves it, and doesn't go back
  await settled(page)
  const moved = await place(picture(page))
  expect(moved.x).toBeGreaterThan(near.x + 100)
  await drag(page, [60, 450], [380, 450])
  await settled(page)
  const edge = await place(picture(page))
  expect(edge.x - edge.w / 2).toBeCloseTo(0, 0)
  await expect(title(page)).toHaveText('example.com')
  await twice(200, 450)
  await settled(page)
  expect(await place(picture(page))).toEqual(was)
  // A tap, and then holding and sliding down.
  await page.touchscreen.tap(200, 400)
  await drag(page, [200, 400], [200, 560], { ms: 400 })
  await settled(page)
  const slid = await place(picture(page))
  expect(slid.w).toBeGreaterThan(was.w * 1.8)
  await page.touchscreen.tap(200, 560)
  await drag(page, [200, 560], [200, 200], { ms: 400 })
  await settled(page)
  expect(await place(picture(page))).toEqual(was)
})

test('a tap hides and shows what it says, and two taps only look closer', async ({ page }) => {
  await begin(page)
  await page.locator('.feed article .html > img').first().tap({ position: { x: 100, y: 100 } })
  await settled(page)
  const hidden = () => says(page).evaluate((e: HTMLElement) => e.inert)
  const tap = async () => { await page.touchscreen.tap(200, 300); await page.waitForTimeout(400) }
  const twice = async () => { await page.touchscreen.tap(200, 300); await page.touchscreen.tap(200, 300); await page.waitForTimeout(400) }
  const was = await place(picture(page))
  await twice()
  expect(await hidden()).toBe(true)
  await tap()
  expect(await hidden()).toBe(false)
  await twice()
  expect(await hidden()).toBe(false)
  await tap()
  expect(await hidden()).toBe(true)
  expect(await place(picture(page))).toEqual(was)
  // Put away, it stays away, and two taps don't even touch it.
  await says(page).evaluate((e: Element) => { new MutationObserver(() => { (window as any).turned = true }).observe(e, { attributeFilter: ['inert'] }) })
  await twice()
  expect((await place(picture(page))).w).toBeGreaterThan(was.w * 2)
  await twice()
  expect(await place(picture(page))).toEqual(was)
  expect(await hidden()).toBe(true)
  expect(await page.evaluate(() => (window as any).turned)).toBeUndefined()
})

test('two fingers do too, and what’s between them stays there', async ({ page }) => {
  const was = await large(page)
  const cdp = await page.context().newCDPSession(page)
  const send = (type: 'touchStart' | 'touchMove' | 'touchEnd', ...xs: number[]) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: xs.map((x, id) => ({ x, y: was.y, id })) })
  await send('touchStart', 150)
  await send('touchStart', 150, 250)
  for (let i = 1; i <= 10; i++) await send('touchMove', 150 - i * 10, 250 + i * 10)
  await send('touchEnd', 250 + 100)
  await send('touchEnd')
  await settled(page)
  const now = await place(picture(page))
  expect(now.w / was.w).toBeCloseTo(3, 0)
  expect((200 - now.x) / now.w).toBeCloseTo((200 - was.x) / was.w, 1)
  await expect(title(page)).toHaveText('example.com')
})

test('a link that leads to a picture opens it, whatever its address says', async ({ page }) => {
  const post = await begin(page, '<p><a href="https://example.com/photo">a photo</a> <a href="https://example.com/not.png">not one</a> <a href="https://example.com/full.png"><img src="https://example.com/cat.png" alt="A thumb" width="90" height="60"></a></p>')
  await post.locator('.html a', { hasText: 'a photo' }).tap()
  await expect(picture(page)).toHaveAttribute('src', 'https://example.com/photo')
  await expect(picture(page)).toBeVisible()
  await goBack(page)
  // The small one is there until the large one is.
  let go = () => {}
  await page.route('https://example.com/full.png', async r => { await new Promise<void>(ok => { go = ok }); await r.fulfill(svg(2000, 1500)) })
  await post.locator('.html a img').tap()
  await expect(picture(page)).toHaveAttribute('src', 'https://example.com/cat.png')
  await expect(says(page)).toHaveText('A thumb')
  go()
  await expect(picture(page)).toHaveAttribute('src', 'https://example.com/full.png')
  await goBack(page)
  expect(await opened(page)).toEqual([])
  // What isn't one after all goes to the browser.
  await post.locator('.html a', { hasText: 'not one' }).tap()
  await expect.poll(() => opened(page)).toEqual(['https://example.com/not.png'])
  await expect(title(page)).toHaveText('Pictures')
  await page.evaluate(() => Object.defineProperty(navigator, 'userActivation', { value: { isActive: false } })) // as after some seconds
  await settled(page)
  await post.locator('.html a', { hasText: 'not one' }).tap()
  await top(page).getByRole('button', { name: 'Open', exact: true }).tap()
  expect(await opened(page)).toHaveLength(2)
})

test('a lot of words fold under it, and open over it', async ({ page }) => {
  const post = await begin(page)
  await post.locator('.html > img').evaluate((e: Element) => { (e as HTMLImageElement).alt = 'Some words that go on. '.repeat(40) })
  await post.locator('.html > img').tap({ position: { x: 100, y: 100 } })
  await settled(page)
  const was = await place(picture(page)), few = await place(says(page))
  await says(page).getByRole('button').tap()
  await expect.poll(async () => (await place(says(page))).h).toBeGreaterThan(few.h * 2)
  expect(await place(picture(page))).toEqual(was)
})

test.describe('with a mouse and keys', () => {
  test.use(desk)
  test('a click opens it, the wheel and keys look closer, and the focus comes back', async ({ page }) => {
    await start(page)
    await unfold(page)
    await click(page, 'Pictures')
    const post = top(page).locator('article').first()
    await post.getByRole('button', { name: 'Show more' }).click()
    await post.locator('.html img').focus()
    await page.keyboard.press('Enter')
    await expect(says(page)).toHaveText('A cat asleep on a keyboard')
    await settled(page)
    const was = await place(picture(page))
    await page.keyboard.press('+')
    await expect.poll(async () => (await place(picture(page))).w).toBeCloseTo(was.w * 1.5, 0)
    await page.keyboard.press('0')
    await expect.poll(() => place(picture(page))).toEqual(was)
    await page.mouse.move(was.x + 10, was.y + 100)
    await page.mouse.wheel(0, -500)
    await expect.poll(async () => (await place(picture(page))).w).toBeGreaterThan(was.w * 2)
    await page.keyboard.press('Escape')
    await expect(title(page)).toHaveText('Pictures')
    expect(await focus(page)).not.toMatch(/nothing|out of reach/)
    await post.locator('.html img').click({ position: { x: 100, y: 100 } })
    await expect(says(page)).toBeVisible()
  })
})
