import { expect, test, type Page } from '@playwright/test'
import { drag, finger, goBack, menu, open, row, start } from './help.ts'

/** Everything that can be pressed and doesn't take a finger anywhere in the
 *  44 px around its middle. Links in a post are as big as their words. */
const small = (page: Page, where: string) => page.evaluate(async where => {
  await Promise.all(document.getAnimations().filter(a => a.effect!.getTiming().iterations !== Infinity).map(a => a.finished.catch(() => {})))
  const out: string[] = []
  for (const e of document.querySelectorAll<HTMLElement>('button, select, input, a:not(.html a)')) {
    const target = e.closest('label') ?? e, b = target.getBoundingClientRect()
    if (!b.width || e.closest('[inert]') || getComputedStyle(e).visibility === 'hidden') continue
    const x = b.x + b.width / 2, y = b.y + b.height / 2
    const hit = (x: number, y: number) => { const on = document.elementFromPoint(x, y); return !!on && target.contains(on) }
    const list = e.closest('.scroll')?.getBoundingClientRect() ?? { top: 0, bottom: innerHeight }
    if (y - 22 < list.top || y + 22 > list.bottom || !hit(x, y)) continue // scrolled off, or under something
    if (![[-21, 0], [21, 0], [0, -21], [0, 21]].every(([dx, dy]) => hit(x + dx, y + dy)))
      out.push(`${where}: ${(e.getAttribute('aria-label') ?? e.textContent)!.slice(0, 30)} ${Math.round(b.width)} × ${Math.round(b.height)}`)
  }
  return out
}, where)

