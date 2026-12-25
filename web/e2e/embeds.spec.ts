// What other sites put in posts. A picture stands in for a video until it's tapped.
import { expect, test, type Locator, type Page } from '@playwright/test'
import { desk, goBack, open, start } from './help.ts'

/** Notes what's asked of other sites, and answers for them. */
async function outside(page: Page) {
  const asked: { url: string; referer?: string }[] = []
  await page.context().route(u => u.hostname !== 'localhost', async r => {
    asked.push({ url: r.request().url(), referer: (await r.request().allHeaders()).referer })
    if (r.request().resourceType() === 'image') return r.fulfill({ contentType: 'image/svg+xml', body: '<svg xmlns="http://www.w3.org/2000/svg" width="480" height="360"><rect width="480" height="360" fill="#789"/></svg>' })
    return r.fulfill({ contentType: 'text/html', body: `<body style="background:#246"><script>
      let reached = 'nothing'; try { reached = parent.document.title } catch {}
      try { top.location = 'https://example.com/taken' } catch {}
      document.title = reached; document.body.textContent = 'playing, reached ' + reached</script>` })
  })
  return asked
}
const post = (page: Page, n: number) => page.locator('.feed article', { hasText: `Embeds post ${n}` })
const player = 'https://www.youtube-nocookie.com'

test('a video plays where its picture was, told only which site it is on', async ({ page, baseURL }) => {
  const asked = await outside(page)
  await start(page, 'embeds')
  await open(page, 'Embeds')
  const p = post(page, 2), picture = p.locator('a.video')
  await expect(picture).toHaveAttribute('href', 'https://www.youtube.com/watch?v=aaaaaaaaaa2')
  await expect(picture.locator('img')).toHaveAttribute('alt', 'A talk')
  await expect.poll(() => asked.filter(a => a.url.startsWith('https://i.ytimg.com/')).length).toBeGreaterThan(0)
  expect(asked.filter(a => a.referer || a.url.startsWith(player))).toEqual([]) // nothing yet
  const room = (l: Locator) => l.evaluate((e: HTMLElement) => [e.offsetTop, e.offsetWidth, e.offsetHeight, e.closest('article')!.offsetHeight])
  const before = await room(picture)
  await picture.tap()
  await expect(p.frameLocator('iframe').locator('body')).toHaveText('playing, reached nothing')
  expect(await room(p.locator('iframe.video'))).toEqual(before)
  expect(before[1] / before[2]).toBeCloseTo(16 / 9, 1)
  expect(asked.filter(a => a.url.startsWith(player))).toEqual([{ url: player + '/embed/aaaaaaaaaa2?autoplay=1&playsinline=1&rel=0&start=0', referer: baseURL + '/' }])
  expect(page.url()).toContain(baseURL!)
  await goBack(page)
  await expect(page.locator('iframe')).toHaveCount(0)
})

test('a video in a post that is cut short opens it, and starts where it should', async ({ page }) => {
  const asked = await outside(page)
  await start(page, 'embeds')
  await open(page, 'Embeds')
  const p = post(page, 1)
  await expect(p.getByRole('button', { name: 'Show more' })).toBeVisible()
  await p.locator('a.video').evaluate((e: HTMLElement) => e.click())
  await expect(p).toHaveClass(/open/)
  await expect(p.locator('iframe.video')).toBeVisible()
  await expect.poll(() => asked.map(a => a.url)).toContain(player + '/embed/aaaaaaaaaa1?autoplay=1&playsinline=1&rel=0&start=90')
})

test('a video whose picture is missing still plays', async ({ page }) => {
  await outside(page)
  await page.route('https://i.ytimg.com/**', r => r.abort())
  await start(page, 'embeds')
  await open(page, 'Embeds')
  await expect(post(page, 2).locator('a.video')).toHaveText('A talk')
  await post(page, 2).locator('a.video').tap()
  await expect(post(page, 2).locator('iframe.video')).toHaveAttribute('title', 'A talk')
})

test('no other site can be framed', async ({ page }) => {
  await outside(page)
  await start(page, 'embeds')
  const blocked = await page.evaluate(() => new Promise(done => {
    document.addEventListener('securitypolicyviolation', e => done(e.effectiveDirective))
    document.body.append(Object.assign(document.createElement('iframe'), { src: 'https://www.youtube.com/embed/aaaaaaaaaa2' }))
  }))
  expect(blocked).toBe('frame-src')
})

test('a tweet is a quote, as text', async ({ page }) => {
  await outside(page)
  await start(page, 'embeds')
  await open(page, 'Embeds')
  const q = post(page, 2).locator('.html > blockquote')
  await expect(q.locator('> p')).toHaveText(['Ann @ann · Dec 19, 2026', 'First line.', 'Second line <img src=x onerror=window.pwned=6>.'])
  await expect(q.locator('> p a')).toHaveAttribute('href', 'https://x.com/ann/status/1')
  await expect(q.locator('blockquote')).toContainText('What Bob said.')
  expect(await page.evaluate(() => (window as any).pwned)).toBeUndefined()
})

test.describe('in a wide window', () => {
  test.use(desk)
  test('Enter plays a video, and the player has the focus', async ({ page }) => {
    await outside(page)
    await start(page, 'embeds')
    await page.locator('.side').getByText('Embeds', { exact: true }).click()
    await post(page, 2).locator('a.video').focus()
    await page.keyboard.press('Enter')
    await expect(post(page, 2).locator('iframe.video')).toBeFocused()
  })
  test('asking for a new tab still gets the page', async ({ page }) => {
    await outside(page)
    await start(page, 'embeds')
    await page.locator('.side').getByText('Embeds', { exact: true }).click()
    await page.evaluate(() => addEventListener('click', e => { (window as any).left = !e.defaultPrevented; e.preventDefault() }))
    await post(page, 2).locator('a.video').click({ modifiers: ['ControlOrMeta'] })
    expect(await page.evaluate(() => (window as any).left)).toBe(true)
    await expect(page.locator('iframe')).toHaveCount(0)
  })
})
