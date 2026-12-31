import { expect, test, type Page } from '@playwright/test'
import { card, desk, drag, finger, finish, goBack, goTo, open, row, seen, start, swipe, title, toEnd, undo, unfold } from './help.ts'

/** Notes what the app asks the browser to open, instead of opening it. */
const opens = (page: any) => page.addInitScript(() => { (window as any).opened = []; window.open = (u?: string | URL) => { (window as any).opened.push(String(u)); return null } })
const opened = (page: any) => page.evaluate(() => (window as any).opened)
const feedBox = (page: any) => page.locator('.scroll.feed')

test.describe('reading', () => {
  test('a feed opens at the New line, and posts are read as they are scrolled past', async ({ page }) => {
    await start(page)
    const count = row(page, 'Daily').locator('.count'), post = (n: number) => page.locator(`.feed article:has-text("Daily post ${n}")`)
    await expect(count).toHaveText('60')
    await open(page, 'Daily')
    const line = page.locator('.newline')
    await expect(line).toBeInViewport()
    expect((await line.boundingBox())!.y).toBeLessThan(200)
    await expect(page.locator('.newline + article h3')).toHaveText('Daily post 21')
    await page.waitForTimeout(400)
    await expect(post(21)).toHaveClass(/unread/)
    await expect(page.locator('.unreadline')).toHaveCount(0) // the New line says it
    const ink = (n: number) => post(n).locator('h3').evaluate((e: Element) => getComputedStyle(e).color)
    const before = await ink(23)
    await feedBox(page).evaluate((e: Element) => { e.scrollTop = [...e.querySelectorAll<HTMLElement>('article')].find(a => a.textContent!.includes('Daily post 25'))!.offsetTop })
    await expect(post(24)).not.toHaveClass(/unread/)
    await expect(post(21)).not.toHaveClass(/unread/)
    await expect(post(25)).toHaveClass(/unread/)
    await expect.poll(() => ink(23)).not.toBe(before)
    const words = (n: number) => post(n).locator('.clip').evaluate((e: Element) => getComputedStyle(e).color)
    expect(await words(24)).toBe(await words(25)) // only the title turns grey, not what's being read
    await expect(page.locator('.newline + article h3')).toHaveText('Daily post 21') // it stays where it was
    await expect(page.locator('.unreadline:not(.gone) + article h3')).toHaveText('Daily post 25')
    await goBack(page)
    await expect(count).toHaveText('56')
    await expect(undo(page)).toHaveCount(0) // nothing to keep, since nothing else was read
    await swipe(page, row(page, 'Daily'), 'left')
    await expect(count).toHaveText('60')
  })

  /** Scrolls a feed until there's this much left. */
  const left = (page: Page, px: number) => feedBox(page).evaluate((e: Element, px: number) => { e.scrollTop = e.scrollHeight - e.clientHeight - px }, px)

  test('short posts that all show stay unread, and are read in order through the space', async ({ page }) => {
    await start(page)
    await open(page, 'Friend')
    const unread = page.locator('.feed article.unread'), posts = page.locator('.newline ~ article')
    await expect(unread).toHaveCount(3)
    await page.waitForTimeout(1300)
    await expect(unread).toHaveCount(3) // however long they're looked at
    await left(page, 180) // of 256, a third for each
    await page.waitForTimeout(300)
    await expect(unread).toHaveCount(3)
    await left(page, 160)
    await expect(unread).toHaveCount(2)
    await expect(posts.first()).not.toHaveClass(/unread/)
    await left(page, 20)
    await expect(unread).toHaveCount(1)
    await expect(posts.last()).toHaveClass(/unread/)
    await page.waitForTimeout(300)
    await goBack(page) // which leaves it for later
    await expect(row(page, 'Friend').locator('.count')).toHaveText('1')
    await open(page, 'Friend')
    await expect(unread).toHaveCount(1)
    await page.waitForTimeout(300)
    await left(page, 0)
    await expect(unread).toHaveCount(0)
    await expect(posts.last()).toBeInViewport()
    await expect(page.locator('.unreadline')).toHaveCount(0) // over nothing

    // Put back there, there's nothing left to scroll, so the pull reads it.
    await posts.last().getByLabel(/Options/).tap()
    await page.locator('.sheet').getByText('Mark unread from here').tap()
    await expect(page.locator('.sheet')).toHaveCount(0)
    await page.waitForTimeout(300)
    await expect(unread).toHaveCount(1)
    const f = await finger(page, 200, 600)
    await f.to(200, 500)
    await expect(unread).toHaveCount(1)
    await f.to(200, 460) // letting go would close it
    await expect(unread).toHaveCount(0)
    await f.to(200, 520) // or not
    await expect(unread).toHaveCount(1)
    await f.lift()
    await page.waitForTimeout(300)
    await expect(row(page, 'Friend').locator('.count')).toHaveText('1')
    const g = await finger(page, 200, 600)
    await g.to(200, 450)
    await g.lift()
    await expect(page.locator('.layer')).toHaveCount(0)
    await expect(row(page, 'Friend').locator('.count')).toHaveCount(0)
  })

  test('a source that barely scrolls has all of that space, and one that doesn’t is read by the pull', async ({ page }) => {
    const unread = page.locator('.feed article.unread'), most = () => feedBox(page).evaluate((e: Element) => e.scrollHeight - e.clientHeight)
    await page.setViewportSize({ width: 412, height: 2000 })
    await start(page)
    await open(page, 'Friend')
    await expect(unread).toHaveCount(3)
    expect(await most()).toBe(0)
    const tall = await page.locator('.room').evaluate((e: HTMLElement) => e.offsetTop + 256 + e.closest('.layer')!.clientHeight - e.closest('.scroll')!.clientHeight)
    await goBack(page)
    await page.setViewportSize({ width: 412, height: tall - 8 })
    await open(page, 'Friend')
    await expect(unread).toHaveCount(3)
    await page.waitForTimeout(300)
    expect(await most()).toBe(256)
    await left(page, 240)
    await page.waitForTimeout(300)
    await expect(unread).toHaveCount(3)
    await goBack(page)
    await page.setViewportSize({ width: 412, height: tall + 8 })
    await open(page, 'Friend')
    await expect(unread).toHaveCount(3)
    await page.waitForTimeout(300)
    expect(await most()).toBe(0)
    await drag(page, [200, 600], [200, 380])
    await expect(page.locator('.layer')).toHaveCount(0)
    await expect(row(page, 'Friend').locator('.count')).toHaveCount(0)
  })

  test('one touch scrolls to the end, pulls, comes back and pulls again', async ({ page }) => {
    await start(page)
    await open(page, 'Friend')
    await page.waitForTimeout(400)
    await left(page, 200)
    const up = () => page.locator('.layer').evaluate((e: Element) => Math.round(e.getBoundingClientRect().y))
    const f = await finger(page, 200, 750)
    await f.to(200, 600)
    expect(await up()).toBe(0)
    await f.to(200, 450)
    const far = await up()
    expect(far).toBeLessThan(-30)
    await f.to(200, 490)
    const back = await up()
    expect(back).toBeGreaterThan(far + 15) // no jump, and the feed stays where it is
    expect(back).toBeLessThan(-5)
    expect(await feedBox(page).evaluate((e: Element) => e.scrollHeight - e.clientHeight - e.scrollTop)).toBeLessThan(12)
    await f.to(200, 640)
    expect(await up()).toBe(0)
    await f.to(200, 300)
    await f.lift()
    await expect(page.locator('.layer')).toHaveCount(0)
  })

  test('a long post is read once its title is off the top, and stays unread if it’s put back there', async ({ page }) => {
    await start(page)
    await open(page, 'Tables')
    const last = page.locator('.feed article').last()
    await last.locator('.excerpt').tap()
    await expect(last.locator('.html')).toContainText('More words.')
    await page.waitForTimeout(300)
    /** Scrolls until the title's end is this far below the top. */
    const title = async (px: number) => {
      await last.evaluate((a: Element, px: number) => { const e = a.closest('.scroll')!; e.scrollTop += a.querySelector('h3')!.getBoundingClientRect().bottom - e.getBoundingClientRect().top - px }, px)
      await page.waitForTimeout(300)
    }
    await title(6)
    await expect(last).toHaveClass(/unread/)
    await title(-6)
    await expect(last).not.toHaveClass(/unread/)
    expect(await last.evaluate((a: Element) => a.getBoundingClientRect().bottom)).toBeGreaterThan(page.viewportSize()!.height) // its end is still to come
    await title(6)
    await expect(last).not.toHaveClass(/unread/)
    await title(-20)
    await last.locator('.html p').first().dispatchEvent('contextmenu')
    await page.locator('.sheet').getByText('Mark unread from here').tap()
    await expect(page.locator('.sheet')).toHaveCount(0)
    await title(-60)
    await expect(last).toHaveClass(/unread/)
    await title(6)
    await title(-6)
    await expect(last).not.toHaveClass(/unread/)
  })

  test('a feed with nothing new opens on its last posts, with no room under them', async ({ page }) => {
    await start(page)
    await swipe(page, row(page, 'Daily'), 'right')
    await open(page, 'Daily')
    const last = page.locator('.feed article').last()
    await expect(last.locator('h3')).toHaveText('Daily post 80')
    await page.waitForTimeout(300)
    expect((await last.boundingBox())!.y).toBeGreaterThan(400)
  })

  test('greying a post never moves what you are reading', async ({ page }) => {
    await start(page)
    await open(page, 'Daily')
    const last = page.locator('.feed article', { hasText: 'Daily post 30' })
    await expect(last).toBeAttached()
    await page.waitForTimeout(300)
    const at = () => last.evaluate((e: HTMLElement) => e.offsetTop)
    const before = await at()
    await feedBox(page).evaluate((e: Element) => { e.scrollTop += 700 })
    await expect(page.locator('.feed article', { hasText: 'Daily post 22' })).not.toHaveClass(/unread/)
    await page.waitForTimeout(250)
    expect(await at()).toBe(before)
  })

  test('scrolling loads both ways and never moves what you are reading', async ({ page }) => {
    await start(page)
    await open(page, 'Daily')
    await expect(page.locator('.newline span')).toBeVisible()
    await feedBox(page).evaluate((e: Element) => { e.scrollTop = 0 })
    await expect(page.locator('article[data-item]').first().locator('h3')).toHaveText('Daily post 1')
    await feedBox(page).evaluate(async (e: Element) => {
      for (let i = 0; i < 60; i++) { e.scrollTop = e.scrollHeight; await new Promise(r => setTimeout(r, 20)) }
    })
    await expect(page.locator('article[data-item]').last().locator('h3')).toHaveText('Daily post 80')
    await expect(page.locator('article[data-item]')).toHaveCount(80)
    await finish(page)
    await expect(row(page, 'Daily').locator('.count')).toHaveCount(0)
    await expect(undo(page)).toHaveCount(0)
  })

  test('a source can be unread from any read post on, and that can be undone', async ({ page }) => {
    await start(page)
    await open(page, 'Daily')
    const post = (n: number) => page.locator('.feed article', { hasText: `Daily post ${n}` }), count = row(page, 'Daily').locator('.count')
    const line = page.locator('.newline + article h3'), y = (n: number) => post(n).evaluate((e: Element) => Math.round(e.getBoundingClientRect().y))
    await page.waitForTimeout(300)
    await post(21).getByLabel(/Options/).tap()
    await expect(page.locator('.sheet')).toContainText('Copy link')
    await expect(page.locator('.sheet')).not.toContainText(/Mark/) // there's nothing to put back yet
    await page.locator('.sheet').getByText('Cancel').tap()
    await expect(page.locator('.sheet')).toHaveCount(0)
    await feedBox(page).evaluate((e: Element) => { e.scrollTop = [...e.querySelectorAll<HTMLElement>('article')].find(a => a.textContent!.includes('Daily post 25'))!.offsetTop })
    await expect(post(24)).not.toHaveClass(/unread/)
    await feedBox(page).evaluate((e: Element) => { e.scrollTop = [...e.querySelectorAll<HTMLElement>('article')].find(a => a.textContent!.includes('Daily post 22'))!.offsetTop + 60 })
    await page.waitForTimeout(300)
    const at = await y(23), above = await y(22)
    await post(23).getByLabel(/Options/).tap()
    await page.locator('.sheet').getByText('Mark unread from here').tap()
    await expect(page.locator('.sheet')).toHaveCount(0)
    for (const n of [23, 24, 25]) await expect(post(n)).toHaveClass(/unread/)
    await expect(post(22)).not.toHaveClass(/unread/)
    await expect(line).toHaveText('Daily post 23')
    expect([await y(22), await y(23)]).toEqual([above, at]) // the line takes no room
    await undo(page).tap()
    await expect(post(24)).not.toHaveClass(/unread/)
    await expect(post(25)).toHaveClass(/unread/)
    await expect(line).toHaveText('Daily post 21')
    await page.waitForTimeout(300)
    expect(Math.abs(await y(23) - at)).toBeLessThan(2) // exactly where it was
    await post(23).getByLabel(/Options/).tap()
    await page.locator('.sheet').getByText('Mark unread from here').tap()
    await expect(page.locator('.sheet')).toHaveCount(0)
    await goBack(page)
    await expect(count).toHaveText('58')
    await page.reload()
    await expect(count).toHaveText('58')
    await open(page, 'Daily')
    await expect(line).toHaveText('Daily post 23')
    await expect(line).toBeInViewport()
    await page.waitForTimeout(300)
    await feedBox(page).evaluate((e: Element) => { e.scrollTop = [...e.querySelectorAll<HTMLElement>('article')].find(a => a.textContent!.includes('Daily post 25'))!.offsetTop })
    await expect(post(24)).not.toHaveClass(/unread/) // read again as any other
    await goBack(page)
    await expect(count).toHaveText('56')
  })

  test('opening the original of a post further down does not read those above it', async ({ page }) => {
    await opens(page)
    await start(page)
    await open(page, 'Friend')
    await page.waitForTimeout(300)
    await page.locator('.feed article', { hasText: 'Friend post 5' }).locator('h3 button').tap()
    expect(await opened(page)).toHaveLength(1)
    await page.waitForTimeout(400)
    await expect(page.locator('.feed article.unread')).toHaveCount(3)
  })

  test('new posts wait behind a button', async ({ page }) => {
    await start(page)
    await open(page, 'Friend')
    await expect(page.locator('.newline span')).toBeVisible()
    await toEnd(page)
    const friend = await row(page, 'Friend').getAttribute('data-feed')
    await page.request.get(`/test/post?feed=${friend}&title=Late+news`)
    await page.locator('.layer').getByLabel('Source options').tap()
    await page.locator('.sheet').getByText('Refresh').tap()
    await expect(page.locator('.fresh')).toHaveText('1 new')
    await expect(page.locator('article', { hasText: 'Late news' })).toHaveCount(0)
    await page.locator('.fresh').tap()
    await expect(page.locator('article h3', { hasText: 'Late news' })).toBeInViewport()
    await expect(page.locator('.feed article.unread h3')).toHaveText(['Late news'])
    await expect(page.locator('.skipped')).toHaveCount(0)
    await finish(page)
    await expect(row(page, 'Friend').locator('.count')).toHaveCount(0)
  })

  test('a post that stops for paying subscribers says so before it is opened', async ({ page }) => {
    await start(page)
    const friend = await row(page, 'Friend').getAttribute('data-feed')
    await page.request.get(`/test/post?feed=${friend}&title=Cut+short&paid=1`)
    await open(page, 'Friend')
    await page.locator('.layer').getByLabel('Source options').tap()
    await page.locator('.sheet').getByText('Refresh').tap()
    await page.locator('.fresh').tap()
    const post = page.locator('.feed article', { hasText: 'Cut short' })
    await expect(post).not.toHaveClass(/open/)
    await expect(post.locator('.meta')).toContainText('Paid')
    await expect(page.locator('.feed article .meta', { hasText: 'Paid' })).toHaveCount(1)
    await post.getByText('Show more').tap()
    await expect(post).toHaveClass(/open/)
    await expect(post.locator('.meta')).toContainText('Paid')
    await swipe(page, post.locator('.meta'), 'left')
    await expect(post).toContainText('Saved')
    await goBack(page)
    await goTo(page, 'Read later')
    await expect(page.locator('.layer article .meta')).toContainText('Paid')
  })

  test('so does its headline in Catch up', async ({ page }) => {
    await start(page)
    const friend = await row(page, 'Friend').getAttribute('data-feed')
    await page.request.get(`/test/post?feed=${friend}&title=Cut+short&paid=1`)
    await open(page, 'Friend')
    await page.locator('.layer').getByLabel('Source options').tap()
    await page.locator('.sheet').getByText('Refresh').tap()
    await goBack(page)
    await goTo(page, 'Catch up')
    while (await card(page).locator('h2').textContent() !== 'Friend') {
      await page.getByRole('button', { name: 'Skip' }).tap()
      await page.waitForTimeout(300)
    }
    await expect(card(page).locator('.headlines li', { hasText: 'Cut short' }).locator('.headline')).toHaveText('Cut short Paid')
    await expect(card(page).locator('.headline small')).toHaveCount(1)
  })

  const long = (page: any) => page.locator('.feed article', { hasText: 'Tables post 3' })

  test('a long post starts shorter than the screen and opens in place', async ({ page }) => {
    await start(page)
    await open(page, 'Tables')
    const post = long(page), tall = () => post.evaluate((e: Element) => e.getBoundingClientRect().height)
    await expect(post).toBeVisible()
    await page.waitForTimeout(300)
    const before = await tall()
    expect(before).toBeLessThan(page.viewportSize()!.height * 0.6)
    const above = await post.evaluate((e: Element) => e.getBoundingClientRect().y)
    await post.locator('.excerpt').tap()
    await expect(post.locator('.html')).toContainText('More words.')
    await expect(page.locator('.layer')).toHaveCount(1) // still the feed
    expect(await tall()).toBeGreaterThan(before * 2)
    expect(await post.evaluate((e: Element) => e.getBoundingClientRect().y)).toBeCloseTo(above, 0)
    await post.getByRole('button', { name: 'Show less' }).tap()
    await expect(post.locator('.html')).toHaveCount(0)
    await expect(post.locator('h3')).toBeInViewport() // not left somewhere further down
    expect(await tall()).toBe(before)
  })

  test('only a title opens the original, from an open post too', async ({ page }) => {
    await opens(page)
    await start(page)
    await open(page, 'Tables')
    await long(page).locator('h3 button').tap()
    expect(await opened(page)).toEqual(['https://example.com/3'])
    await expect(long(page).locator('.html')).toHaveCount(0) // it didn't open here as well
    const title = await long(page).locator('h3').evaluate((e: Element) => parseFloat(getComputedStyle(e).fontSize))
    expect(title).toBeGreaterThan(16)
    expect((await long(page).locator('h3 button').boundingBox())!.height).toBeGreaterThanOrEqual(36)
    await long(page).locator('.excerpt').tap()
    await long(page).locator('.html p').first().tap()
    expect(await opened(page)).toHaveLength(1)
    // Far down an open post, holding the text still reaches the original.
    await feedBox(page).evaluate((e: Element) => { e.scrollTop += 400 })
    await expect(long(page).locator('h3')).not.toBeInViewport()
    await long(page).locator('.html p').last().dispatchEvent('contextmenu')
    await page.locator('.layer:not(.leaving)').getByText('Open original').tap()
    expect(await opened(page)).toEqual(['https://example.com/3', 'https://example.com/3'])
  })

  test('the name over a saved post opens its source at that post, and back is the saved one', async ({ page }) => {
    await start(page)
    await open(page, 'Tables')
    await swipe(page, long(page).locator('.meta'), 'left')
    await goBack(page)
    await goTo(page, 'Read later')
    await page.locator('.layer article .excerpt').tap()
    const layer = page.locator('.layer'), name = layer.last().locator('.bar h1 button')
    await expect(layer).toHaveCount(2)
    await page.waitForTimeout(300)
    await name.tap()
    await expect(layer).toHaveCount(3)
    await expect(title(page)).toHaveText('Tables')
    await expect(long(page)).toHaveClass(/open/)
    await expect(long(page).locator('h3')).toBeInViewport()
    await goBack(page)
    await expect(layer.last().locator('article .html')).toContainText('More words.')

    // Unsubscribed, there's nothing to open.
    await goBack(page)
    await goBack(page)
    await row(page, 'Tables').getByLabel('Options for Tables').tap()
    await page.locator('.sheet').getByText('Unsubscribe').tap()
    await goTo(page, 'Read later')
    await page.locator('.layer article .excerpt').tap()
    await expect(layer).toHaveCount(2)
    await expect(title(page)).toHaveText('Tables')
    await expect(name).toHaveCount(0)
  })

  test('a saved post opens; swiping right goes back, and pulling up past its end removes it', async ({ page }) => {
    await opens(page)
    await start(page)
    await unfold(page)
    await open(page, 'Weekly')
    for (const n of [4, 5]) await swipe(page, page.locator('article', { hasText: `Weekly post ${n}` }), 'left')
    await goBack(page)
    const layer = page.locator('.layer')
    await expect(layer).toHaveCount(0)
    await goTo(page, 'Read later')
    const list = page.locator('.layer[data-row=later] article[data-item]'), saved = list.filter({ hasText: 'Weekly post 5' })
    await expect(list).toHaveCount(2)
    await expect(saved).toContainText('Weekly')
    await saved.locator('h3 button').tap()
    expect(await opened(page)).toEqual(['https://example.com/5'])
    await expect(layer).toHaveCount(1)

    await expect(list.getByRole('button', { name: 'Show more' })).toHaveCount(0) // nothing opens in the list
    await saved.getByRole('button', { name: /^This is the text/ }).press('Enter') // without a finger too
    await expect(page.locator('.layer .html')).toBeVisible()
    await goBack(page)
    await expect(layer).toHaveCount(1)
    await saved.locator('.excerpt').tap()
    const post = layer.last().locator('article')
    await expect(post.locator('.html')).toContainText('A second paragraph.')
    await expect(post.getByRole('button', { name: /Show/ })).toHaveCount(0)
    await page.waitForTimeout(300)
    await swipe(page, post, 'right')
    await expect(layer).toHaveCount(1)
    await expect(list).toHaveCount(2)
    await expect(undo(page)).toHaveCount(0)

    await saved.locator('.excerpt').tap()
    await expect(post.locator('.html')).toBeVisible()
    await page.waitForTimeout(300)
    const sign = layer.locator('.liftsign')
    const f = await finger(page, 200, 600)
    await f.to(200, 540)
    await expect(sign).toHaveText('Remove')
    const half = await seen(sign)
    expect(half).toBeGreaterThan(0.2)
    expect(half).toBeLessThan(0.8)
    await f.to(200, 595) // or not
    await f.lift()
    await page.waitForTimeout(300)
    await expect(layer).toHaveCount(2)
    const g = await finger(page, 200, 600)
    await g.to(200, 430)
    expect(await seen(sign)).toBe(1)
    const edge = await layer.last().evaluate((e: Element) => e.getBoundingClientRect().bottom)
    expect((await sign.boundingBox())!.y).toBeCloseTo(edge + 12, 0) // in the space it uncovers
    await g.lift()
    await expect(layer).toHaveCount(1)
    await expect(list).toHaveText([/Weekly post 4/])
    await undo(page).tap()
    await expect(list).toHaveCount(2)

    // From the list, a swipe still removes it, at once, and not the one that's
    // still sliding out of its place.
    await swipe(page, saved, 'left')
    await expect(list).toHaveText([/Weekly post 4/])

    // The other way goes back, as it does everywhere.
    await swipe(page, list, 'right')
    await expect(layer).toHaveCount(0)
    await goTo(page, 'Read later')
    await expect(list).toHaveText([/Weekly post 4/])
  })

  test('removing a saved post from its own menu closes it', async ({ page }) => {
    await start(page)
    await unfold(page)
    await open(page, 'Weekly')
    await swipe(page, page.locator('article', { hasText: 'Weekly post 5' }), 'left')
    await goBack(page)
    await goTo(page, 'Read later')
    await page.locator('.layer[data-row=later] .excerpt').tap()
    await page.locator('.layer').last().getByLabel(/Options/).tap()
    await page.locator('.sheet').getByText('Remove from Read later').tap()
    await expect(page.locator('.layer')).toHaveCount(1)
    await expect(page.locator('.layer article')).toHaveCount(0)
    await expect(undo(page)).toBeVisible()
  })

  test('holding an image or a link is left to the browser', async ({ page }) => {
    await page.route('https://example.com/**', r => r.fulfill({ contentType: 'image/svg+xml', body: '<svg xmlns="http://www.w3.org/2000/svg" width="300" height="2000"/>' }))
    await start(page)
    await unfold(page)
    await open(page, 'Pictures')
    const post = page.locator('.feed article').first()
    await expect(post.locator('.html img')).toHaveAttribute('alt', 'A cat asleep on a keyboard')
    // However tall the picture, a closed post leaves room for the next one.
    expect(await post.evaluate((e: Element) => e.getBoundingClientRect().height)).toBeLessThan(page.viewportSize()!.height * 0.8)
    await expect(post.getByRole('button', { name: 'Show more' })).toBeVisible()
    const held = (on: string) => post.locator(on).first().evaluate((e: Element) => {
      const ev = new MouseEvent('contextmenu', { bubbles: true, cancelable: true })
      e.dispatchEvent(ev)
      return ev.defaultPrevented
    })
    expect(await held('.html img')).toBe(false)
    expect(await held('.html a')).toBe(false)
    await expect(page.locator('.sheet')).toHaveCount(0)
    expect(await held('.html p')).toBe(true)
  })

  test('tapping a title opens the post, or shares it if that was chosen', async ({ page }) => {
    await opens(page)
    await page.addInitScript(() => {
      (window as any).shared = []
      navigator.share = async d => { (window as any).shared.push(d!.url) }
      if (!localStorage.getItem('openIn')) localStorage.setItem('openIn', 'org.mozilla.firefox') // from when it named a browser
    })
    const shared = () => page.evaluate(() => (window as any).shared)
    const title = page.locator('.feed article h3 button', { hasText: 'Friend post 5' })
    await start(page)
    await open(page, 'Friend')
    await title.tap()
    expect(await opened(page)).toEqual(['https://example.com/5'])
    await goBack(page)
    await page.getByLabel('Settings', { exact: true }).tap()
    const choice = page.getByLabel('Open links in')
    await expect(choice.locator('option')).toHaveText(['Browser', 'Share menu'])
    await expect(choice).toHaveValue('')
    await choice.selectOption({ label: 'Share menu' })
    await page.reload()
    await open(page, 'Friend')
    await title.tap()
    expect(await shared()).toEqual(['https://example.com/5'])
    await expect(page.locator('.toast > div')).toHaveCount(0)
    expect(await opened(page)).toEqual([])
    await page.locator('article', { hasText: 'Friend post 5' }).getByLabel(/Options/).tap()
    await page.locator('.sheet').getByText('Open original').tap() // still what it says
    await expect.poll(() => opened(page)).toEqual(['https://example.com/5'])
  })

  test('a link in a post does what a title does', async ({ page }) => {
    await opens(page)
    await page.addInitScript(() => {
      (window as any).shared = []
      navigator.share = async d => { (window as any).shared.push(d) }
    })
    const shared = () => page.evaluate(() => (window as any).shared)
    // Whether the browser is left to follow it. It never does here.
    const left = (how: { ctrlKey?: boolean } = {}) => page.locator('.feed article .html a').first().evaluate((e: Element, how) => {
      let left = false
      addEventListener('click', ev => { left = !ev.defaultPrevented; ev.preventDefault() }, { once: true })
      e.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, ...how }))
      return left
    }, how)
    await start(page)
    await unfold(page)
    await page.getByLabel('Settings', { exact: true }).tap()
    await page.getByLabel('Open links in').waitFor()
    await page.getByLabel('Read links here').uncheck()
    await goBack(page)
    await open(page, 'Pictures')
    expect(await left()).toBe(true)
    expect(await shared()).toEqual([])
    await goBack(page)
    await page.getByLabel('Settings', { exact: true }).tap()
    await page.getByLabel('Open links in').selectOption({ label: 'Share menu' })
    await goBack(page)
    await open(page, 'Pictures')
    expect(await left()).toBe(false)
    const link = page.locator('.feed article .html a').first()
    expect(await shared()).toEqual([{ title: await link.textContent(), url: await link.getAttribute('href') }])
    expect(await left({ ctrlKey: true })).toBe(true) // a new tab was asked for
    await link.evaluate((e: Element) => e.setAttribute('href', 'mailto:me@example.com'))
    expect(await left()).toBe(true)
    expect(await shared()).toHaveLength(1)

    // So does the link to a source's site.
    await page.locator('.layer .bar h1 button').tap()
    const site = page.getByText('Visit site')
    await site.tap()
    expect((await shared()).slice(1)).toEqual([{ title: 'Pictures', url: await site.getAttribute('href') }])
  })
})

