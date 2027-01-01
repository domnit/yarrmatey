// Opening a source further down passes over new posts. A button leads back to them.
import { expect, test, type Page } from '@playwright/test'
import { card, cur, desk, finger, focus, goBack, goTo, open, row, seen, start, title } from './help.ts'

const button = (page: Page) => page.locator('.skipped')
const count = (page: Page) => row(page, 'Daily').locator('.count')
const post = (page: Page, n: number) => page.locator('.feed article', { hasText: `Daily post ${n}` })
const feed = (page: Page) => page.locator('.scroll.feed')
const top = (page: Page, n: number, more = 0) => feed(page).evaluate((e: Element, [n, more]) => {
  e.scrollTop = [...e.querySelectorAll<HTMLElement>('article')].find(a => a.textContent!.includes(`Daily post ${n}`))!.offsetTop + more
}, [n, more])
const by = async (page: Page, y: number) => { await feed(page).evaluate((e: Element, y) => { e.scrollTop += y }, y); await page.waitForTimeout(300) }

/** Opens Daily at one of its headlines. Post 21 is its first new one. */
async function at(page: Page, n: number) {
  await start(page)
  if (page.viewportSize()!.width < 900) await goTo(page, 'Catch up')
  while (await card(page).locator('h2').textContent() !== 'Daily') {
    await page.getByRole('button', { name: 'Skip' }).click()
    await page.waitForTimeout(300)
  }
  await card(page).locator('.headlines button', { hasText: `Daily post ${n}` }).click()
  await expect(post(page, n)).toBeInViewport()
  await page.waitForTimeout(300)
}
const leave = async (page: Page) => { await goBack(page); await goBack(page) }

