// Everything has a key.
import { expect, test, type Page } from '@playwright/test'
import { click, cur, desk, focus, front, post, row, start, title, unfold, unshuffled } from './help.ts'

test.use(desk)

/** Playwright types a capital without Shift, as Caps Lock does. A person holds it. */
const press = async (page: Page, ...keys: string[]) => { for (const k of keys) await page.keyboard.press(/^[A-Z]$/.test(k) ? 'Shift+' + k : k) }
const count = (page: Page, name: string) => row(page, name).locator('.count')
const toast = (page: Page) => page.locator('.toast > div:not(.leaving) span')
const read = async (page: Page, name: string, first: string) => { await click(page, name); await expect(cur(page)).toHaveText([first]) }

test.describe('keys for reading', () => {
  // Daily has more than a display's worth. A source that ends on the display is
  // read after a moment there.
  test('j goes on and reads what it leaves, k goes back and reads nothing', async ({ page }) => {
    await start(page)
    await read(page, 'Daily', 'Daily post 21')
    await expect.poll(() => focus(page)).toBe('post Daily post 21')
    await press(page, 'j')
    await expect(cur(page)).toHaveText(['Daily post 22'])
    expect(await focus(page)).toBe('post Daily post 22')
    await expect(count(page, 'Daily')).toHaveText('59')
    await press(page, 'k')
    await expect(cur(page)).toHaveText(['Daily post 21'])
    await press(page, 'k')
    await expect(cur(page)).toHaveText(['Daily post 20'])
    await expect(count(page, 'Daily')).toHaveText('59')
    await press(page, 'j', 'u') // unread from there on
    await expect(count(page, 'Daily')).toHaveText('60')
    await press(page, 'u') // which it is already
    await page.waitForTimeout(400)
    await expect(count(page, 'Daily')).toHaveText('60')
    await press(page, 'j', 'j', 'j') // and read again like any other
    await expect(cur(page)).toHaveText(['Daily post 24'])
    await expect(count(page, 'Daily')).toHaveText('57')
    await press(page, 'k', 'k', 'u')
    await expect(count(page, 'Daily')).toHaveText('59')
    await press(page, 'Control+z')
    await expect(count(page, 'Daily')).toHaveText('57')
  })

  test('a post is read at once and put back at once, however long that takes to store', async ({ page }) => {
    await page.addInitScript(() => {
      const post = Worker.prototype.postMessage
      Worker.prototype.postMessage = function (this: Worker, m: any) { setTimeout(() => post.call(this, m), (window as any).wait ?? 0) }
    })
    await start(page)
    await read(page, 'Daily', 'Daily post 21')
    const first = post(page, 'Daily post 21')
    await expect.poll(() => focus(page)).toBe('post Daily post 21')
    await page.evaluate(() => { (window as any).wait = 1500 })
    await press(page, 'j')
    await expect(count(page, 'Daily')).toHaveText('59')
    await expect(first).not.toHaveClass(/unread/, { timeout: 500 })
    await press(page, 'k', 'u')
    await expect(count(page, 'Daily')).toHaveText('60', { timeout: 500 })
    await expect(first).toHaveClass(/unread/)
    await page.waitForTimeout(2200) // by now both are stored
    await expect(count(page, 'Daily')).toHaveText('60')
    await expect(first).toHaveClass(/unread/)
  })

  test('the post moved to comes to the top, and nothing queues', async ({ page }) => {
    await start(page)
    await read(page, 'Daily', 'Daily post 21')
    await press(page, 'j', 'j', 'j', 'j', 'j')
    await expect(cur(page)).toHaveText(['Daily post 26'])
    await page.waitForTimeout(260)
    const at = await post(page, 'Daily post 26').evaluate(e => e.getBoundingClientRect().top - e.closest('.scroll')!.getBoundingClientRect().top)
    expect(Math.abs(at - 11)).toBeLessThan(2)
    await expect(count(page, 'Daily')).toHaveText('55')
  })

  test('Enter opens a post where it is, and folds it', async ({ page }) => {
    await start(page)
    await click(page, 'Tables')
    const p = page.locator('.feed article.cur')
    await expect(p).toHaveClass(/longer/)
    await press(page, 'Enter')
    await expect(p).toHaveClass(/open/)
    expect(await focus(page)).toContain('post Tables')
    await press(page, 'Enter')
    await expect(p).toHaveClass(/longer/)
  })

  test('s saves and removes, which Ctrl Z takes back, c copies, and o opens the original', async ({ page, context }) => {
    await context.grantPermissions(['clipboard-read', 'clipboard-write'])
    await start(page)
    await read(page, 'Daily', 'Daily post 21')
    const saved = page.locator('.pane:not([inert]) article.cur').getByLabel('Remove from Read later')
    await press(page, 's')
    await expect(toast(page)).toHaveText('Saved to Read later')
    await expect(saved).toHaveCount(1)
    await expect(page.locator('.toast button')).toHaveCount(0) // nothing is lost by it
    await expect(count(page, 'Daily')).toHaveText('59') // it's read
    await press(page, 's')
    await expect(saved).toHaveCount(0)
    await press(page, 'Control+z')
    await expect(saved).toHaveCount(1)
    await press(page, 'c')
    await expect(toast(page)).toHaveText('Link copied')
    expect(await page.evaluate(() => navigator.clipboard.readText())).toBe('https://example.com/21')
    const tab = context.waitForEvent('page')
    await press(page, 'o')
    await tab
    await expect(count(page, 'Daily')).toHaveText('59') // that's no sign of having got this far
  })

  test('j at the last post goes on to the next source, and J and K go from source to source', async ({ page }) => {
    await start(page)
    await read(page, 'Friend', 'Friend post 4')
    await press(page, 'j', 'j')
    await expect(cur(page)).toHaveText(['Friend post 6'])
    await press(page, 'j')
    await expect(title(page)).toHaveText('Hostile')
    await expect(count(page, 'Friend')).toHaveCount(0)
    await expect.poll(() => focus(page)).toContain('post Hostile')
    await press(page, 'K')
    await expect(title(page)).toHaveText('Daily') // Friend has nothing new
    await press(page, 'K')
    await expect(title(page)).toHaveText('Tables')
    await press(page, 'J')
    await expect(title(page)).toHaveText('Daily')
    await expect(page.locator('.layer')).toHaveCount(1)
  })

  test('what has arrived comes before the next source', async ({ page }) => {
    await start(page)
    const id = await row(page, 'Friend').getAttribute('data-feed')
    await read(page, 'Friend', 'Friend post 4')
    await page.request.get(`/test/post?feed=${id}&title=Just in`)
    await press(page, 'r')
    await expect(page.locator('.fresh')).toHaveText('1 new')
    await expect(cur(page)).toHaveText(['Friend post 4']) // moves nothing
    await press(page, 'j', 'j')
    await expect(cur(page)).toHaveText(['Friend post 6'])
    await press(page, 'j')
    await expect(cur(page)).toHaveText(['Just in'])
    expect(await focus(page)).toBe('post Just in')
    await press(page, 'j')
    await expect(title(page)).toHaveText('Hostile')
  })

  test('Read later has the same keys', async ({ page }) => {
    await start(page)
    await read(page, 'Friend', 'Friend post 4')
    await press(page, 's', 'j', 's', '2')
    await expect(title(page)).toHaveText('Read later')
    await expect(cur(page)).toHaveText(['Friend post 5'])
    await expect.poll(() => focus(page)).toBe('post Friend post 5')
    await press(page, 'Enter')
    await expect(title(page)).toHaveText('Friend')
    await press(page, 'Escape')
    await expect(title(page)).toHaveText('Read later')
    await expect.poll(() => focus(page)).toBe('post Friend post 5')
    await press(page, 's')
    await expect(page.locator('.pane:not([inert]) article')).toHaveCount(1)
    await expect(cur(page)).toHaveText(['Friend post 4'])
    await expect.poll(() => focus(page)).toBe('post Friend post 4')
    await press(page, 'Enter')
    await expect(title(page)).toHaveText('Friend')
    await press(page, 's') // done with it
    await expect(title(page)).toHaveText('Read later')
    await expect(page.locator('.pane:not([inert]) .empty')).toBeVisible()
    await press(page, 'Control+z')
    await expect(cur(page)).toHaveText(['Friend post 4'])
  })
  test('g goes to the source of a saved post, from the list and from the post', async ({ page }) => {
    await start(page)
    await read(page, 'Friend', 'Friend post 4')
    await press(page, 's', '2')
    await expect(title(page)).toHaveText('Read later')
    await expect(cur(page)).toHaveText(['Friend post 4'])
    const feed = page.locator('.pane:not([inert]) .scroll.feed')
    await press(page, 'g')
    await expect(feed).toBeVisible()
    await expect(cur(page)).toHaveText(['Friend post 4'])
    await press(page, 'Escape')
    await expect(title(page)).toHaveText('Read later')
    await press(page, 'Enter')
    await expect(title(page)).toHaveText('Friend')
    await expect(feed).toHaveCount(0)
    await expect(title(page).locator('button')).toHaveAttribute('title', 'Go to its source (g)')
    await press(page, 'g')
    await expect(feed).toBeVisible()
    await press(page, 'Escape')
    await expect(feed).toHaveCount(0)
    await expect(title(page)).toHaveText('Friend')
  })

  test('Read later opens on what was saved last, opened again too', async ({ page }) => {
    await start(page)
    await read(page, 'Friend', 'Friend post 4')
    await press(page, 's', '2')
    await expect(title(page)).toHaveText('Read later')
    await expect(cur(page)).toHaveText(['Friend post 4'])
    await read(page, 'Friend', 'Friend post 5')
    await press(page, 's', '2')
    await expect(title(page)).toHaveText('Read later')
    await expect(page.locator('.pane:not([inert]) article')).toHaveCount(2)
    await expect(cur(page)).toHaveText(['Friend post 5'])
    await expect.poll(() => focus(page)).toBe('post Friend post 5')
  })

  test('Read later opens on what was saved last, even if an older list of them comes late', async ({ page }) => {
    await page.addInitScript(() => {
      const w = window as any, lists = new Set<number>(), post = Worker.prototype.postMessage
      w.late = []
      Worker.prototype.postMessage = function (this: Worker, m: any) { if (m.method === 'savedList') lists.add(m.n); post.call(this, m) }
      Object.defineProperty(Worker.prototype, 'onmessage', { set(f) {
        this.addEventListener('message', (e: MessageEvent) => { if (w.holding && lists.has(e.data.n)) w.late.push(() => f(e)); else f(e) })
      } })
    })
    await start(page)
    await read(page, 'Friend', 'Friend post 4')
    await press(page, 's', 'j')
    await expect(cur(page)).toHaveText(['Friend post 5'])
    await press(page, 's', '2')
    await expect(cur(page)).toHaveText(['Friend post 5'])
    await press(page, 's') // gone, until Undo
    await expect(page.locator('.pane:not([inert]) article')).toHaveCount(1)
    await press(page, 'Escape', '1')
    await expect(title(page)).toHaveText('Catch up')
    await page.evaluate(() => { (window as any).holding = true })
    await press(page, '2')
    await expect.poll(() => page.evaluate(() => (window as any).late.length)).toBeGreaterThan(0)
    await page.evaluate(() => {
      const w = window as any, key = (key: string) => document.activeElement!.dispatchEvent(new KeyboardEvent('keydown', { key, ctrlKey: true, bubbles: true, cancelable: true }))
      w.holding = false
      key('z')
      for (const f of w.late) f()
    })
    await expect(title(page)).toHaveText('Read later')
    await expect(page.locator('.pane:not([inert]) article')).toHaveCount(2)
    await expect(cur(page)).toHaveText(['Friend post 5'])
  })
})

