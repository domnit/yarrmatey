// The spec's limits, on a full-size copy: 300 sources and 10,000 posts.
// A computer is faster than a phone, so these catch regressions only.
import { expect, test } from '@playwright/test'
import { desk, goBack, open, start } from './help.ts'

test('stays quick with 300 sources and 10,000 posts', async ({ page }) => {
  test.setTimeout(90000)
  await start(page, 'large')
  await expect.poll(() => page.locator('li[data-feed]').count(), { timeout: 60000 }).toBe(298) // two have nothing new, so they're folded away
  await page.waitForTimeout(1500)
  const tall = await page.locator('li[data-feed]').evaluateAll(all => all.map(e => Math.round(e.getBoundingClientRect().height)))
  expect([...new Set(tall)]).toEqual([45]) // also those that weren't drawn yet, or the list moves once they are

  const shift = await page.evaluate(async () => {
    let total = 0
    new PerformanceObserver(l => { for (const e of l.getEntries() as any[]) if (!e.hadRecentInput) total += e.value }).observe({ type: 'layout-shift' })
    const el = document.querySelector('#sources')!
    for (let i = 0; i < 40; i++) { el.scrollTop += 300; await new Promise(requestAnimationFrame) }
    el.scrollTop = 0
    await new Promise(r => setTimeout(r, 200))
    return total
  })
  expect(shift).toBeLessThan(0.01)

  const time = (tap: string, shown: string) => page.evaluate(async ([tap, shown]) => {
    const el = document.querySelector<HTMLElement>(tap)!
    const t = performance.now()
    el.click()
    while (!document.querySelector(shown)) await new Promise(requestAnimationFrame)
    await new Promise(requestAnimationFrame)
    return performance.now() - t
  }, [tap, shown])
  const feed = await time('li[data-feed] .unread .main', '.feed article')
  const post = await time('.feed article .more', '.feed article .body .html')
  console.log(`feed ${feed.toFixed(0)} ms, post ${post.toFixed(0)} ms`)
  expect(feed).toBeLessThan(100)
  expect(post).toBeLessThan(100)
  await goBack(page)

  await page.reload()
  const list = await page.evaluate(async () => {
    while (!document.querySelector('li[data-feed]')) await new Promise(requestAnimationFrame)
    return performance.now()
  })
  console.log(`list on launch ${list.toFixed(0)} ms`)
  expect(list).toBeLessThan(1000)
})

test('memory stays level after opening many feeds', async ({ page }) => {
  test.setTimeout(60000)
  await start(page)
  const nodes = async () => {
    const cdp = await page.context().newCDPSession(page)
    await cdp.send('HeapProfiler.collectGarbage')
    return (await cdp.send('Memory.getDOMCounters')).nodes
  }
  const visit = async () => {
    await open(page, 'Friend')
    await expect(page.locator('.feed article').first()).toBeVisible()
    await goBack(page)
  }
  for (let i = 0; i < 3; i++) await visit()
  const before = await nodes()
  for (let i = 0; i < 12; i++) await visit()
  expect((await nodes()) - before).toBeLessThan(400)
})

test.describe('in a wide window', () => {
  test.use(desk)

  test('keys stay quick with 300 sources and 10,000 posts', async ({ page }) => {
    test.setTimeout(90000)
    await start(page, 'large')
    await expect.poll(() => page.locator('li[data-feed]').count(), { timeout: 60000 }).toBe(298) // two have nothing new, so they're folded away
    await page.waitForTimeout(1500)
    /** From the key to the picture after it, the slowest of a few but the worst. */
    const time = async (key: string, shiftKey = false) => {
      const all = await page.evaluate(async ([key, shiftKey]) => {
        const took: number[] = []
        for (let i = 0; i < 12; i++) {
          const t = performance.now()
          document.activeElement!.dispatchEvent(new KeyboardEvent('keydown', { key: key as string, shiftKey: shiftKey as boolean, bubbles: true, cancelable: true }))
          await new Promise(r => requestAnimationFrame(() => setTimeout(r)))
          took.push(performance.now() - t)
          await new Promise(r => setTimeout(r, 230))
        }
        return took.sort((a, b) => a - b)
      }, [key, shiftKey] as const)
      return all.at(-2)!
    }
    const source = await time('J', true), post = await time('j')
    await page.keyboard.press('Escape')
    const row = await time('ArrowDown')
    console.log(`source ${source.toFixed(0)} ms, post ${post.toFixed(0)} ms, row ${row.toFixed(0)} ms`)
    expect(source).toBeLessThan(100)
    expect(post).toBeLessThan(100)
    expect(row).toBeLessThan(100)
  })
})
