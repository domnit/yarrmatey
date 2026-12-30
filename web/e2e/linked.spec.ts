import { expect, test, type Page } from '@playwright/test'
import { click, desk, goBack, open, place, start, title, unfold } from './help.ts'

const top = (page: Page) => page.locator('.layer:not(.leaving)').last()
const link = (page: Page, text: string) => page.locator('.feed article .html a', { hasText: text }).first()

test.beforeEach(async ({ page }) => {
  await page.route('https://example.com/**', r => r.abort())
  await page.addInitScript(() => { (window as any).opened = []; window.open = ((u: string) => { (window as any).opened.push(u); return null }) as any })
})
const opened = (page: Page) => page.evaluate(() => (window as any).opened)

test('a link in a post opens as one, and back is where it was', async ({ page }) => {
  await start(page)
  await unfold(page)
  await open(page, 'Pictures')
  await page.waitForTimeout(260)
  const was = await place(link(page, 'this'))
  await link(page, 'this').tap()
  await expect(title(page)).toHaveText('example.com')
  await expect(top(page).locator('h3')).toHaveText('The article at https://example.com/cats')
  await expect(top(page).locator('.meta')).toContainText(/3h ago.*min read.*Ann/)
  await expect(top(page).locator('.html')).toContainText('Paragraph 60.')
  await expect(top(page).locator('.listen, .hear, .icon:not([aria-label=Back])')).toHaveCount(0)
  expect(await page.evaluate(() => (window as any).pwned)).toBeUndefined()
  await top(page).locator('h3 button').tap()
  expect(await opened(page)).toEqual(['https://example.com/cats'])
  // One in it opens over it.
  await top(page).locator('.html a', { hasText: 'More' }).tap()
  await expect(top(page).locator('h3')).toHaveText('The article at https://example.com/more')
  await goBack(page)
  await expect(top(page).locator('h3')).toHaveText('The article at https://example.com/cats')
  await goBack(page)
  await page.waitForTimeout(260)
  expect(await place(link(page, 'this'))).toEqual(was)
})

test('one without an article goes on to the browser, and a video straight there', async ({ page }) => {
  await start(page)
  await unfold(page)
  await open(page, 'Pictures')
  let go = () => {}
  await page.route('**/api/article', async r => { await new Promise<void>(ok => { go = ok }); await r.continue() })
  await link(page, 'without text').tap()
  await expect(top(page).getByLabel('Loading')).toBeVisible() // at once, whatever the site does
  await page.waitForTimeout(260)
  go()
  await expect.poll(() => opened(page)).toEqual(['https://example.com/nothing'])
  await expect(page.locator('.layer')).toHaveCount(1)
  await expect(title(page)).toHaveText('Pictures')
  const left = await link(page, 'a video').evaluate((e: Element) => {
    let left = false
    addEventListener('click', ev => { left = !ev.defaultPrevented; ev.preventDefault() }, { once: true })
    ;(e as HTMLElement).click()
    return left
  })
  expect(left).toBe(true)
})

test('once it’s too late for that, there’s a button', async ({ page }) => {
  await page.addInitScript(() => { Object.defineProperty(navigator, 'userActivation', { value: { isActive: false } }) }) // as after some seconds
  await start(page)
  await unfold(page)
  await open(page, 'Pictures')
  await link(page, 'without text').tap()
  const button = top(page).getByRole('button', { name: 'Open', exact: true })
  await expect(button).toBeVisible()
  expect(await opened(page)).toEqual([])
  await button.tap()
  expect(await opened(page)).toEqual(['https://example.com/nothing'])
})

test('one that was closed before it failed opens nothing', async ({ page }) => {
  await start(page)
  await unfold(page)
  await open(page, 'Pictures')
  let go = () => {}
  await page.route('**/api/article', async r => { await new Promise<void>(ok => { go = ok }); await r.continue() })
  await link(page, 'without text').tap()
  await expect(title(page)).toHaveText('example.com')
  await goBack(page)
  const answer = page.waitForResponse('**/api/article')
  go()
  await answer
  await page.waitForTimeout(200)
  expect(await opened(page)).toEqual([])
  await expect(title(page)).toHaveText('Pictures')
})

test('a post on X opens here, unless it’s quoted already', async ({ page }) => {
  await start(page, 'embeds')
  await open(page, 'Embeds')
  const x = page.locator('.feed article .html blockquote a[href="https://x.com/ann/status/1"]').first()
  const left = () => x.evaluate((e: Element) => {
    let left = false
    addEventListener('click', ev => { left = !ev.defaultPrevented; ev.preventDefault() }, { once: true })
    ;(e as HTMLElement).click()
    return left
  })
  expect(await left()).toBe(true)
  await x.evaluate((e: Element) => { e.closest('.html')!.append(e) })
  await page.locator('.feed article .html > a[href="https://x.com/ann/status/1"]').evaluate((e: HTMLElement) => e.click())
  await expect(title(page)).toHaveText('x.com')
  await expect(top(page).locator('h3')).toHaveText('The article at https://x.com/ann/status/1')
})

test('opening one anyway shares it, if that was chosen', async ({ page }) => {
  await page.addInitScript(() => { (window as any).shared = []; navigator.share = async d => { (window as any).shared.push(d!.url) } })
  await start(page)
  await unfold(page)
  await page.getByLabel('Settings', { exact: true }).tap()
  await page.getByLabel('Open links in').selectOption({ label: 'Share menu' })
  await goBack(page)
  await open(page, 'Pictures')
  await link(page, 'this').tap() // still read here
  await expect(top(page).locator('.html')).toContainText('Paragraph 60.')
  await top(page).locator('h3 button').tap()
  await goBack(page)
  await link(page, 'without text').tap()
  await expect.poll(() => page.evaluate(() => (window as any).shared.length)).toBe(2)
  await expect(page.locator('.layer')).toHaveCount(1)
  await link(page, 'a video').tap()
  expect(await page.evaluate(() => (window as any).shared)).toEqual(['https://example.com/cats', 'https://example.com/nothing', 'https://www.youtube.com/watch?v=aaaaaaaaaa1'])
  expect(await opened(page)).toEqual([])
})

test.describe('with a mouse', () => {
  test.use(desk)
  test('a click opens it here, and Ctrl a tab', async ({ page }) => {
    await start(page)
    await unfold(page)
    await click(page, 'Pictures')
    const tab = page.context().waitForEvent('page')
    await link(page, 'this').click({ modifiers: ['ControlOrMeta'] })
    await (await tab).close()
    await expect(title(page)).toHaveText('Pictures')
    await link(page, 'this').click()
    await expect(top(page).locator('h3')).toHaveText(/The article at/)
    await page.keyboard.press('o')
    await page.keyboard.press('Escape')
    await expect(title(page)).toHaveText('Pictures')
  })
})