test.describe('keys for Catch up', () => {
  const counter = (page: Page) => page.locator('.pane:not([inert]) .deckbar span')

  test('right marks a card read, left skips it, and Ctrl Z brings each back', async ({ page }) => {
    await start(page)
    const first = await front(page), had = await count(page, first).textContent()
    await press(page, 'ArrowRight')
    await expect(counter(page)).toHaveText('2 of 4')
    await expect(count(page, first)).toHaveCount(0)
    await expect.poll(() => focus(page)).toBe('card ' + await front(page))
    await press(page, 'ArrowLeft')
    await expect(counter(page)).toHaveText('3 of 4')
    await press(page, 'Control+z', 'Control+z')
    await expect(counter(page)).toHaveText('1 of 4')
    await expect(count(page, first)).toHaveText(had!)
    expect(await front(page)).toBe(first)
  })

  test('down goes to the headlines, Enter opens one, and Esc goes on to the next card', async ({ page }) => {
    await start(page)
    const first = await front(page)
    await expect(page.locator('.card.front .headlines button').nth(1)).toBeVisible()
    await press(page, 'ArrowDown', 'ArrowDown')
    const line = await page.locator('.card.front .headline').nth(1).textContent()
    expect(await focus(page)).toContain(line)
    await press(page, 'ArrowUp', 'ArrowUp')
    expect(await focus(page)).toBe('card ' + first)
    await press(page, 'ArrowDown', 'Enter')
    await expect(title(page)).toHaveText(first)
    await expect(page.locator('.feed article.cur')).toHaveClass(/open/)
    await expect.poll(() => focus(page)).toContain('post ')
    await press(page, 'Escape')
    await expect(title(page)).toHaveText('Catch up')
    await expect(counter(page)).toHaveText('2 of 4')
    const second = await front(page)
    expect(second).not.toBe(first)
    await expect.poll(() => focus(page)).toBe('card ' + second)
    await press(page, 'Enter')
    await expect(title(page)).toHaveText(second)
  })

  test('a flurry of keys ends where it should', async ({ page }) => {
    await start(page)
    for (let i = 0; i < 9; i++) await press(page, 'ArrowRight')
    await expect(page.locator('.pane:not([inert]) .empty')).toContainText('caught up')
    await page.waitForTimeout(300)
    await expect(page.locator('.card')).toHaveCount(0)
    expect(await focus(page)).toBe('screen')
    await press(page, 'Control+z')
    await expect(counter(page)).toHaveText('4 of 4')
  })
})

