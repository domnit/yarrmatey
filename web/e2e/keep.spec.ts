// What's kept when a post closes: how far it was read, and what's playing.
import { expect, test, type Page } from '@playwright/test'
import { VERSION } from '../src/core/version.ts'
import { desk, drag, goBack, goTo, isSaved, open, start, swipe, title, unfold, wav } from './help.ts'

const top = (page: Page) => page.locator('.layer').last()
const later = (page: Page) => page.locator('.layer[data-row=later] article')

test.describe('a long saved post', () => {
  const first = (page: Page) => top(page).locator('.scroll').evaluate(el => {
    const edge = el.getBoundingClientRect().top, p = [...el.querySelectorAll('.html p')].find(x => x.getBoundingClientRect().bottom > edge)!
    return { text: p.textContent!.slice(0, 14), y: Math.round(p.getBoundingClientRect().top - edge) }
  })
  const scroll = (page: Page, y: number) => top(page).locator('.scroll').evaluate((el, y) => { el.scrollTop = y }, y)
  const read = async (page: Page) => {
    await later(page).locator('.excerpt').tap()
    await expect(top(page).locator('.html')).toBeVisible()
    await page.waitForTimeout(300)
  }
  const saved = async (page: Page) => {
    await start(page, 'talks')
    await open(page, 'Essays')
    await swipe(page, page.locator('article', { hasText: 'Essays post 2' }), 'left')
    await goBack(page)
    await goTo(page, 'Read later')
    await read(page)
  }

  test('opens where it was left, even after the app was closed', async ({ page }) => {
    await saved(page)
    expect((await first(page)).text).toBe('It begins.')
    await scroll(page, 4000)
    await page.waitForTimeout(400)
    const was = await first(page)
    expect(was.text).toMatch(/^Paragraph/)
    await goBack(page)
    await read(page)
    expect(await first(page)).toEqual(was)
    await page.goto('/')
    await goTo(page, 'Read later')
    await read(page)
    expect(await first(page)).toEqual(was)
  })

  test('opens where it was when it was saved in its source', async ({ page }) => {
    await start(page, 'talks')
    await open(page, 'Essays')
    const post = page.locator('.feed article', { hasText: 'Essays post 2' })
    await post.getByRole('button', { name: 'Show more' }).tap()
    await expect(post.locator('.html')).toBeVisible()
    await page.waitForTimeout(300)
    const to = (end: boolean) => post.evaluate((e: HTMLElement, end) => { const list = e.closest('.scroll')!; list.scrollTop = e.offsetTop + (end ? e.offsetHeight - list.clientHeight + 20 : 1500) }, end)
    await to(false)
    const was = await first(page)
    expect(was.text).toMatch(/^Paragraph/)
    await swipe(page, page.locator('.feed'), 'left')
    await expect(isSaved(post)).toHaveCount(1)
    await goBack(page)
    await goTo(page, 'Read later')
    await read(page)
    const now = await first(page)
    expect(now.text).toBe(was.text)
    expect(Math.abs(now.y - was.y)).toBeLessThanOrEqual(2)
    // At its end, it was read.
    await goBack(page)
    await goBack(page)
    await unfold(page)
    await open(page, 'Essays')
    await post.getByRole('button', { name: 'Show more' }).tap()
    await expect(post.locator('.html')).toBeVisible()
    await page.waitForTimeout(300)
    await to(true)
    await swipe(page, page.locator('.feed'), 'left')
    await expect(isSaved(post)).toHaveCount(0)
    await swipe(page, page.locator('.feed'), 'left')
    await expect(isSaved(post)).toHaveCount(1)
    await goBack(page)
    await goTo(page, 'Read later')
    await read(page)
    expect((await first(page)).text).toBe('It begins.')
  })

  test('goes on from there on another device, inside a long list too', async ({ page, browser }) => {
    await start(page, 'talks')
    await unfold(page)
    await open(page, 'Lists')
    await swipe(page, page.locator('article', { hasText: 'Lists post 1' }), 'left')
    await goBack(page)
    await goTo(page, 'Read later')
    await read(page)
    const edge = (p: Page) => top(p).locator('.scroll').evaluate(el => {
      const y = el.getBoundingClientRect().top, li = [...el.querySelectorAll('.html li')].find(x => x.getBoundingClientRect().bottom > y)!
      return li.textContent!.slice(0, 8)
    })
    await scroll(page, 3000)
    await page.waitForTimeout(400)
    const was = await edge(page)
    expect(was).toMatch(/^Item \d\d/)
    await goBack(page)
    const known = async () => (await (await page.request.get('/api/sync?since=0', { headers: { 'X-Reader': '1', 'X-App-Version': String(VERSION) } })).json()).saved[0].place
    await expect.poll(known, { timeout: 10000 }).toHaveLength(3)
    const other = await (await browser.newContext({ ...desk, baseURL: new URL(page.url()).origin })).newPage()
    await other.goto('/')
    await other.locator('.places button', { hasText: 'Read later' }).click()
    await other.locator('article .excerpt').click()
    await expect(top(other).locator('.html')).toBeVisible()
    await expect.poll(() => edge(other)).toBe(was)
    await other.context().close()
  })

  test('stays there when a picture before it turns up', async ({ page }) => {
    let send = () => {}
    const asked = new Promise<void>(ok => { send = ok })
    await page.route('https://example.com/late.png', async r => {
      await asked
      await r.fulfill({ contentType: 'image/svg+xml', body: '<svg xmlns="http://www.w3.org/2000/svg" width="300" height="700"/>' })
    })
    await saved(page)
    await scroll(page, 1500)
    await page.waitForTimeout(400)
    await goBack(page)
    await read(page)
    const was = await first(page), high = await top(page).locator('.scroll').evaluate(e => e.scrollHeight)
    send()
    await expect.poll(() => top(page).locator('.scroll').evaluate(e => e.scrollHeight)).toBeGreaterThan(high + 500)
    await page.waitForTimeout(100)
    expect(await first(page)).toEqual(was)
  })

  test('starts again once it was read to its end', async ({ page }) => {
    await saved(page)
    await scroll(page, 1e6)
    await page.waitForTimeout(400)
    await goBack(page)
    await read(page)
    expect((await first(page)).text).toBe('It begins.')
  })
})