test.describe('the message at the bottom', () => {
  const bar = (page: any) => page.locator('.toast > div:not(.leaving)')
  const edges = (l: any) => l.evaluate((e: Element) => { const b = e.getBoundingClientRect(); return { top: b.top, bottom: b.bottom } })
  /** Scrolled as far as it goes, the last thing there is in the clear. */
  const clear = async (page: any, list: string, last: string) => {
    await page.waitForTimeout(300)
    await expect(bar(page)).toBeVisible()
    await page.locator(list).evaluate((e: Element) => { e.scrollTop = e.scrollHeight })
    expect((await edges(page.locator(list).locator(last).last())).bottom).toBeLessThanOrEqual((await edges(bar(page))).top)
  }

  test('never covers the last post, which can be swiped right after the one before', async ({ page }) => {
    await start(page)
    await unfold(page)
    await open(page, 'Weekly')
    const post = (n: number) => page.locator('.feed article', { hasText: `Weekly post ${n}` })
    await expect(post(5)).toBeVisible()
    await page.waitForTimeout(300)
    await swipe(page, post(4), 'left')
    await clear(page, '.feed', 'article')
    const { top, bottom } = await edges(post(5))
    await drag(page, [250, (top + bottom) / 2], [60, (top + bottom) / 2])
    await expect(post(5)).toContainText('Saved')
    await expect(post(4)).toContainText('Saved')
  })

  test('nor the last source, saved post or headline', async ({ page }) => {
    await page.setViewportSize({ width: 412, height: 420 })
    await start(page)
    await unfold(page)
    await swipe(page, row(page, 'Daily'), 'right')
    await clear(page, '#sources', 'li')
    await open(page, 'Weekly')
    await feedBox(page).evaluate((e: Element) => { e.scrollTop = 0 })
    for (const n of [1, 2, 3]) {
      const post = page.locator('.feed article', { hasText: `Weekly post ${n}` })
      await post.evaluate((e: Element) => e.scrollIntoView({ block: 'center' }))
      await swipe(page, post, 'left')
      await expect(post).toContainText('Saved')
    }
    await goBack(page)
    await goTo(page, 'Read later')
    await clear(page, '.layer .scroll', 'article')
    await goBack(page)
    await goTo(page, 'Catch up')
    await clear(page, '.card.front .scroll', '.headlines li')
  })

  test('leaves the button for new posts alone', async ({ page }) => {
    await start(page)
    await unfold(page)
    await open(page, 'Weekly')
    const id = await page.locator('li[data-feed]', { hasText: 'Weekly' }).getAttribute('data-feed')
    await page.request.get(`/test/post?feed=${id}&title=Late+news`)
    await page.locator('.layer').getByLabel('Source options').tap()
    await page.locator('.sheet').getByText('Refresh').tap()
    await expect(page.locator('.fresh')).toBeVisible()
    await swipe(page, page.locator('.feed article', { hasText: 'Weekly post 3' }), 'left')
    await clear(page, '.feed', 'article')
    expect((await edges(bar(page))).bottom).toBeLessThanOrEqual((await edges(page.locator('.fresh'))).top)
  })
})