test.describe('keys stay out of the way', () => {
  test('typing is only typing', async ({ page }) => {
    await start(page)
    await page.getByLabel('Add a source').click()
    await expect(page.locator('#address')).toBeFocused()
    await page.keyboard.type('jks12?uJ')
    await expect(page.locator('#address')).toHaveValue('jks12?uJ')
    await expect(title(page)).toHaveText('Add a source')
    await press(page, 'Escape')
    await expect(title(page)).toHaveText('Catch up')
  })

  test('the browser keeps its own keys', async ({ page }) => {
    await start(page)
    await read(page, 'Daily', 'Daily post 21')
    const took = (init: { key: string; ctrlKey?: boolean; altKey?: boolean; metaKey?: boolean }) => page.evaluate(i => !document.activeElement!.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, cancelable: true, ...i })), init)
    for (const k of [{ key: 's', ctrlKey: true }, { key: 'j', altKey: true }, { key: '1', metaKey: true }, { key: 'r', ctrlKey: true }, { key: 'f', ctrlKey: true }, { key: ' ' }, { key: 'PageDown' }, { key: 'ArrowDown' }, { key: 'Tab' }]) expect([k, await took(k)]).toEqual([k, false])
    const top = () => page.locator('.scroll.feed').evaluate(e => e.scrollTop), was = await top()
    await press(page, 'Space')
    await expect.poll(top).toBeGreaterThan(was + 300)
  })

  test('Caps Lock changes nothing', async ({ page }) => {
    await start(page)
    await read(page, 'Friend', 'Friend post 4')
    await page.keyboard.press('J') // without Shift
    await expect(cur(page)).toHaveText(['Friend post 5'])
    await expect(title(page)).toHaveText('Friend')
  })

  test('going through many sources keeps none of them', async ({ page }) => {
    await start(page)
    const cdp = await page.context().newCDPSession(page)
    const now = async () => { await cdp.send('HeapProfiler.collectGarbage'); return (await cdp.send('Memory.getDOMCounters')).nodes }
    const nodes = async () => { // two screens on, since the one just left is still held
      await press(page, '1')
      await expect(title(page)).toHaveText('Catch up')
      await press(page, '2')
      await expect(title(page)).toHaveText('Read later')
      let n = 0
      await expect.poll(async () => n === (n = await now()), { intervals: [200] }).toBe(true)
      return n
    }
    const round = async (n: number) => {
      for (let i = 0; i < n; i++) {
        const was = (await title(page).textContent())!
        await press(page, 'J')
        await expect(title(page)).not.toHaveText(was)
        await expect(page.locator('.layer:not(.leaving) .feed article').first()).toBeVisible()
      }
    }
    await round(8)
    const was = await nodes()
    await round(24)
    expect(await nodes()).toBeLessThan(was * 1.3)
  })

  test('they work in a small window too', async ({ page }) => {
    await page.setViewportSize({ width: 420, height: 800 })
    await start(page)
    await press(page, '1')
    await expect(page.locator('.layer .card.front')).toBeVisible()
    const first = await front(page)
    await press(page, 'Enter')
    await expect(title(page)).toHaveText(first)
    await press(page, 'j')
    await expect(cur(page)).toHaveCount(1)
    await press(page, 'J')
    await expect(page.locator('.layer:not(.leaving)')).toHaveCount(1)
    await press(page, '2') // instead of the source, not over it
    await expect(title(page)).toHaveText('Read later')
    await expect(page.locator('.layer')).toHaveCount(1)
    await press(page, 'Escape')
    await expect(page.locator('.layer')).toHaveCount(0)
    await expect.poll(() => focus(page)).toBe('row Read later')
  })
})

