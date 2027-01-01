import { expect, test, type Page } from '@playwright/test'
import { VERSION } from '../src/core/version.ts'
import { click, desk, goBack, goTo, open, opened, opens, place, start, title, unfold } from './help.ts'

const top = (page: Page) => page.locator('.layer:not(.leaving)').last()
const link = (page: Page, text: string) => page.locator('.feed article .html a', { hasText: text }).first()

test.beforeEach(async ({ page }) => {
  await page.route('https://example.com/**', r => r.abort())
  await opens(page)
})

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
  expect(await page.evaluate(() => (window as any).pwned)).toBeUndefined()
  await top(page).locator('h3 a').tap()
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
  await expect(top(page).locator('.hear, [aria-label^=Options]')).toHaveCount(0) // there's nothing to save yet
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
  await top(page).locator('h3 a').tap()
  await goBack(page)
  await link(page, 'without text').tap()
  await expect.poll(() => page.evaluate(() => (window as any).shared.length)).toBe(2)
  await expect(page.locator('.layer')).toHaveCount(1)
  await link(page, 'a video').tap()
  expect(await page.evaluate(() => (window as any).shared)).toEqual(['https://example.com/cats', 'https://example.com/nothing', 'https://www.youtube.com/watch?v=aaaaaaaaaa1'])
  expect(await opened(page)).toEqual([])
})

/** Puts a link in the first essay, and opens it. */
async function inEssay(page: Page) {
  await start(page, 'spoken')
  await open(page, 'Essays')
  const post = page.locator('.feed article', { hasText: 'Essays post 1' })
  await post.getByRole('button', { name: 'Show more' }).tap()
  await post.locator('.html').evaluate((e: Element) => { e.insertAdjacentHTML('afterbegin', '<p><a href="https://example.com/cats">cats</a></p>') })
  await post.locator('.html a', { hasText: 'cats' }).tap()
  await expect(top(page).locator('.html')).toContainText('Paragraph 60.')
}
const bar = (page: Page) => page.locator('.playing:not(.leaving)')
const slider = (page: Page) => bar(page).getByRole('slider')
const at = (page: Page) => slider(page).evaluate((e: HTMLInputElement) => Number(e.value))

test('one can be saved, and is read offline', async ({ page, context }) => {
  await inEssay(page)
  await top(page).getByLabel(/^Options for/).tap()
  await page.getByRole('dialog').getByText('Save to Read later').tap()
  await expect(page.locator('.toast')).toContainText('Saved to Read later')
  await goBack(page)
  await goBack(page)
  await page.waitForTimeout(1800) // it's sent
  await page.reload()
  await goTo(page, 'Read later')
  const saved = page.locator('.layer article')
  await expect(saved).toHaveCount(1)
  await expect(saved).toContainText('The article at https://example.com/cats')
  await expect(saved).toContainText('example.com · saved')
  // The server has it too.
  const rows = (await (await page.request.get('/api/sync?since=0', { headers: { 'X-Reader': '1', 'X-App-Version': String(VERSION) } })).json()).saved
  expect(rows).toHaveLength(1)
  expect(rows[0]).toMatchObject({ feed: 0, link: 'https://example.com/cats', author: 'Ann' })
  await context.setOffline(true)
  await saved.locator('.excerpt').tap()
  await expect(top(page).locator('.html')).toContainText('Paragraph 60.')
  await goBack(page)
  await context.setOffline(false)
  await page.route('**/api/article', r => r.abort())
  await goBack(page)
  await open(page, 'Essays')
  const post = page.locator('.feed article', { hasText: 'Essays post 1' })
  await post.getByRole('button', { name: 'Show more' }).tap()
  await post.locator('.html').evaluate((e: Element) => { e.insertAdjacentHTML('afterbegin', '<p><a href="https://example.com/cats#two">cats</a></p>') })
  await post.locator('.html a', { hasText: 'cats' }).tap() // it needs no site for that
  await expect(top(page).locator('.html')).toContainText('Paragraph 60.')
  await top(page).getByLabel(/^Options for/).tap()
  await page.getByRole('dialog').getByText('Remove from Read later').tap()
  await page.locator('.toast button').tap()
  await top(page).getByLabel(/^Options for/).tap()
  await expect(page.getByRole('dialog').getByText('Remove from Read later')).toBeVisible()
})