test.describe('gestures', () => {
  test('swiping a source right marks it read, left puts it back', async ({ page }) => {
    await start(page)
    const f = row(page, 'Friend')
    await swipe(page, f, 'right')
    await expect(f.locator('.count')).toHaveCount(0)
    await undo(page).tap()
    await expect(f.locator('.count')).toHaveText('3')
    await swipe(page, f, 'right')
    await expect(f.locator('.count')).toHaveCount(0)
    await swipe(page, f, 'left')
    await expect(f.locator('.count')).toHaveText('3')
    await expect(page.locator('.layer')).toHaveCount(0)
  })

  test('a short swipe, or one from the screen edge, does nothing', async ({ page }) => {
    await start(page)
    const f = row(page, 'Friend')
    const y = (await f.boundingBox())!.y + 30
    await drag(page, [100, y], [190, y], { ms: 700 })
    await drag(page, [8, y], [300, y])
    await page.waitForTimeout(300)
    await expect(f.locator('.count')).toHaveText('3')
    await expect(page.locator('.layer')).toHaveCount(0)
  })

  test('swiping right closes a feed; left on a post saves it', async ({ page }) => {
    await start(page)
    await open(page, 'Friend')
    const post = page.locator('.feed article', { hasText: 'Friend post 4' })
    await swipe(page, post, 'left')
    await expect(post).toContainText('Saved')
    await swipe(page, post, 'right')
    await expect(page.locator('.layer')).toHaveCount(0)
  })

  test('a wide table scrolls instead of closing the feed', async ({ page }) => {
    await start(page)
    await open(page, 'Tables')
    await page.locator('article', { hasText: 'Tables post 3' }).getByRole('button', { name: 'Show more' }).tap()
    const box = page.locator('.feed .wide')
    await box.scrollIntoViewIfNeeded()
    await swipe(page, box, 'left')
    await page.waitForTimeout(300)
    expect(await box.evaluate((e: Element) => e.scrollLeft)).toBeGreaterThan(50)
    await swipe(page, box, 'right')
    await expect(page.locator('.layer')).toHaveCount(1)
  })

  test('sideways page scroll never appears', async ({ page }) => {
    await start(page)
    for (const name of ['Daily', 'Tables']) {
      await open(page, name)
      await expect(page.locator('article').first()).toBeAttached()
      expect(await feedBox(page).evaluate((e: Element) => e.scrollWidth - e.clientWidth)).toBeLessThanOrEqual(0)
      await goBack(page)
    }
  })
})