test.describe('keys in the source list', () => {
  const at = (page: Page) => expect.poll(() => focus(page))
  /** What Tab stops at from the start of the list, until it leaves it. */
  const stops = (page: Page) => page.evaluate(() => [...document.querySelectorAll<HTMLElement>('.side .scroll :is(a, button, [tabindex]), .side .places button')].filter(e => e.tabIndex >= 0 && e.getClientRects().length).map(e => e.dataset.row))

  test('Esc goes to the row of what is open, and arrows go through every row', async ({ page }) => {
    await start(page)
    await unfold(page)
    await read(page, 'Friend', 'Friend post 4')
    await press(page, 'Escape')
    await at(page).toBe('row Friend')
    await expect(title(page)).toHaveText('Friend') // it stays open
    await press(page, 'ArrowDown')
    await at(page).toBe('row Other')
    await press(page, 'ArrowDown', 'ArrowDown')
    await at(page).toBe('row Tables')
    await press(page, 'ArrowUp')
    await at(page).toBe('row Hostile')
    await press(page, 'Home')
    await at(page).toBe('row Catch up')
    await press(page, 'ArrowUp')
    await at(page).toBe('row Catch up')
    await press(page, 'End')
    await at(page).toBe('row Pictures')
    await press(page, 'Enter')
    await expect(title(page)).toHaveText('Pictures')
    await at(page).toContain('post ')
  })

  test('a sorts by name, and back, and the focus stays on its row', async ({ page }) => {
    await start(page)
    const names = () => page.locator('#sources .unfolded .name').allTextContents()
    await read(page, 'Friend', 'Friend post 4')
    await press(page, 'Escape', 'ArrowDown', 'ArrowDown', 'ArrowRight', 'ArrowDown', 'ArrowRight', 'a')
    await at(page).toBe('row More') // where what was just read went
    await press(page, 'ArrowRight', 'End')
    await expect.poll(names).toEqual(['Hostile', 'Pictures', 'Tables'])
    await at(page).toBe('row Tables')
    await press(page, 'a')
    await expect.poll(names).toEqual(['Hostile', 'Tables', 'Pictures'])
    await at(page).toBe('row Tables')
  })

  test('right is done and left is keep, or unfold and fold', async ({ page }) => {
    await start(page)
    await read(page, 'Friend', 'Friend post 4')
    await press(page, 'Escape', 'ArrowDown', 'ArrowDown', 'ArrowRight')
    await expect(toast(page)).toHaveText('Marked Hostile read')
    await expect(count(page, 'Hostile')).toHaveCount(0)
    await at(page).toBe('row Hostile')
    await press(page, 'ArrowLeft')
    await expect(count(page, 'Hostile')).toHaveText('2')
    await press(page, 'ArrowRight', 'Control+z')
    await expect(count(page, 'Hostile')).toHaveText('2')
    await press(page, 'ArrowUp', 'ArrowLeft')
    await expect(row(page, 'Hostile')).toHaveCount(0)
    await at(page).toBe('row Other')
    await press(page, 'ArrowRight')
    await expect(row(page, 'Hostile')).toBeVisible()
    await press(page, 'Enter')
    await expect(title(page)).toHaveText('Other')
    await expect(page.locator('.pane:not([inert]) .card.front h2')).toBeVisible()
  })

  test('the list is one stop for Tab, at what is open', async ({ page }) => {
    await start(page)
    expect(await stops(page)).toEqual(['catch'])
    await read(page, 'Friend', 'Friend post 4')
    const id = await row(page, 'Friend').getAttribute('data-feed')
    expect(await stops(page)).toEqual(['s' + id])
    await press(page, 'Escape', 'ArrowDown', 'Tab') // the heading
    await at(page).toBe('Friend')
    await press(page, 'Tab', 'Tab')
    await at(page).toBe('post Friend post 4')
    await press(page, 'Shift+Tab', 'Shift+Tab', 'Shift+Tab')
    await at(page).toBe('row Friend')
  })

  test('among posts, only the current one and its buttons are stops', async ({ page }) => {
    await start(page)
    await read(page, 'Friend', 'Friend post 4')
    const inFeed = () => page.locator('.feed article').evaluateAll(all => all.flatMap(a => [a as HTMLElement, ...a.querySelectorAll<HTMLElement>('a, button')].filter(e => e.tabIndex >= 0).map(e => (e === a ? 'post' : e.getAttribute('aria-label') ?? e.textContent))))
    expect(await inFeed()).toEqual(['post', 'Friend post 4', 'Save to Read later', 'Copy link'])
    await press(page, 'j', 'Tab', 'Tab', 'Tab')
    await at(page).toBe('Copy link')
    await post(page, 'Friend post 6').hover()
    await at(page).toBe('post Friend post 6') // it goes with the pointer
  })

  test('m opens the options, which arrows and letters go through', async ({ page }) => {
    await start(page)
    await read(page, 'Daily', 'Daily post 21')
    const m = page.locator('.layer:not(.leaving) .sheet')
    await press(page, 'm')
    await expect(m).toHaveAttribute('aria-label', 'Daily')
    await at(page).toBe('Mark read')
    await press(page, 'ArrowDown')
    await at(page).toBe('Refresh')
    await press(page, 'ArrowUp', 'ArrowUp')
    await at(page).toBe('Unsubscribe')
    await press(page, 'ArrowDown')
    await at(page).toBe('Mark read')
    await press(page, 'm')
    await at(page).toBe('Move to section')
    await press(page, 'm')
    await at(page).toBe('Mute')
    await press(page, 'j')
    await at(page).toBe('Mute')
    await press(page, 'Escape')
    await expect(m).toHaveCount(0)
    await at(page).toBe('post Daily post 21')
    // On a row it's about that row, and gives the focus back there.
    await press(page, 'Escape', 'End', 'ArrowUp', 'ArrowUp', 'm')
    await expect(m).toHaveAttribute('aria-label', 'Hostile')
    const b = (await m.boundingBox())!, r = (await row(page, 'Hostile').boundingBox())!
    expect(b.y).toBeGreaterThan(r.y)
    expect(b.y).toBeLessThan(r.y + 48)
    await press(page, 'Escape')
    await at(page).toBe('row Hostile')
    // On a section, the section's.
    await press(page, 'Home', 'ArrowDown', 'ArrowDown', 'm')
    await expect(m).toHaveAttribute('aria-label', 'News')
    await press(page, 'Escape')
    await expect(m).toHaveCount(0)
    await press(page, '1')
    await at(page).toMatch(/^card /)
    await press(page, 'm')
    await expect(m).toHaveAttribute('aria-label', await front(page))
  })

  test('moving to a section and renaming give the focus back', async ({ page }) => {
    await start(page)
    await read(page, 'Friend', 'Friend post 4')
    await press(page, 'Escape', 'm', 'm', 'Enter')
    await at(page).toBe('People') // where it is now
    await press(page, 'ArrowUp', 'Enter')
    await expect(page.locator('section', { hasText: 'News' }).locator('.name', { hasText: 'Friend' })).toBeVisible()
    await at(page).toBe('row Friend')
    await press(page, 'm', 'r', 'r', 'Enter')
    await expect(page.locator('.sheet input')).toBeFocused()
    await page.keyboard.type('Pal')
    await press(page, 'Enter')
    await at(page).toBe('row Pal')
  })

  test('when something goes, the focus is on what took its place', async ({ page }) => {
    await start(page)
    await read(page, 'Friend', 'Friend post 4')
    await press(page, 'Escape', 'ArrowDown', 'ArrowDown')
    await at(page).toBe('row Hostile')
    await press(page, 'm', 'u', 'Enter')
    await expect(row(page, 'Hostile')).toHaveCount(0)
    await at(page).toBe('row Tables')
    await press(page, 'Control+z')
    await expect(row(page, 'Hostile')).toBeVisible()
    await at(page).toBe('row Tables')
    // The one that's open, too.
    await click(page, 'Friend')
    await press(page, 'm', 'u', 'Enter')
    await expect(row(page, 'Friend')).toHaveCount(0)
    expect(await focus(page)).not.toBe('nothing')
    await press(page, 'J')
    await at(page).toContain('post ')
  })

  test('opening what is open goes back to where it was left', async ({ page }) => {
    await start(page)
    await read(page, 'Daily', 'Daily post 21')
    await press(page, 'j', 'j', 'j')
    await expect(cur(page)).toHaveText(['Daily post 24'])
    await press(page, 'Escape', 'Enter')
    await at(page).toBe('post Daily post 24')
    await click(page, 'Daily')
    await expect(cur(page)).toHaveText(['Daily post 24'])
    await page.getByLabel('Settings', { exact: true }).click()
    await expect(title(page)).toHaveText('Settings')
    await click(page, 'Daily')
    await expect(cur(page)).toHaveText(['Daily post 24'])
  })

  test('the row of what is open always shows', async ({ page }) => {
    await page.setViewportSize({ width: 1200, height: 330 })
    await unshuffled(page)
    await start(page)
    await press(page, 'K') // from the one on the card, the first, round to the last
    await expect(title(page)).toHaveText('Tables')
    await expect(row(page, 'Tables')).toBeInViewport({ ratio: 1 })
    await press(page, 'J')
    await expect(title(page)).toHaveText('Daily')
    await expect(row(page, 'Daily')).toBeInViewport({ ratio: 1 })
  })

  test('a small window has the list’s keys as well', async ({ page }) => {
    await page.setViewportSize({ width: 420, height: 800 })
    await start(page)
    await press(page, 'ArrowDown')
    await at(page).toContain('row ')
    await press(page, 'Home', 'ArrowDown', 'Enter')
    await expect(title(page)).toHaveText('Daily')
    await press(page, 'J')
    await expect(title(page)).toHaveText('Friend')
    await press(page, 'Escape')
    await at(page).toBe('row Friend')
  })
})

