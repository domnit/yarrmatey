// Footnotes, what pictures say, how long a post takes, and what sources link to.
import { expect, test } from '@playwright/test'
import { desk, goBack, goTo, open, start, swipe, title, click, post } from './help.ts'

test('a footnote opens under its own line, which stays where it is', async ({ page }) => {
  await start(page, 'notes')
  await open(page, 'Notes')
  const p = page.locator('article', { hasText: 'Notes post 2' })
  await p.getByText(/^Show more/).tap()
  const one = p.getByRole('button', { name: 'Note 1' })
  await expect(p).not.toContainText('A note with') // it's nowhere until it's asked for
  await expect(p.locator('.html > :last-child')).toContainText('two')
  const line = async () => { const b = (await one.boundingBox())!; return [b.x, b.y] }
  const pitch = await p.locator('.html').evaluate(e => {
    const y = [...new Set([...e.querySelector('p')!.childNodes].filter(n => n.nodeType === 3).flatMap(n => {
      const r = document.createRange()
      r.selectNodeContents(n)
      return [...r.getClientRects()].map(b => Math.round(b.y))
    }))].sort((a, b) => a - b)
    return y.slice(1).map((v, i) => v - y[i])
  })
  expect(pitch.length).toBeGreaterThan(1)
  expect(Math.max(...pitch) - Math.min(...pitch)).toBeLessThanOrEqual(1) // a number doesn't push lines apart
  await one.scrollIntoViewIfNeeded()
  const was = await line(), tall = (await p.boundingBox())!.height
  await one.tap()
  await expect(one).toHaveAttribute('aria-expanded', 'true')
  await page.waitForTimeout(250)
  expect(await line()).toEqual(was)
  const fold = p.locator('.fold')
  await expect(fold).toContainText('And a second part.')
  const f = (await fold.boundingBox())!, text = (await p.locator('.html').boundingBox())!, b = (await one.boundingBox())!
  expect(f.width).toBeCloseTo(text.width, 0)
  expect(f.y).toBeGreaterThanOrEqual(b.y + b.height - 4)
  expect(f.y).toBeLessThan(b.y + 40)
  await expect(fold.getByRole('link')).toHaveAttribute('rel', 'noopener noreferrer')

  await p.getByRole('button', { name: 'Note 2' }).tap() // each on its own
  await expect(fold).toHaveCount(2)
  await one.tap()
  await expect(fold).toHaveCount(1)
  await p.getByRole('button', { name: 'Note 2' }).tap()
  await expect(fold).toHaveCount(0)
  expect((await p.boundingBox())!.height).toBeCloseTo(tall, 0)

  // The third is behind the paywall, so it's only a number.
  await expect(p.locator('sup', { hasText: '3' })).toBeVisible()
  await expect(p.getByRole('button', { name: 'Note 3' })).toHaveCount(0)
  expect(await page.locator('.home, .layer').count()).toBe(2)
})

test('a footnote opens in a short post without opening the post', async ({ page }) => {
  await start(page, 'notes')
  await open(page, 'Notes')
  const p = page.locator('article', { hasText: 'Notes post 3' })
  await p.getByRole('button', { name: 'Note 1' }).tap()
  await expect(p.locator('.fold')).toBeVisible()
  await expect(p.locator('.more')).toHaveCount(0)
})

test('a long post says how long it takes on the line that says when it was posted, saved or not', async ({ page }) => {
  await start(page, 'notes')
  await open(page, 'Notes')
  const p = page.locator('article', { hasText: 'Notes post 2' }), more = p.locator('.more')
  await expect(p.locator('.meta')).toHaveText(/^[A-Z][a-z]+ \d+\s*1 min read\s*Someone With/)
  const lines = await p.locator('.byline').evaluate(e => new Set([...e.children].map(c => { const b = c.getBoundingClientRect(); return Math.round(b.y + b.height / 2) })).size)
  expect(lines).toBe(1) // however long the name
  await expect(more).toHaveText('Show more')
  await expect(page.locator('article', { hasText: 'Notes post 3' })).not.toContainText('min')
  await more.tap()
  await expect(more).toHaveText('Show less')
  await expect(p.locator('.meta')).toContainText('1 min read')
  await more.tap()
  await swipe(page, p, 'left')
  await goBack(page)
  await goTo(page, 'Read later')
  await expect(page.locator('.layer[data-row=later] article .meta')).toContainText('1 min read')
})

test('Add a source knows what your sources link to', async ({ page, context }) => {
  await start(page, 'notes')
  const add = () => page.getByLabel('Add a source').tap()
  await add()
  const list = page.locator('.linked li')
  await expect(list).toHaveText([/both\.example.*Notes, Others.*4/, /blog\.example.*Notes.*3/])
  expect(await (await page.request.get('/test/previews')).text()).toBe('0')
  await list.last().getByRole('button').tap()
  await expect(page.getByLabel('Feed or site address')).toHaveValue('blog.example')
  await expect(page.locator('.preview')).toContainText('A first post')
  await expect(list).toHaveCount(0)
  await goBack(page)
  await context.setOffline(true)
  await add()
  await expect(list).toHaveCount(2)
})

test.describe('in a wide window', () => {
  test.use(desk)
  test('Tab finds a footnote, and Enter opens it', async ({ page }) => {
    await start(page, 'notes')
    await click(page, 'Notes')
    await expect(title(page)).toHaveText('Notes')
    const p = post(page, 'Notes post 3'), one = p.getByRole('button', { name: 'Note 1' })
    await p.hover()
    await one.focus()
    await page.keyboard.press('Enter')
    await expect(p.locator('.fold')).toBeVisible()
    await expect(one).toBeFocused()
    await page.keyboard.press('Tab')
    await expect(p.locator('.fold a')).toBeFocused()
    await page.keyboard.press('Shift+Tab')
    await page.keyboard.press('Enter')
    await expect(p.locator('.fold')).toHaveCount(0)
  })

  test('Tab finds a picture, Enter shows what it says under it, and Escape goes back to it', async ({ page }) => {
    await page.route('https://example.com/**', r => r.fulfill({ contentType: 'image/svg+xml', body: '<svg xmlns="http://www.w3.org/2000/svg" width="300" height="200"/>' }))
    await start(page, 'talks')
    await click(page, 'Essays')
    const p = post(page, 'Essays post 2'), picture = p.getByRole('button', { name: 'A map' })
    await p.getByRole('button', { name: 'Show more' }).click()
    await picture.scrollIntoViewIfNeeded()
    await p.getByRole('link').first().focus()
    for (let n = 0; n < 9 && !await picture.evaluate(e => e === document.activeElement); n++) await page.keyboard.press('Tab')
    await expect(picture).toBeFocused()
    const b = (await picture.boundingBox())!
    await page.keyboard.press('Enter')
    await expect(page.locator('.sheet')).toHaveText('A map')
    const s = (await page.locator('.sheet').boundingBox())!
    expect(s.x).toBeCloseTo(b.x, 0)
    expect(s.y).toBeCloseTo(b.y + b.height + 4, 0)
    await page.keyboard.press('Escape')
    await expect(page.locator('.sheet')).toHaveCount(0)
    await expect(picture).toBeFocused()
  })
})