test.describe('catch up', () => {
  test('decides each source once, and undoes', async ({ page }) => {
    await start(page)
    await goTo(page, 'Catch up')
    const counter = page.locator('.layer .deckbar span')
    await expect(counter).toHaveText('1 of 4')
    const first = await card(page).locator('h2').textContent()
    await swipe(page, card(page), 'right')
    await expect(counter).toHaveText('2 of 4')
    await page.locator('.deckbar button').tap()
    await expect(counter).toHaveText('1 of 4')
    await expect(card(page).locator('h2')).toHaveText(first!)
    await swipe(page, card(page), 'left')
    await page.getByRole('button', { name: 'Mark read' }).tap()
    await page.getByRole('button', { name: 'Skip' }).tap()
    await page.getByRole('button', { name: 'Mark read' }).tap()
    await expect(page.locator('.end')).toContainText('You’re caught up')
    await expect(page.locator('.end .smile')).toBeVisible()
    await expect(page.locator('.end li')).toHaveCount(2)
  })

  test('what it read is folded away in the list, even before its end', async ({ page }) => {
    await start(page)
    await goTo(page, 'Catch up')
    const first = (await card(page).locator('h2').textContent())!
    for (let n = 2; n <= 4; n++) {
      await page.getByRole('button', { name: 'Mark read' }).tap()
      await expect(page.locator('.layer .deckbar span')).toHaveText(`${n} of 4`)
    }
    const last = (await card(page).locator('h2').textContent())!
    await goBack(page) // before its end
    await expect(row(page, last).locator('.count')).toHaveCount(1)
    await expect(row(page, first)).toHaveCount(0)
    await expect(page.getByRole('button', { name: 'More in Other' })).toBeVisible()
    await goTo(page, 'Catch up')
    await page.getByRole('button', { name: 'Skip' }).tap()
    await page.locator('.end li button', { hasText: last }).tap() // skipped, then read from there after all
    await expect(page.locator('.feed article').first()).toBeVisible()
    await finish(page)
    await goBack(page)
    await expect(row(page, last)).toHaveCount(0)
    await expect(page.locator('#sources li[data-feed]')).toHaveCount(0)
  })

  test('what was skipped is listed at its end only while it has unread posts', async ({ page }) => {
    await start(page)
    await goTo(page, 'Catch up')
    for (let n = 2; n <= 4; n++) {
      await page.getByRole('button', { name: 'Skip' }).tap()
      await expect(page.locator('.layer .deckbar span')).toHaveText(`${n} of 4`)
    }
    await page.getByRole('button', { name: 'Skip' }).tap()
    const left = page.locator('.end li .name')
    await expect(left).toHaveCount(4)
    const [first, ...others] = await left.allTextContents()
    await page.locator('.end li button', { hasText: first }).tap()
    await expect(page.locator('.feed article').first()).toBeVisible()
    await goBack(page) // nothing read, so it's still there
    await expect(left).toHaveText([first, ...others])
    await page.locator('.end li button', { hasText: first }).tap()
    await expect(page.locator('.feed article').first()).toBeVisible()
    await finish(page)
    await expect(left).toHaveText(others)
  })

  test('it stays where it was left while the list is looked at', async ({ page }) => {
    await start(page)
    await goTo(page, 'Catch up')
    const counter = page.locator('.layer .deckbar span'), name = card(page).locator('h2')
    const first = (await name.textContent())!
    await swipe(page, card(page), 'left')
    await expect(counter).toHaveText('2 of 4')
    const second = (await name.textContent())!
    await goBack(page)
    await goTo(page, 'Catch up')
    await expect(counter).toHaveText('2 of 4')
    await expect(name).toHaveText(second)
    await expect(page.locator('.card.gone')).toHaveCount(0)
    await page.locator('.deckbar button').tap()
    await expect(name).toHaveText(first)
  })

  test('is shuffled anew each time, and keeps its order meanwhile', async ({ page }) => {
    await page.addInitScript(() => { let n = 0; Math.random = () => 1 / ++n }) // each comes before the last
    await start(page)
    const listed = await page.locator('#sources li[data-feed] .name').allTextContents()
    expect(listed).toHaveLength(4)
    const through = async () => {
      const names: string[] = []
      for (let n = 1; n <= 4; n++) {
        await expect(page.locator('.layer .deckbar span')).toHaveText(`${n} of 4`)
        names.push((await card(page).locator('h2').textContent())!)
        await page.getByRole('button', { name: 'Skip' }).tap()
      }
      await expect(page.locator('.end')).toContainText('You’re caught up')
      return names
    }
    await goTo(page, 'Catch up')
    expect(await through()).toEqual([...listed].reverse())
    await goBack(page)
    await page.evaluate(() => { Math.random = () => 0.5 })
    await goTo(page, 'Catch up')
    expect(await through()).toEqual(listed)
  })

  test('a section with nothing unread is browsed without changing anything', async ({ page }) => {
    await start(page)
    await swipe(page, row(page, 'Friend'), 'right')
    await page.getByLabel(/^Catch up on People/).tap()
    await expect(page.locator('.layer .card.front h2')).toHaveText('Friend')
    await expect(page.getByRole('button', { name: 'Mark read' })).toHaveCount(0)
    await page.getByRole('button', { name: 'Next' }).tap()
    await page.waitForTimeout(400)
    await expect(page.locator('.layer .end')).toBeVisible()
  })

  test('tapping a headline opens the feed at that post, already open', async ({ page }) => {
    await start(page)
    await goTo(page, 'Catch up')
    while (await card(page).locator('h2').textContent() !== 'Tables') {
      await page.getByRole('button', { name: 'Skip' }).tap()
      await page.waitForTimeout(300)
    }
    await card(page).locator('.headlines button', { hasText: 'Tables post 3' }).tap()
    const post = page.locator('.feed article', { hasText: 'Tables post 3' })
    await expect(post.locator('.html')).toContainText('More words.')
    await page.waitForTimeout(300)
    const top = (await feedBox(page).boundingBox())!.y
    expect((await post.boundingBox())!.y - top).toBeLessThan(20)
    expect((await post.boundingBox())!.y - top).toBeGreaterThanOrEqual(0)
    await expect(page.locator('.feed article.open')).toHaveCount(1)
    const at = page.locator('.feed article.open')
    await expect(at).toHaveClass(/unread/) // not grey while it's being read
    await finish(page)
    // The one before it was passed over, so its card is done with.
    await expect(page.locator('.layer').getByRole('heading', { name: 'Tables' })).toHaveCount(0)
    await goBack(page)
    await expect(row(page, 'Daily').locator('.count')).toHaveText('60')
    await expect(row(page, 'Tables').locator('.count')).toHaveCount(0)
  })

  test('going back from a source skips what is left of it', async ({ page }) => {
    await start(page)
    await goTo(page, 'Catch up')
    const counter = page.locator('.layer .deckbar span'), left = page.locator('.end li .name')
    const first = (await card(page).locator('h2').textContent())!, had = await card(page).locator('.title .quiet').textContent()
    const look = async () => {
      await card(page).locator('.title').tap()
      await expect(page.locator('.feed article').first()).toBeVisible()
      await goBack(page)
    }
    await look()
    await expect(counter).toHaveText('2 of 4')
    await expect(card(page).locator('h2')).not.toHaveText(first)
    await page.locator('.deckbar button').tap()
    await expect(counter).toHaveText('1 of 4')
    await expect(card(page).locator('h2')).toHaveText(first)
    await expect(card(page).locator('.title .quiet')).toHaveText(had!)
    await look()
    for (let n = 2; n <= 4; n++) {
      await expect(counter).toHaveText(`${n} of 4`)
      await page.getByRole('button', { name: 'Mark read' }).tap()
    }
    await expect(left).toHaveText([first])
  })

  test('tapping anywhere else on a card opens the feed too', async ({ page }) => {
    await start(page)
    await page.getByLabel(/^Catch up on People/).tap()
    await page.waitForTimeout(300)
    const text = card(page).last().locator('.scroll')
    const { x, y, width, height } = (await text.boundingBox())!
    const last = (await text.locator('.headlines li').last().boundingBox())!
    expect(last.y + last.height).toBeLessThan(y + height - 60) // there's nothing where it taps
    await swipe(page, card(page).last(), 'left') // a swipe from there isn't a tap
    await expect(page.locator('.layer')).toHaveCount(1)
    await page.locator('.layer .deckbar button').tap()
    await page.waitForTimeout(300)
    await page.touchscreen.tap(x + width / 2, y + height - 30)
    await expect(page.locator('.feed article', { hasText: 'Friend post 4' })).toBeVisible()
    await expect(page.locator('.layer')).toHaveCount(2)
  })

  test('a card read to the end moves on, and Undo brings it all back', async ({ page }) => {
    await start(page)
    await page.getByLabel(/^Catch up on People/).tap()
    await page.waitForTimeout(300)
    await card(page).last().locator('.title').tap()
    await expect(page.locator('.feed article').first()).toBeVisible()
    await finish(page)
    await expect(page.locator('.layer .end')).toBeVisible()
    await page.locator('.layer .deckbar button').tap()
    await expect(page.locator('.layer .card.front')).toContainText('3 unread')
  })
})