test.describe('finding out about keys', () => {
  const tip = (page: Page, label: string) => page.locator('.side, .pane:not([inert])').getByLabel(label, { exact: true }).first()

  test('? lists them, and closes again', async ({ page }) => {
    await start(page)
    await read(page, 'Friend', 'Friend post 4')
    await press(page, '?')
    await expect(title(page)).toHaveText('Keys')
    const list = page.locator('.keys')
    await expect(list.locator('h2')).toHaveText(['Anywhere', 'On a post', 'In the list', 'In what plays next', 'On a picture', 'In Catch up'])
    await expect(list).toContainText('Next or previous post')
    await press(page, 'Escape')
    await expect(title(page)).toHaveText('Friend')
    await expect.poll(() => focus(page)).toBe('post Friend post 4')
    await press(page, '?')
    await expect(title(page)).toHaveText('Keys')
    await press(page, '?')
    await expect(title(page)).toHaveText('Friend')
  })

  test('Settings leads to them too, and back', async ({ page }) => {
    await start(page)
    await page.getByLabel('Settings', { exact: true }).click()
    await page.locator('.layer:not(.leaving) .form').getByRole('button', { name: 'Keys' }).click()
    await expect(title(page)).toHaveText('Keys')
    await press(page, 'Escape')
    await expect(title(page)).toHaveText('Settings')
    await expect(page.locator('.layer:not(.leaving) .form').getByRole('button', { name: 'Keys' })).toBeFocused()
  })

  test('a button says its key when pointed at', async ({ page }) => {
    await start(page)
    await expect(tip(page, 'Refresh all')).toHaveAttribute('title', 'Refresh all (r)')
    await expect(tip(page, 'Settings')).toHaveAttribute('title', 'Settings')
    await expect(page.locator('.choices button').first()).toHaveAttribute('title', 'Skip (←)')
    await expect(page.locator('.choices button').last()).toHaveAttribute('title', 'Mark read (→)')
    await expect(tip(page, 'Mark Friend read')).toHaveAttribute('title', 'Mark Friend read (→)')
    await expect(tip(page, 'Options for Friend')).toHaveAttribute('title', 'Options for Friend (m)')
    await expect(page.locator('.places button').first()).toHaveAttribute('title', 'Catch up (1)')
    await read(page, 'Friend', 'Friend post 4')
    const acts = page.locator('.feed article.cur .acts')
    for (const [label, key] of [['Save to Read later', 's'], ['Copy link', 'c']]) await expect(acts.getByLabel(label)).toHaveAttribute('title', `${label} (${key})`)
    await expect(page.locator('.feed article.cur h3 a')).toHaveAttribute('title', 'Open the original (o)')
    await press(page, 'j', 'k')
    await expect(acts.getByLabel('Mark unread from here')).toHaveAttribute('title', 'Mark unread from here (u)')
  })

  test('a menu shows the keys that do the same without it', async ({ page }) => {
    await start(page)
    const key = (label: string) => page.locator('.layer:not(.leaving) .sheet button', { hasText: label }).locator('kbd')
    await row(page, 'Friend').click({ button: 'right' })
    await expect(key('Mark read')).toHaveText('→')
    await expect(key('Rename')).toHaveCount(0)
    await press(page, 'Escape')
    await read(page, 'Friend', 'Friend post 4')
    await press(page, 'm')
    await expect(page.locator('.layer:not(.leaving) .sheet')).toBeVisible()
    await expect(key('Mark read')).toHaveCount(0) // here that key does nothing
  })

  test('a phone says nothing about keys, until one is used', async ({ page }) => {
    await page.setViewportSize({ width: 420, height: 800 })
    await start(page)
    await expect(page.locator('[title]:not(.warn)')).toHaveCount(0)
    await page.getByLabel('Settings', { exact: true }).click()
    await expect(page.locator('.layer:not(.leaving) .form').getByRole('button', { name: 'Export the list' })).toBeVisible()
    await expect(page.locator('.layer:not(.leaving) .form').getByRole('button', { name: 'Keys' })).toHaveCount(0)
    await press(page, 'Escape', 'ArrowDown')
    await page.getByLabel('Settings', { exact: true }).click()
    await expect(page.locator('.layer:not(.leaving) .form').getByRole('button', { name: 'Keys' })).toBeVisible()
  })
})