test.describe('posts that are passed over', () => {
  test('a button says how many, makes way, and comes back', async ({ page }) => {
    await at(page, 24)
    await expect(button(page)).toHaveText('3 skipped')
    await expect.poll(() => seen(button(page))).toBe(1)
    await by(page, 40)
    await expect(button(page)).toBeHidden()
    await by(page, -20)
    await expect(button(page)).toBeVisible()
    await by(page, 400)
    await expect(button(page)).toBeHidden()
    // Before it's left, too, while that can still be taken back.
    const f = await finger(page, 120, 500)
    await f.to(170, 500)
    await expect(button(page)).toBeVisible()
    await f.to(121, 500)
    await f.lift()
    await page.waitForTimeout(400)
    await expect(title(page)).toHaveText('Daily')
    await expect(button(page)).toBeVisible()
    await expect.poll(() => seen(button(page))).toBe(1)
  })

  test('left alone, they were skipped', async ({ page }) => {
    await at(page, 24)
    await expect(post(page, 23)).toHaveClass(/unread/)
    await top(page, 25)
    await expect(post(page, 24)).not.toHaveClass(/unread/)
    await expect(post(page, 21)).not.toHaveClass(/unread/)
    await leave(page)
    await expect(count(page)).toHaveText('56')
  })

  test('nothing is skipped if nothing is read', async ({ page }) => {
    await at(page, 24)
    await by(page, -40) // the end of the one before shows, and its title only as the bar
    await expect(post(page, 23)).toBeInViewport()
    await expect(post(page, 23).locator('.folded')).toHaveCount(1)
    await expect(post(page, 23)).toHaveClass(/unread/)
    await leave(page)
    await expect(count(page)).toHaveText('60')
  })

  test('it goes back to the first, and what was read since is new again until they are read', async ({ page }) => {
    await at(page, 24)
    await top(page, 26)
    await expect(post(page, 25)).not.toHaveClass(/unread/)
    await by(page, -20)
    await button(page).tap()
    await expect(button(page)).toHaveCount(0)
    await expect(page.locator('.newline')).toBeInViewport()
    await expect(page.locator('.newline + article h3')).toHaveText('Daily post 21')
    expect((await page.locator('.newline').boundingBox())!.y).toBeLessThan(100)
    for (const n of [21, 23, 24, 25]) await expect(post(page, n)).toHaveClass(/unread/)
    await page.waitForTimeout(300)
    await top(page, 22)
    await expect(post(page, 21)).not.toHaveClass(/unread/)
    await expect(post(page, 24)).toHaveClass(/unread/)
    await top(page, 24)
    await expect(post(page, 25)).not.toHaveClass(/unread/)
    await expect(post(page, 26)).toHaveClass(/unread/)
    await leave(page)
    await expect(count(page)).toHaveText('55')
  })

  test('leaving half way through them leaves the rest', async ({ page }) => {
    await at(page, 24)
    await top(page, 26)
    await expect(post(page, 25)).not.toHaveClass(/unread/)
    await by(page, -20)
    await button(page).tap()
    await expect(button(page)).toHaveCount(0)
    await page.waitForTimeout(300)
    await top(page, 22)
    await expect(post(page, 21)).not.toHaveClass(/unread/)
    await leave(page)
    await expect(count(page)).toHaveText('59')
  })

  test('scrolling up to the first does the same', async ({ page }) => {
    await at(page, 24)
    await top(page, 26)
    await expect(post(page, 25)).not.toHaveClass(/unread/)
    await page.waitForTimeout(300)
    await top(page, 22, 20)
    await expect(button(page)).toHaveCount(1)
    await expect(post(page, 22)).not.toHaveClass(/unread/)
    await top(page, 21, 20)
    await expect(button(page)).toHaveCount(0)
    await expect(post(page, 25)).toHaveClass(/unread/)
  })

  test('opened at the first new one, there is none', async ({ page }) => {
    await at(page, 21)
    await expect(button(page)).toHaveCount(0)
  })

  test('going on to what has just arrived passes over the rest', async ({ page }) => {
    await start(page)
    const id = await row(page, 'Daily').getAttribute('data-feed')
    await open(page, 'Daily')
    await expect(page.locator('.newline')).toBeInViewport()
    await page.waitForTimeout(300)
    await top(page, 23)
    await expect(post(page, 22)).not.toHaveClass(/unread/)
    await page.request.get(`/test/post?feed=${id}&title=Late+news`)
    await page.locator('.layer').getByLabel('Source options').tap()
    await page.locator('.sheet').getByText('Refresh').tap()
    await page.locator('.fresh').tap()
    await expect(page.locator('article h3', { hasText: 'Late news' })).toBeInViewport()
    await expect(button(page)).toHaveText(/^5\d skipped$/) // the last of them show
    await page.waitForTimeout(300)
    await by(page, -5)
    await expect(post(page, 23)).toHaveClass(/unread/) // a slip reads none of them
    await button(page).tap()
    await expect(post(page, 23)).toBeInViewport()
    await expect(page.locator('.newline + article h3')).toHaveText('Daily post 23')
    await goBack(page)
    await expect(count(page)).toHaveText('59') // 23 on, and the late one
  })

  test('it sits beside the button for what has arrived', async ({ page }) => {
    await at(page, 24)
    const id = await row(page, 'Daily').getAttribute('data-feed')
    await page.request.get(`/test/post?feed=${id}&title=Late+news`)
    await page.locator('.layer').getByLabel('Source options').last().tap()
    await page.locator('.sheet').getByText('Refresh').tap()
    await expect(page.locator('.fresh')).toBeVisible()
    await expect(button(page)).toBeVisible()
    const [a, b] = [(await button(page).boundingBox())!, (await page.locator('.fresh').boundingBox())!]
    expect(a.y).toBe(b.y)
    expect(a.x + a.width).toBeLessThan(b.x)
    expect(Math.abs(a.x - (412 - b.x - b.width))).toBeLessThan(2) // centred together
    if (process.env.SHOTS) await page.screenshot({ path: process.env.SHOTS + '/floats.png' })
  })
})

test.describe('in a wide window', () => {
  test.use(desk)
  test('the button stays, and b goes back to them', async ({ page }) => {
    await at(page, 24)
    await expect(button(page)).toHaveAttribute('title', 'Back to what was skipped (b)')
    await by(page, 300)
    await expect(button(page)).toBeVisible()
    if (process.env.SHOTS) await page.screenshot({ path: process.env.SHOTS + '/wide.png' })
    await page.keyboard.press('b')
    await expect(cur(page)).toHaveText(['Daily post 21'])
    await expect(button(page)).toHaveCount(0)
    await expect.poll(() => focus(page)).toBe('post Daily post 21')
  })
})
