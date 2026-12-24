import { expect, test } from '@playwright/test'
import { card, drag, open, row, start, swipe, undo } from './help.ts'

const tab = (page: any, name: string) => page.locator('.tabbar').getByText(name, { exact: true }).tap()
const feedBox = (page: any) => page.locator('.scroll.feed')

test.describe('reading', () => {
  test('a feed opens at the New line and is read; leaving early can be undone', async ({ page }) => {
    await start(page)
    await expect(row(page, 'Daily').locator('.count')).toHaveText('60')
    await open(page, 'Daily')
    const line = page.locator('.newline')
    await expect(line).toBeInViewport()
    expect((await line.boundingBox())!.y).toBeLessThan(200)
    await expect(page.locator('.newline + article h3')).toHaveText('Daily post 21')
    await page.waitForTimeout(400)
    await page.goBack()
    await expect(row(page, 'Daily').locator('.count')).toHaveCount(0)
    const keep = undo(page)
    await expect(keep).toHaveText(/^Keep 5\d unread$/)
    const n = (await keep.textContent())!.match(/\d+/)![0]
    await keep.tap()
    await expect(row(page, 'Daily').locator('.count')).toHaveText(n)
  })

  test('the Keep offer survives the app being closed inside a feed', async ({ page }) => {
    await start(page)
    await open(page, 'Daily')
    await expect(page.locator('.newline')).toBeVisible()
    await page.waitForTimeout(700)
    await page.reload()
    await expect(undo(page)).toHaveText(/^Keep 5\d unread$/)
  })

  test('scrolling loads both ways and never moves what you are reading', async ({ page }) => {
    await start(page)
    await open(page, 'Daily')
    await expect(page.locator('.newline')).toBeVisible()
    await feedBox(page).evaluate((e: Element) => { e.scrollTop = 0 })
    await expect(page.locator('article[data-item]').first().locator('h3')).toHaveText('Daily post 1')
    await feedBox(page).evaluate(async (e: Element) => {
      for (let i = 0; i < 60; i++) { e.scrollTop = e.scrollHeight; await new Promise(r => setTimeout(r, 20)) }
    })
    await expect(page.locator('article[data-item]').last().locator('h3')).toHaveText('Daily post 80')
    await expect(page.locator('article[data-item]')).toHaveCount(80)
    await page.goBack()
    await expect(row(page, 'Daily').locator('.count')).toHaveCount(0)
    await expect(undo(page)).toHaveCount(0)
  })

  test('mark unread from here sticks', async ({ page }) => {
    await start(page)
    await open(page, 'Friend')
    await page.locator('article', { hasText: 'Friend post 5' }).getByLabel(/Options/).tap()
    await page.getByText('Mark unread from here').tap()
    await expect(page.locator('.sheet')).toHaveCount(0)
    await page.goBack()
    await expect(row(page, 'Friend').locator('.count')).toHaveText('2')
  })

  test('new posts wait behind a button', async ({ page }) => {
    await start(page)
    await open(page, 'Friend')
    await expect(page.locator('.newline')).toBeVisible()
    const friend = await row(page, 'Friend').getAttribute('data-feed')
    await page.request.get(`/test/post?feed=${friend}&title=Late+news`)
    await page.getByText('Pull up to refresh').tap()
    await expect(page.locator('.fresh')).toHaveText('1 new')
    await expect(page.locator('article', { hasText: 'Late news' })).toHaveCount(0)
    await page.locator('.fresh').tap()
    await expect(page.locator('article h3', { hasText: 'Late news' })).toBeInViewport()
    await page.goBack()
    await page.waitForTimeout(300)
    await expect(row(page, 'Friend').locator('.count')).toHaveCount(0)
  })

  test('an article opens, saves and closes', async ({ page }) => {
    await start(page)
    await open(page, 'Weekly')
    await page.locator('article h3', { hasText: 'Weekly post 5' }).tap()
    await expect(page.locator('.article h1')).toHaveText('Weekly post 5')
    await expect(page.locator('.article .html')).toContainText('A second paragraph.')
    await page.locator('.tools').getByText('Read later').tap()
    await expect(page.locator('.tools').getByText('Saved')).toBeVisible()
    await page.goBack()
    await page.goBack()
    await expect(page.locator('.layer')).toHaveCount(0)
    await tab(page, 'Read later')
    await expect(page.locator('li[data-item] .name')).toHaveText('Weekly post 5')
    await swipe(page, page.locator('li[data-item]'), 'right')
    await expect(page.locator('li[data-item]')).toHaveCount(0)
    await undo(page).tap()
    await expect(page.locator('li[data-item]')).toHaveCount(1)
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
    const post = page.locator('article', { hasText: 'Friend post 4' })
    await swipe(page, post, 'left')
    await expect(post).toContainText('Saved')
    await swipe(page, post, 'right')
    await expect(page.locator('.layer')).toHaveCount(0)
  })

  test('a wide table scrolls instead of closing the article', async ({ page }) => {
    await start(page)
    await open(page, 'Tables')
    await page.locator('article h3', { hasText: 'Tables post 3' }).tap()
    const box = page.locator('.article .wide')
    await box.scrollIntoViewIfNeeded()
    await swipe(page, box, 'left')
    await page.waitForTimeout(300)
    expect(await box.evaluate((e: Element) => e.scrollLeft)).toBeGreaterThan(50)
    await swipe(page, box, 'right')
    await expect(page.locator('.layer')).toHaveCount(2)
  })

  test('sideways page scroll never appears', async ({ page }) => {
    await start(page)
    for (const name of ['Daily', 'Tables']) {
      await open(page, name)
      await expect(page.locator('article').first()).toBeAttached()
      expect(await feedBox(page).evaluate((e: Element) => e.scrollWidth - e.clientWidth)).toBeLessThanOrEqual(0)
      await page.goBack()
      await expect(page.locator('.layer')).toHaveCount(0)
    }
  })
})