test.describe('something to listen to', () => {
  const bar = (page: Page) => page.locator('.playing:not(.leaving)')
  const talk = (page: Page, n: number) => page.locator('.feed article', { hasText: `Talks post ${n}` })
  const to = (page: Page, s: number) => bar(page).getByRole('slider').evaluate((e: HTMLInputElement, s) => { e.value = String(s); e.dispatchEvent(new Event('input', { bubbles: true })) }, s)
  const at = (page: Page) => bar(page).getByRole('slider').evaluate((e: HTMLInputElement) => Number(e.value))
  const begin = async (page: Page) => {
    await page.route('https://example.com/*.wav', r => r.fulfill({ contentType: 'audio/wav', body: wav(), headers: { 'Accept-Ranges': 'bytes' } }))
    await start(page, 'talks')
  }

  test('its button spins until it can be heard', async ({ page }) => {
    await begin(page)
    let go = () => {}
    const held = new Promise<void>(ok => { go = ok })
    await page.route('https://example.com/*.wav', async r => { await held; await r.fallback() })
    const spins = page.locator(':is(article, .playing) .spin')
    await open(page, 'Talks')
    await talk(page, 2).getByRole('button', { name: 'Play' }).tap()
    await expect(spins).toHaveCount(2) // in its post and in the bar
    go()
    await expect(spins).toHaveCount(0)
    await expect(talk(page, 2).getByRole('button', { name: 'Pause' })).toBeVisible()
    await expect.poll(() => at(page)).toBeGreaterThan(0)
  })

  test('goes on after its post is closed, and its bar leads back to it', async ({ page }) => {
    await begin(page)
    await open(page, 'Talks')
    await expect(bar(page)).toHaveCount(0)
    await talk(page, 2).getByRole('button', { name: 'Play' }).tap()
    await expect(bar(page)).toContainText('Talks post 2')
    await expect(talk(page, 2).getByRole('button', { name: 'Pause' })).toBeVisible()
    await expect.poll(() => at(page)).toBeGreaterThan(0)
    await goBack(page)
    const was = await bar(page).textContent()
    await expect.poll(() => bar(page).textContent()).not.toBe(was)
    expect(await page.evaluate(() => navigator.mediaSession.metadata?.title)).toBe('Talks post 2')

    // Nothing is under it.
    const b = (await bar(page).boundingBox())!, places = (await page.locator('.places').boundingBox())!
    expect(places.y + places.height).toBeLessThanOrEqual(b.y + 0.5)
    expect(b.y + b.height).toBeCloseTo(page.viewportSize()!.height, 0)

    await bar(page).getByRole('button', { name: 'Pause' }).tap()
    await expect(bar(page).getByRole('button', { name: 'Play' })).toBeVisible()
    await bar(page).getByText('Talks post 2').tap()
    await expect(title(page)).toHaveText('Talks')
    await expect(talk(page, 2)).toBeInViewport()
  })

  test('starts where it stopped, one at a time', async ({ page }) => {
    await begin(page)
    await open(page, 'Talks')
    await talk(page, 2).getByRole('button', { name: 'Play' }).tap()
    await expect(bar(page).getByRole('slider')).toBeEnabled()
    await to(page, 30)
    await expect.poll(() => at(page)).toBeGreaterThanOrEqual(30)
    await talk(page, 3).getByRole('button', { name: 'Play' }).tap()
    await page.getByRole('dialog').getByText('Play now').tap()
    await expect(bar(page)).toContainText('Talks post 3')
    await expect(talk(page, 2).getByRole('button', { name: 'Play' })).toBeVisible()
    await bar(page).getByRole('button', { name: 'Stop' }).tap()
    await expect(bar(page)).toHaveCount(0)
    await page.goto('/')
    await open(page, 'Talks')
    await expect(talk(page, 2).locator('.meta')).toContainText('1 min left')
    await expect(talk(page, 3).locator('.meta')).toContainText('Audio')
    await expect(talk(page, 2).getByRole('slider')).toHaveCount(0) // that's only in the bar
    await talk(page, 2).getByRole('button', { name: 'Play' }).tap()
    await expect(talk(page, 2).getByRole('button', { name: 'Pause' })).toBeVisible()
    await page.waitForTimeout(500)
    expect(await at(page)).toBeGreaterThanOrEqual(30)
  })

  test('its bar can be pushed away, and stays at the end', async ({ page }) => {
    await begin(page)
    await open(page, 'Talks')
    const play = async () => {
      await talk(page, 2).getByRole('button', { name: 'Play' }).tap()
      await expect(bar(page).getByRole('slider')).toBeEnabled()
      await page.waitForTimeout(300)
    }
    await play()
    const b = (await bar(page).boundingBox())!
    await drag(page, [100, b.y + 28], [360, b.y + 30])
    await expect(bar(page)).toHaveCount(0)
    await expect(title(page)).toHaveText('Talks') // the screen stayed
    await page.waitForTimeout(400)
    await play()
    await to(page, 59.5)
    await expect(bar(page).getByRole('button', { name: 'Play' })).toBeVisible()
    await page.waitForTimeout(400)
    await expect(bar(page)).toHaveCount(1)
    await expect(talk(page, 2).locator('.meta')).toContainText('Audio')
  })

  test('says so if it can’t be played', async ({ page }) => {
    await start(page, 'talks')
    await open(page, 'Talks')
    await talk(page, 2).getByRole('button', { name: 'Play' }).tap()
    await expect(page.locator('.toast')).toContainText('can’t be played')
    await expect(bar(page)).toHaveCount(0)
  })

  test.describe('in a wide window', () => {
    test.use(desk)
    test('is under the list, and p plays and pauses', async ({ page }) => {
      await begin(page)
      await page.locator('li[data-feed]', { hasText: 'Talks' }).locator('.main').click()
      await talk(page, 2).hover()
      await page.keyboard.press('p')
      await expect(bar(page)).toContainText('Talks post 2')
      const b = (await bar(page).boundingBox())!
      expect([b.x, b.width]).toEqual([0, 288])
      await page.keyboard.press('Escape')
      await page.keyboard.press('1')
      await page.keyboard.press('p')
      await expect(bar(page).getByRole('button', { name: 'Play' })).toBeVisible()
    })
  })
})