test.describe('safety', () => {
  test('nothing in a post runs', async ({ page }) => {
    await start(page)
    await open(page, 'Hostile')
    await expect(page.locator('.feed article').last()).toContainText('After')
    expect(await page.evaluate(() => (window as any).pwned)).toBeUndefined()
    expect(await page.locator('.feed .html :is(script, style, svg, [onclick])').count()).toBe(0)
  })

  test('the policy stops injected script', async ({ page }) => {
    await start(page)
    await page.evaluate(() => {
      const d = document.createElement('div')
      document.body.append(d)
      d.innerHTML = '<img src="/none" onerror="window.pwned=1">'
      const s = document.createElement('script')
      s.textContent = 'window.pwned=2'
      document.body.append(s)
    })
    await page.waitForTimeout(300)
    expect(await page.evaluate(() => (window as any).pwned)).toBeUndefined()
  })

  test('a shared address only fills in the form', async ({ page }) => {
    await start(page, 'small', '/share?text=Look+https%3A%2F%2Fblog.example%2F')
    await expect(page.locator('#address')).toHaveValue('https://blog.example/')
    await page.waitForTimeout(300)
    expect(await (await page.request.get('/test/previews')).text()).toBe('0')
    await page.getByRole('button', { name: 'Find feed' }).tap()
    await expect(page.locator('.preview')).toContainText('A first post')
    await page.getByRole('button', { name: 'Subscribe', exact: true }).tap()
    await expect(row(page, 'New Source')).toBeVisible()
  })
})

