// Posts that start open, as they do unless Settings say otherwise. Most other
// tests start with them collapsed.
import { expect, test, type Page } from '@playwright/test'
import { desk, goBack, open, row, start, unfold } from './help.ts'

const posts = (page: Page) => page.locator('.feed article')
const choose = async (page: Page, what: string) => {
  await page.locator('.layer:not([inert])').getByLabel('Show posts').selectOption(what)
}
const settings = async (page: Page) => {
  await page.locator('.layer').getByLabel('Source options').tap()
  await page.locator('.sheet').getByText('Settings').tap()
  await page.waitForTimeout(260)
}

test('posts start open; Settings collapse them all, or those of one source', async ({ page }) => {
  await start(page, 'small', '/', '')
  await open(page, 'Friend')
  await expect(posts(page).first()).toBeVisible()
  await expect(page.locator('.feed .more')).toHaveCount(0) // short ones have nothing to fold
  await goBack(page)

  await open(page, 'Tables')
  const more = page.locator('.feed article .html', { hasText: 'More words.' })
  await expect(more).toHaveCount(3)
  const second = posts(page).nth(1)
  await expect(second).toBeInViewport()
  await second.getByRole('button', { name: 'Show less' }).evaluate((e: HTMLElement) => e.click())
  await expect(more).toHaveCount(2)
  await second.getByRole('button', { name: 'Show more' }).tap()
  await expect(more).toHaveCount(3)

  // One that's open follows, at the post it was at.
  await posts(page).nth(2).evaluate((e: HTMLElement) => { e.closest('.scroll')!.scrollTop = e.offsetTop - 11 })
  await page.waitForTimeout(300)
  await settings(page)
  await choose(page, 'collapsed')
  await expect(more).toHaveCount(0)
  await goBack(page)
  await expect(posts(page).nth(2).locator('h3')).toBeInViewport()
  await settings(page)
  await choose(page, '')
  await expect(more).toHaveCount(3)
  await goBack(page)
  await goBack(page)

  await page.getByLabel('Settings', { exact: true }).tap()
  await choose(page, 'collapsed')
  await goBack(page)
  await unfold(page)
  await open(page, 'Tables')
  await expect(posts(page).first()).toBeVisible()
  await expect(more).toHaveCount(0)
  await settings(page)
  await choose(page, 'open')
  await expect(more).toHaveCount(3)
})

test('a picture that arrives above what is being read does not move it, or read anything', async ({ page }) => {
  let send = () => {}
  const wait = new Promise<void>(ok => { send = ok })
  await page.route('https://example.com/late.png', async r => {
    await wait
    await r.fulfill({ contentType: 'image/svg+xml', body: '<svg xmlns="http://www.w3.org/2000/svg" width="300" height="700"/>' })
  })
  await start(page, 'talks', '/', '')
  await open(page, 'Essays')
  const before = posts(page).first(), unread = posts(page).nth(1)
  await expect(unread).toHaveClass(/unread/)
  const text = before.getByText('Paragraph 3.')
  await text.evaluate((e: HTMLElement) => { e.closest('.scroll')!.scrollTop += e.getBoundingClientRect().top - 120 })
  await page.waitForTimeout(300)
  const y = () => text.evaluate((e: Element) => Math.round(e.getBoundingClientRect().y))
  const was = await y()
  send()
  await expect.poll(() => before.locator('img').evaluate((e: Element) => e.getBoundingClientRect().height)).toBeGreaterThan(500)
  await page.waitForTimeout(200)
  expect(Math.abs((await y()) - was)).toBeLessThanOrEqual(1)
  await expect(unread).toHaveClass(/unread/)
  await goBack(page)
  await expect(row(page, 'Essays').locator('.count')).toHaveText('1')
})

test.describe('in a wide window', () => {
  test.use(desk)

  test('a source of long posts that are all open is there quickly', async ({ page }) => {
    test.setTimeout(90000)
    await start(page, 'large', '/', '')
    await expect.poll(() => page.locator('li[data-feed]').count(), { timeout: 60000 }).toBe(298)
    await page.waitForTimeout(1500)
    const took = await page.evaluate(async () => {
      const t = performance.now()
      document.querySelector<HTMLElement>('li[data-feed] .unread .main')!.click()
      while (!document.querySelector('.feed article.open .html')) await new Promise(requestAnimationFrame)
      await new Promise(requestAnimationFrame)
      return performance.now() - t
    })
    console.log(`open feed ${took.toFixed(0)} ms`)
    expect(took).toBeLessThan(150)
  })
})