test('a saved one says which source it was found through, and what else it came by', async ({ page, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write'])
  await inEssay(page)
  await top(page).locator('.html a', { hasText: 'More' }).tap()
  await expect(top(page).locator('h3')).toHaveText('The article at https://example.com/more')
  await expect(top(page).locator('.html')).toContainText('Paragraph 60.')
  await top(page).getByLabel(/^Options for/).tap()
  await page.getByRole('dialog').getByText('Save to Read later').tap()
  for (let n = 0; n < 3; n++) await goBack(page)
  await page.waitForTimeout(1800) // it's sent
  await page.evaluate(() => { indexedDB.databases().then(all => all.forEach(d => indexedDB.deleteDatabase(d.name!))) })
  await page.reload() // so it comes from the server
  await goTo(page, 'Read later')
  await expect(page.locator('.layer article')).not.toContainText('via')
  await page.locator('.layer article .excerpt').tap()
  const via = top(page).getByRole('button', { name: 'via Essays' })
  await page.waitForTimeout(260)
  const [time, name] = await Promise.all([place(top(page).locator('.meta time')), place(via.locator('span'))])
  expect(Math.abs(time.y - name.y)).toBeLessThan(2) // one line
  const shade = page.getByRole('dialog', { name: 'Found through' })
  await via.tap()
  await expect(shade.locator('li b')).toHaveText(['Essays post 1', 'The article at https://example.com/cats', 'The article at https://example.com/more'])
  await expect(shade.locator('li').last()).toContainText('Ann')
  await shade.getByRole('button', { name: 'Copy' }).tap()
  await expect(page.locator('.toast')).toContainText('Credit copied')
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe('The article at https://example.com/more\nhttps://example.com/more\nvia example.com https://example.com/cats\nvia Essays https://example.com/1')
  await expect(shade).toHaveCount(0)
  await via.tap()
  await shade.locator('li button', { hasText: 'cats' }).tap()
  await expect(top(page).locator('h3')).toHaveText('The article at https://example.com/cats')
  await goBack(page)
  await expect(shade).toHaveCount(0)
  await via.tap()
  await shade.locator('li button', { hasText: 'Essays post 1' }).tap()
  await expect(title(page)).toHaveText('Essays')
})

test('one can be listened to without saving it, and is still there to go back to', async ({ page }) => {
  await inEssay(page)
  await top(page).getByRole('button', { name: 'Listen' }).tap()
  await expect(bar(page)).toContainText('The article at https://example.com/cats')
  await expect.poll(() => at(page)).toBeGreaterThan(0.2)
  await goBack(page)
  await goBack(page)
  const was = await at(page)
  await expect.poll(() => at(page)).toBeGreaterThan(was)
  await page.route('**/api/article', r => r.abort())
  await bar(page).getByText('The article at').tap()
  await expect(top(page).locator('.html')).toContainText('Paragraph 60.')
  await expect(top(page).getByRole('button', { name: 'Pause' })).toBeVisible()
  expect(await page.evaluate(async () => (await (await caches.open('spoken-2')).keys()).length)).toBe(0)
  // Saving it keeps what came.
  await top(page).getByLabel(/^Options for/).tap()
  await page.getByRole('dialog').getByText('Save to Read later').tap()
  await expect.poll(() => page.evaluate(async () => (await (await caches.open('spoken-2')).keys()).length)).toBe(1)
  await expect(top(page).locator('.meta')).toContainText('audio')
})

test('Listen later has it in Read later with its audio, for offline', async ({ page, context }) => {
  await inEssay(page)
  await top(page).getByLabel(/^Options for/).tap()
  await page.getByRole('dialog').getByText('Listen later').tap()
  await goBack(page)
  await goBack(page)
  await goTo(page, 'Read later')
  await expect(page.locator('.layer article .meta')).toContainText(/\d+ (sec|min) audio|audio/, { timeout: 15000 })
  await expect(page.locator('.layer article .meta')).not.toContainText('Getting audio', { timeout: 15000 })
  await context.setOffline(true)
  await page.locator('.layer article .excerpt').tap()
  await top(page).getByRole('button', { name: 'Listen' }).tap()
  await expect.poll(() => at(page)).toBeGreaterThan(0.2)
})

test.describe('with a mouse', () => {
  test.use(desk)
  test('a click opens it here, and Ctrl a tab', async ({ page }) => {
    await start(page)
    await unfold(page)
    await click(page, 'Pictures')
    // It's the browser that opens the tab, and CI's sometimes says nothing of it. The app only has to leave it the click.
    await page.evaluate(() => addEventListener('click', e => { (window as any).left = (e as MouseEvent).ctrlKey && !e.defaultPrevented; e.preventDefault() }, { once: true }))
    await link(page, 'this').click({ modifiers: ['Control'] })
    expect(await page.evaluate(() => (window as any).left)).toBe(true)
    await expect(title(page)).toHaveText('Pictures')
    await link(page, 'this').click()
    await expect(top(page).locator('h3')).toHaveText(/The article at/)
    await page.keyboard.press('s')
    await expect(top(page).getByRole('button', { name: 'Remove from Read later' })).toBeVisible()
    await page.keyboard.press('s')
    await expect(top(page).getByRole('button', { name: 'Save to Read later' })).toBeVisible()
    await page.keyboard.press('o')
    await page.keyboard.press('Escape')
    await expect(title(page)).toHaveText('Pictures')
  })
})

test('on a blog of links, a title opens what it leads to, and says when it leaves the app', async ({ page }) => {
  await page.route('**/api/sync*', async r => { // the site is another than its posts are on
    const res = await r.fetch(), text = await res.text()
    await r.fulfill({ response: res, body: text.replaceAll('"site":"https://example.com/"', '"site":"https://links.test/"') })
  })
  await start(page)
  await open(page, 'Friend')
  const post = page.locator('.feed article', { hasText: 'Friend post 5' }), name = post.locator('h3 a')
  await expect(name.locator('svg')).toHaveCount(0)
  await name.tap()
  await expect(top(page).locator('h3')).toHaveText('The article at https://example.com/5')
  await expect(top(page).locator('h3 a svg')).toHaveCount(1)
  expect(await opened(page)).toEqual([])
  await top(page).locator('h3 a').tap()
  expect(await opened(page)).toEqual(['https://example.com/5'])
  await goBack(page)
  await page.waitForTimeout(260)
  // With links left to the browser, so is this.
  await goBack(page)
  await page.getByLabel('Settings', { exact: true }).tap()
  await page.getByLabel('Read links here').uncheck()
  await goBack(page)
  await open(page, 'Friend')
  await expect(name.locator('svg')).toHaveCount(1)
  await name.tap()
  expect(await opened(page)).toEqual(['https://example.com/5', 'https://example.com/5'])
  await expect(page.locator('.layer')).toHaveCount(1)
})