test('the logo winks when it is pressed, every time', async ({ page }) => {
  await start(page)
  const logo = page.locator('.logo'), seen = (part: string) => logo.locator(part).evaluate(e => Number(getComputedStyle(e).opacity))
  const halfway = () => logo.evaluate(e => { for (const a of e.getAnimations({ subtree: true })) { a.pause(); a.currentTime = 300 } })
  const finish = () => logo.evaluate(e => { for (const a of e.getAnimations({ subtree: true })) a.finish() })
  for (const motion of ['no-preference', 'no-preference', 'reduce'] as const) {
    await page.emulateMedia({ reducedMotion: motion })
    expect([await seen('.eye'), await seen('.lid')]).toEqual([1, 0])
    await page.getByRole('button', { name: 'YarrMatey' }).click()
    await halfway()
    expect([await seen('.eye'), await seen('.lid')]).toEqual([0, 1])
    expect(await logo.locator('.face').evaluate(e => getComputedStyle(e).transform !== 'none')).toBe(motion !== 'reduce')
    await finish()
    await expect(logo).not.toHaveClass(/wink/)
  }
})

test('in the dark the patch is over the other eye', async ({ page }) => {
  await start(page)
  const x = (part: string) => page.locator('.logo ' + part).evaluate(e => { const b = e.getBoundingClientRect(), l = e.closest('svg')!.getBoundingClientRect(); return (b.x + b.width / 2 - l.x) / l.width })
  for (const [colorScheme, eye, patch] of [['light', 0.28, 0.7], ['dark', 0.72, 0.3]] as const) {
    await page.emulateMedia({ colorScheme })
    expect(await x('.eye')).toBeCloseTo(eye, 1)
    expect(await x('.eyepatch path:last-child')).toBeCloseTo(patch, 1)
  }
})