for (const [name, use] of [
  ['a phone', {}],
  ['a tablet', { viewport: { width: 1180, height: 820 }, isMobile: true, hasTouch: true }],
] as const) test.describe('on ' + name, () => {
  test.use(use)

  test('everything there is to press is big enough for a finger', async ({ page }) => {
    await page.route('https://example.com/*.wav', () => {}) // it never arrives
    await page.addInitScript(() => { navigator.share = async () => {} })
    const tablet = name === 'a tablet', found: string[] = []
    const look = async (where: string) => { found.push(...await small(page, where)) }
    const closed = () => goBack(page)
    const goTo = (to: string) => page.locator('.places button', { hasText: to }).tap()

    await start(page)
    await look('the list')
    await row(page, 'Daily').getByLabel('Options for Daily').tap()
    await menu(page).getByText('Mark read').tap()
    await expect(row(page, 'Daily').locator('.count')).toHaveCount(0)
    await page.getByLabel('Refresh all').tap()
    await page.locator('.rest').first().tap()
    await look('the list, unfolded')
    await row(page, 'Friend').getByLabel('Options for Friend').tap()
    await look('a menu')
    await menu(page).getByText('Rename').tap()
    await expect(menu(page).locator('input')).toBeFocused()
    await look('a question')
    await closed()

    const r = (await row(page, 'Friend').boundingBox())!, h = await finger(page, r.x + 120, r.y + 22)
    await expect(page.locator('.bar.chosen')).toBeVisible()
    await h.lift()
    await look('the list, with one selected')
    await page.goBack()
    await expect(page.locator('.bar.chosen')).toHaveCount(0)

    await open(page, 'Tables')
    const post = page.locator('.feed article', { hasText: 'Tables post 2' })
    await look('a source')
    const p = (await post.locator('.post').boundingBox())!
    await drag(page, [p.x + 330, p.y + 40], [p.x + 60, p.y + 44])
    await expect(page.locator('.toast')).toContainText('Saved to Read later')
    await page.waitForTimeout(400) // Chrome ignores taps right after a flick
    await post.locator('.excerpt').tap()
    await expect(post).toHaveClass(/open/)
    await look('an open post')
    await closed()

    await goTo('Catch up')
    await look('Catch up')
    while (await page.locator('.card.front').count()) await page.getByRole('button', { name: 'Skip' }).tap()
    await expect(page.locator('.end li').first()).toBeVisible()
    await look('the end of Catch up')

    if (!tablet) await closed()
    await goTo('Read later')
    await expect(page.locator('.layer article').first()).toBeVisible()
    await look('Read later')
    await page.locator('.layer article .excerpt').first().tap()
    await expect(page.locator('.layer')).toHaveCount(2)
    await look('a saved post')
    const b = (await page.locator('.layer').last().locator('article h3').boundingBox())!
    const f = await finger(page, b.x + 120, b.y + 10)
    await expect(page.locator('.ring')).toBeVisible()
    await f.lift()
    await look('the choices around a finger')
    await closed()
    await closed()

    await closed()
    await page.getByLabel('Settings', { exact: true }).tap()
    await look('Settings')
    await page.getByRole('button', { name: 'Stats' }).tap()
    await expect(page.locator('.stats li').first()).toBeVisible()
    await look('Stats')
    await closed()
    await closed()
    await page.getByLabel('Add a source').tap()
    await look('adding a source')
    await closed()
    await row(page, 'Friend').getByLabel('Options for Friend').tap()
    await menu(page).getByText('Settings').tap()
    await expect(page.locator('.layer .form')).toBeVisible()
    await look("a source's settings")
    await closed()

    await start(page, 'trials')
    await look('the list, with trials that are over')
    await row(page, 'Just Begun').getByLabel('Options for Just Begun').tap()
    await menu(page).getByText('Settings').tap()
    await expect(page.locator('.layer input[type=date]')).toBeVisible()
    await look("a trial's settings")
    await closed()
    await open(page, 'Some Blog')
    await expect(page.locator('.feed .ask')).toBeVisible()
    await look('a trial that is over')
    await closed()
    await goTo('Catch up')
    while (!await page.locator('.card.front .ask').count()) await page.getByRole('button', { name: 'Skip' }).tap()
    await page.locator('.card.front .ask').first().getByRole('button', { name: 'Keep' }).tap()
    await expect(page.locator('.card.front .answered')).toHaveCount(1)
    await look('the trials that are over')
    if (!tablet) await closed()
    await page.getByLabel('Add a source').tap()
    await page.getByLabel('Feed or site address').fill('new.example')
    await page.getByRole('button', { name: 'Find feed' }).tap()
    await expect(page.getByLabel('Try it for')).toBeVisible()
    await look('subscribing')
    await closed()

    await start(page, 'notes')
    await open(page, 'Notes')
    await page.locator('article', { hasText: 'Notes post 3' }).getByRole('button', { name: 'Note 1' }).tap()
    await page.waitForTimeout(250)
    await look('footnotes')
    await closed()
    await page.getByLabel('Add a source').tap()
    await expect(page.locator('.linked button').first()).toBeVisible()
    await look('Add a source')
    await closed()

    await start(page, 'talks')
    await open(page, 'Talks')
    await page.getByRole('button', { name: 'Play', exact: true }).first().tap()
    await expect(page.locator('.playing')).toBeVisible()
    await look('something playing')

    await start(page, 'spoken')
    await open(page, 'Essays')
    await page.getByRole('button', { name: 'Show more' }).first().tap()
    await look('a post to listen to')
    await page.locator('.feed article .html').first().evaluate((e: Element) => { e.insertAdjacentHTML('afterbegin', '<p><a href="https://example.com/cats">cats</a></p>') })
    await page.locator('.html a', { hasText: 'cats' }).tap()
    await page.locator('.layer').last().getByRole('button', { name: /Options for|Save to/ }).first().tap()
    if (!tablet) await menu(page).getByText('Save to Read later').tap()
    await closed()
    if (!tablet) await closed()
    await goTo('Read later')
    await page.locator('.layer article .excerpt').first().tap()
    await expect(page.getByRole('button', { name: 'via Essays' })).toBeVisible()
    await look('a post that was found through another')
    await page.getByRole('button', { name: 'via Essays' }).tap()
    await look('what it was found through')
    await closed()
    await closed()
    if (!tablet) await closed()
    await open(page, 'Essays')
    await page.getByRole('button', { name: 'Show more' }).first().tap()
    await page.getByRole('button', { name: 'Listen' }).tap()
    await look('a post being read aloud')
    await page.locator('.playing .speed').tap()
    await look('speed')
    await closed()
    for (const n of [2, 3]) {
      const other = page.locator('article', { hasText: `Essays post ${n}` })
      await other.getByRole('button', { name: 'Show more' }).tap()
      await other.getByRole('button', { name: 'Listen' }).tap()
      if (n === 2) await look('what play asks')
      await menu(page).getByText('Add to queue').tap()
      await expect(page.locator('.sheet')).toHaveCount(0)
    }
    await page.locator('.playing .queued').tap()
    await expect(page.locator('.queue')).toBeVisible()
    await look('the queue')
    expect(found).toEqual([])
  })
})