test.describe('catch up', () => {
  test('decides each source once, and undoes', async ({ page }) => {
    await start(page)
    await tab(page, 'Catch up')
    const counter = page.locator('.tab:not(.off) .deckbar span')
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
    await expect(page.locator('.end li')).toHaveCount(2)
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

  test('a deck of one ends too, and can be undone', async ({ page }) => {
    await start(page)
    await page.getByLabel(/^Catch up on People/).tap()
    await page.getByRole('button', { name: 'Skip' }).tap()
    await page.waitForTimeout(400)
    await expect(page.locator('.layer .end li')).toHaveText(/Friend/)
    await page.locator('.layer .deckbar button').tap()
    await expect(page.locator('.layer .card.front h2')).toHaveText('Friend')
  })
})

test.describe('safety', () => {
  test('nothing in a post runs', async ({ page }) => {
    const outside: string[] = []
    page.on('request', r => { if (new URL(r.url()).hostname !== 'localhost') outside.push(r.url()) })
    await start(page)
    await open(page, 'Hostile')
    await page.locator('article h3', { hasText: 'Hostile post 2' }).tap()
    await expect(page.locator('.article')).toContainText('After')
    expect(await page.evaluate(() => (window as any).pwned)).toBeUndefined()
    expect(await page.locator('.article script, .article style, .article svg:not(.tools svg), .article [onclick]').count()).toBe(0)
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

test('everything works offline, and changes are sent later', async ({ page, context }) => {
  await start(page)
  await page.evaluate(() => navigator.serviceWorker.ready.then(() => {}))
  await expect.poll(() => page.evaluate(() => !!navigator.serviceWorker.controller)).toBe(true)
  await context.setOffline(true)
  await page.reload()
  await expect(row(page, 'Friend').locator('.count')).toHaveText('3')
  await open(page, 'Friend')
  await page.locator('article h3', { hasText: 'Friend post 6' }).tap()
  await expect(page.locator('.article .html')).toContainText('A second paragraph.')
  await page.goBack()
  await page.goBack()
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

test('managing sources: mute, move, unsubscribe and undo', async ({ page }) => {
  await start(page)
  const menu = (n: string, what: string) => row(page, n).getByLabel(/^Options/).tap().then(() => page.locator('.layer:not(.leaving) .sheet').getByText(what, { exact: true }).tap())
  await menu('Daily', 'Mute')
  await expect(row(page, 'Daily').locator('.row')).toHaveClass(/muted/)
  await menu('Friend', 'Move to section')
  await page.locator('.layer:not(.leaving) .sheet').getByText('News', { exact: true }).tap()
  await expect(page.locator('section', { has: page.locator('h2', { hasText: 'News' }) }).locator('li[data-feed]')).toHaveCount(3)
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