test('offline, the logo wears an eye mask and a frown, until it’s back', async ({ page, context }) => {
  await start(page)
  const box = (part: string) => page.locator('.logo ' + part).evaluate(e => { const b = e.getBoundingClientRect(), l = e.closest('svg')!.getBoundingClientRect(); return { x: (b.x + b.width / 2 - l.x) / l.width, y: (b.y + b.height / 2 - l.y) / l.height } })
  /** Whether the ends of the mouth are above its middle. */
  const smiles = () => page.locator('.logo .grin path').evaluate(e => { const m = (e as SVGPathElement).getScreenCTM()!; return new DOMPoint(175, 0).matrixTransform(m).y < new DOMPoint(124, -124).matrixTransform(m).y })
  const refresh = () => page.getByLabel('Refresh all').tap()
  expect((await box('.mask path:last-child')).y).toBeLessThan(0) // out of sight
  expect(await smiles()).toBe(true)
  await context.setOffline(true)
  await refresh()
  await expect(page.locator('.side .bar [role=status]')).toHaveText('Offline') // for those who can't see it
  await expect(page.locator('.logo .eye')).not.toBeVisible()
  await expect.poll(smiles).toBe(false)
  await expect.poll(async () => (await box('.eyepatch path:last-child')).y).toBeLessThan(0)
  const mask = await box('.mask path:last-child')
  expect(mask.x).toBeCloseTo(0.5, 1)
  expect(mask.y).toBeCloseTo(0.4, 1)
  await context.setOffline(false)
  await refresh()
  await expect(page.locator('.logo .eye')).toBeVisible()
  await expect.poll(smiles).toBe(true)
})

test('everything works offline, and changes are sent later', async ({ page, context }) => {
  await start(page)
  await page.evaluate(() => navigator.serviceWorker.ready.then(() => {}))
  await expect.poll(() => page.evaluate(() => !!navigator.serviceWorker.controller)).toBe(true)
  await context.setOffline(true)
  await page.reload()
  await expect(row(page, 'Friend').locator('.count')).toHaveText('3')
  await open(page, 'Friend')
  await expect(page.locator('article', { hasText: 'Friend post 6' }).locator('.html')).toContainText('A second paragraph.')
  await finish(page)
  await unfold(page)
  await swipe(page, row(page, 'Weekly'), 'right')
  await swipe(page, row(page, 'Daily'), 'right')
  await expect(row(page, 'Daily').locator('.count')).toHaveCount(0)
  await context.setOffline(false)
  await page.reload()
  const markers = () => page.evaluate(async () => {
    const r = await fetch('/api/sync?since=0', { headers: { 'X-Reader': '1', 'X-App-Version': '1' } })
    return Object.fromEntries((await r.json()).feeds.map((f: any) => [f.title, f.unread]))
  })
  await expect.poll(markers).toMatchObject({ Daily: 0, Friend: 0 })
})

test.describe('updating the app', () => {
  const second = (page: Page) => expect(page.locator('html')).toHaveAttribute('data-version', 'second')
  const first = (page: Page) => expect(page.locator('html')).not.toHaveAttribute('data-version')
  const button = (page: Page) => page.getByRole('button', { name: 'Update the app' })
  const ship = (page: Page, how: string) => page.request.get('/test/ship?' + how)
  const settings = (page: Page) => page.getByLabel(/^Settings/).tap()
  async function installed(page: Page) {
    await start(page)
    await expect.poll(() => page.evaluate(() => !!navigator.serviceWorker.controller)).toBe(true)
  }

  test('takes a new version now, and keeps it offline', async ({ page }) => {
    await installed(page)
    await ship(page, 'name=second')
    await settings(page)
    await button(page).tap()
    await second(page)
    await expect(row(page, 'Friend').locator('.count')).toHaveText('3')
    await page.request.get('/test/down')
    await page.reload()
    await expect(row(page, 'Friend').locator('.count')).toHaveText('3')
    await second(page)
  })

  test('takes one that was waiting for the next launch', async ({ page }) => {
    await installed(page)
    await ship(page, 'name=second')
    await page.reload()
    await expect.poll(() => page.evaluate(async () => !!(await navigator.serviceWorker.getRegistration())?.waiting)).toBe(true)
    await first(page)
    await page.request.get('/test/down') // it's here already
    await settings(page)
    await button(page).tap()
    await second(page)
  })

  const line = (page: Page) => button(page).locator('small')
  const notes = (page: Page) => page.getByRole('list', { name: 'What’s new' }).getByRole('listitem')
  const due = (page: Page) => page.getByLabel('Settings, update available', { exact: true })
  const found = (page: Page, ...titles: string[]) => page.request.get('/test/newest?' + titles.map(t => 'title=' + encodeURIComponent(t)).join('&'))
  const going = (page: Page) => page.getByRole('button', { name: 'Updating…' }).locator('small')

  test('a dot on Settings says there is one, and Settings what it changes', async ({ page }) => {
    await installed(page)
    await found(page, 'Seven', 'Six <img src=x onerror=window.pwned=1>', 'Five', 'Four', 'Three', 'Two', 'One')
    await page.reload()
    await due(page).tap()
    await expect(line(page)).toHaveText('7 changes, ready 2h ago')
    await expect(notes(page)).toHaveText(['Seven', 'Six <img src=x onerror=window.pwned=1>', 'Five', 'Four', 'Three'])
    await page.getByRole('button', { name: 'Show more' }).tap()
    await expect(notes(page)).toHaveCount(7)
    await expect(page.getByRole('button', { name: 'Show less' })).toBeFocused()
    expect(await page.evaluate(() => (window as any).pwned)).toBeUndefined()
    await merge(page, 'name=second&state=done')
    await button(page).tap()
    await expect(page.locator('html')).toHaveAttribute('data-version', 'second', { timeout: 15000 })
    await expect(page.getByLabel('Settings', { exact: true })).toBeVisible()
    await expect(due(page)).toHaveCount(0)
  })

  test('without one there is no dot', async ({ page }) => {
    await installed(page)
    await found(page)
    await page.reload()
    await settings(page)
    await expect(line(page)).toHaveText('Up to date, checked 5m ago')
    await expect(notes(page)).toHaveCount(0)
  })

  test('the dot is there offline', async ({ page }) => {
    await installed(page)
    await found(page, 'One')
    await page.reload()
    await expect(due(page)).toBeVisible()
    await page.request.get('/test/down')
    await page.reload()
    await expect(due(page)).toBeVisible()
  })

  test('gets what another device put on the server, and says it is ready', async ({ page }) => {
    await installed(page)
    await found(page, 'One')
    await page.reload()
    await expect(due(page)).toBeVisible()
    await ship(page, 'name=second')
    await page.getByLabel('Refresh all').tap()
    await due(page).tap()
    await expect(line(page)).toHaveText('Ready to open')
    await expect(notes(page)).toHaveCount(0)
    await first(page)
    await button(page).tap()
    await second(page)
    await expect(page.getByLabel('Settings', { exact: true })).toBeVisible()
  })

  test('says which step an update is at, also to who opens the app later', async ({ page }) => {
    const step = (how: string) => page.request.get('/test/step?' + how)
    await installed(page)
    await found(page, 'One')
    await step('name=building')
    await page.reload()
    await due(page).tap()
    await expect(going(page)).toHaveText('Building · 3 min')
    await step('name=restarting')
    await expect(going(page)).toHaveText('Restarting · 3 min')
    await step('state=failed')
    await expect(line(page)).toHaveText('Couldn’t be installed, just now')
    await expect(notes(page)).toHaveText(['One'])
    await first(page)
  })

  test('says so when there is none', async ({ page }) => {
    await installed(page)
    await settings(page)
    await button(page).tap()
    await expect(page.locator('.toast')).toContainText('No new version')
    await expect(button(page)).toBeVisible() // still in settings
  })

  const merge = (page: Page, how: string) => page.request.get('/test/merge?' + how)

  test('never takes away what you went on to read', async ({ page }) => {
    await installed(page)
    await merge(page, 'name=second&state=done')
    await settings(page)
    await button(page).tap()
    await goBack(page)
    await open(page, 'Friend')
    await expect(page.locator('.toast')).toContainText('A new version is ready', { timeout: 15000 })
    await first(page)
    await expect(title(page)).toHaveText('Friend')
    await undo(page).tap()
    await second(page)
  })

  for (const [state, text] of [['checking', 'still being tested'], ['refused', 'didn’t pass its tests'], ['failed', 'couldn’t be installed'], ['done', 'Updated']]) {
    test(`says how an update went: ${state}`, async ({ page }) => {
      await installed(page)
      await merge(page, 'state=' + state)
      await settings(page)
      await button(page).tap()
      await expect(page.locator('.toast')).toContainText(text, { timeout: 8000 })
      await expect(button(page)).toBeVisible()
      await first(page)
    })
  }

  test('follows another window that has moved on', async ({ page, context }) => {
    await installed(page)
    await settings(page)
    const other = await context.newPage()
    await other.goto('/')
    await ship(page, 'name=second')
    await settings(other)
    await button(other).tap()
    await second(other)
    await button(page).tap()
    await second(page)
  })

  // Being offline in a test doesn't stop the browser looking for a new version.
  for (const [how, path, text] of [['out of reach', 'down', 'You’re offline'], ['broken', 'ship?name=second&broken=1', 'couldn’t be downloaded']]) {
    test(`keeps the old version when the new one is ${how}`, async ({ page }) => {
      await installed(page)
      await page.request.get('/test/' + path)
      await settings(page)
      await button(page).tap()
      await expect(page.locator('.toast')).toContainText(text)
      await expect(button(page)).toBeVisible()
      await page.request.get('/test/down')
      await page.reload()
      await expect(row(page, 'Friend').locator('.count')).toHaveText('3')
      await first(page)
    })
  }
})

test('sources are one line each, with the read ones folded away', async ({ page }) => {
  await start(page)
  const heights = await page.locator('li[data-feed]').evaluateAll((es: Element[]) => es.map(e => e.getBoundingClientRect().height))
  for (const h of heights) { expect(h).toBeGreaterThanOrEqual(44); expect(h).toBeLessThan(50) }
  await expect(row(page, 'Daily')).not.toContainText('Daily post')

  const other = page.locator('section', { has: page.locator('h2', { hasText: 'Other' }) })
  await swipe(page, row(page, 'Hostile'), 'right')
  await swipe(page, row(page, 'Tables'), 'right')
  await expect(other.locator('li[data-feed]')).toHaveCount(2) // nothing goes while you're looking
  await page.waitForTimeout(500)
  await page.reload()
  const more = other.getByRole('button', { name: 'More in Other' })
  await expect(more).toHaveText('More')
  await expect(other.locator('li[data-feed]')).toHaveCount(0)
  await expect(row(page, 'Daily')).toBeVisible()
  const at = (await more.boundingBox())!.y
  await more.tap()
  await expect(other.locator('li[data-feed]')).toHaveCount(3)
  await expect(more).toHaveAttribute('aria-expanded', 'true')
  expect((await more.boundingBox())!.y).toBeCloseTo(at, 0) // still under the finger
  await more.tap()
  await expect(other.locator('li[data-feed]')).toHaveCount(0)
})

test('sources go by name or by time, unread ones first, and it stays that way', async ({ page }) => {
  await start(page)
  await unfold(page)
  const other = page.locator('section', { has: page.locator('h2', { hasText: 'Other' }) })
  const names = () => other.locator('.name').allTextContents()
  const to = (order: string) => page.getByRole('button', { name: 'Sort by ' + order })
  await to('name').tap()
  await expect(to('newest')).toBeVisible()
  expect(await names()).toEqual(['Hostile', 'Tables', 'Pictures']) // nothing new in the last

  await swipe(page, row(page, 'Hostile'), 'right')
  await swipe(page, row(page, 'Tables'), 'right')
  await page.waitForTimeout(500)
  await page.reload()
  await expect(to('newest')).toBeVisible()
  await other.getByRole('button', { name: 'More in Other' }).tap()
  await expect.poll(names).toEqual(['Hostile', 'Pictures', 'Tables'])
  await to('newest').tap()
  await expect.poll(names).toEqual(['Hostile', 'Tables', 'Pictures'])
  await page.reload()
  await expect(to('name')).toBeVisible()
})

for (const [where, use] of [
  ['a small phone', { viewport: { width: 360, height: 740 } }],
  ['a tablet', { viewport: { width: 1180, height: 820 } }],
  ['a computer', desk],
] as const) test.describe('on ' + where, () => {
  test.use(use)
  test('the app’s name fits beside the buttons', async ({ page }) => {
    await start(page)
    const whole = () => page.locator('.side .bar h1').evaluate(h => [h, h.firstElementChild!].every(e => e.scrollWidth <= e.clientWidth))
    expect(await whole()).toBe(true)
  })
})

test('managing sources: mute, move, unsubscribe and undo', async ({ page }) => {
  await start(page)
  const menu = (n: string, what: string) => row(page, n).getByLabel(/^Options/).tap().then(() => page.locator('.layer:not(.leaving) .sheet').getByText(what, { exact: true }).tap())
  await menu('Daily', 'Mute')
  await expect(row(page, 'Daily').locator('.row')).toHaveClass(/muted/)
  await menu('Friend', 'Move to section')
  await page.locator('.layer:not(.leaving) .sheet').getByText('News', { exact: true }).tap()
  await expect(page.locator('section', { has: page.locator('h2', { hasText: 'News' }) }).getByRole('button')).toContainText(['Catch up', 'Friend', 'More'].map(t => new RegExp(t)))
  await menu('Friend', 'Unsubscribe')
  await expect(row(page, 'Friend')).toHaveCount(0)
  await undo(page).tap()
  await expect(row(page, 'Friend')).toHaveCount(1)
})

test('an empty reader asks for a first source', async ({ page }) => {
  await start(page, 'empty')
  await expect(page.locator('.empty').first()).toContainText('You don’t follow anything yet')
  await page.locator('.empty').getByRole('button').tap()
  await expect(page.locator('#address')).toBeFocused()
})
