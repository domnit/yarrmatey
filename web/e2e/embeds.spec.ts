// What other sites put in posts. A picture stands in for a video until it's tapped.
import { expect, test, type Locator, type Page } from '@playwright/test'
import { desk, drag, goBack, menu, open, place, start, title, wav } from './help.ts'

/** Says what YouTube's player says, once it's asked: how it's going, and how
 *  far it is. `tell` stands for its own buttons. */
const talks = `<script>
  let state = 1, at = 10, heard = false
  const say = () => heard && parent.postMessage(JSON.stringify({ event: 'infoDelivery', info: { playerState: state, currentTime: at, duration: 100 } }), '*')
  window.tell = to => { state = to; say() }
  addEventListener('message', e => {
    const m = JSON.parse(e.data)
    if (m.event === 'listening') { heard = true; say() }
    if (m.func === 'pauseVideo') tell(2)
    if (m.func === 'playVideo') tell(1)
  })
  setInterval(() => { if (state === 1) { at += .1; say() } }, 100)</script>`

/** The same for Vimeo's, which speaks another way. */
const vimeo = `<script>
  let on = true, at = 10
  const told = new Set, say = m => parent.postMessage(m, '*'), event = name => told.has(name) && say({ event: name, data: { seconds: at, duration: 100, percent: at / 100 } })
  window.tell = name => { on = name === 'play'; event(name) }
  addEventListener('message', ({ data: m }) => {
    if (m.method === 'addEventListener') told.add(m.value)
    if (m.method === 'getPaused') say({ method: 'getPaused', value: !on })
    if (m.method === 'getDuration') say({ method: 'getDuration', value: 100 })
    if (m.method === 'play' || m.method === 'pause') window.tell(m.method)
  })
  setInterval(() => { if (on) { at += .1; event('timeupdate') } }, 100)</script>`

/** Notes what's asked of other sites, and answers for them. A player that
 *  isn't `talking` never says how it's going. */
async function outside(page: Page, talking = false) {
  const asked: { url: string; referer?: string }[] = []
  await page.context().route(u => u.hostname !== 'localhost', async r => {
    asked.push({ url: r.request().url(), referer: (await r.request().allHeaders()).referer })
    if (r.request().resourceType() === 'image') return r.fulfill({ contentType: 'image/svg+xml', body: '<svg xmlns="http://www.w3.org/2000/svg" width="480" height="360"><rect width="480" height="360" fill="#789"/></svg>' })
    return r.fulfill({ contentType: 'text/html', body: `<body style="background:#246"><script>
      let reached = 'nothing'; try { reached = parent.document.title } catch {}
      try { top.location = 'https://example.com/taken' } catch {}
      document.title = reached; document.body.textContent = 'playing, reached ' + reached</script>${!talking ? '' : r.request().url().includes('vimeo') ? vimeo : talks}` })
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
  expect(asked.filter(a => a.url.startsWith(player))).toEqual([{ url: player + '/embed/aaaaaaaaaa2?autoplay=1&playsinline=1&rel=0&start=0&enablejsapi=1', referer: baseURL + '/' }])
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
  await expect.poll(() => asked.map(a => a.url)).toContain(player + '/embed/aaaaaaaaaa1?autoplay=1&playsinline=1&rel=0&start=90&enablejsapi=1')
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

const bar = (page: Page) => page.locator('.playing:not(.leaving)')
const loads = (asked: { url: string }[]) => asked.filter(a => a.url.startsWith(player)).length
const list = (page: Page) => page.locator('.scroll.feed')
/** Presses one of the player's own buttons. */
const tell = async (page: Page, state: number) => {
  await page.frames().find(f => f.url().startsWith(player))!.evaluate(s => (window as any).tell(s), state)
  await page.waitForTimeout(100)
}
/** Taps what may have to be scrolled to while a video plays. Until the scroll is
 *  drawn, which takes a frame, the browser gives a touch to the video that was there. */
const tap = async (l: Locator) => {
  await l.scrollIntoViewIfNeeded()
  await l.evaluate(async () => { for (let i = 0; i < 2; i++) await new Promise(requestAnimationFrame) })
  await l.tap()
}
/** Plays the video of a post, and waits for it to say so. */
async function watch(page: Page, n = 2) {
  await tap(post(page, n).locator('a.video'))
  await expect(post(page, n).frameLocator('iframe').locator('body')).toContainText('playing')
  await page.waitForTimeout(300)
}

test('a video that plays goes on in the bar when it’s scrolled away, and comes back', async ({ page }) => {
  const asked = await outside(page, true)
  await start(page, 'embeds')
  await open(page, 'Embeds')
  await post(page, 3).getByRole('button', { name: 'Show more' }).tap() // something to scroll past it for
  await watch(page)
  await expect(bar(page)).toHaveCount(0)
  const tall = () => post(page, 2).evaluate((e: HTMLElement) => [e.offsetTop, e.offsetHeight])
  const before = await tall(), from = await list(page).evaluate(e => e.scrollTop)
  await list(page).evaluate(e => { e.scrollTop = e.scrollHeight })
  await expect(bar(page)).toContainText('Embeds post 2')
  await expect(bar(page).locator('iframe')).toBeVisible()
  await expect(page.locator('iframe')).toHaveCount(1)
  await page.waitForTimeout(300)
  expect(await tall()).toEqual(before) // nothing that's being read moves
  await expect(post(page, 2).locator('a.video')).toBeVisible()
  const film = (await bar(page).locator('iframe').boundingBox())!, b = (await bar(page).boundingBox())!
  expect(film.width / film.height).toBeCloseTo(16 / 9, 1)
  expect(film.x).toBe(0)
  expect(film.y + film.height).toBeCloseTo(b.y + b.height, 0)
  await list(page).evaluate((e, y) => { e.scrollTop = y }, from)
  await expect(post(page, 2).locator('iframe.video')).toBeVisible()
  await expect(bar(page)).toHaveCount(0)
  expect(loads(asked)).toBe(1) // it never started over
})

test('a video goes on when its post is closed, and its bar leads back to it', async ({ page }) => {
  const asked = await outside(page, true)
  await start(page, 'embeds')
  await open(page, 'Embeds')
  await watch(page)
  await goBack(page)
  await expect(bar(page)).toContainText('Embeds post 2')
  const b = (await bar(page).boundingBox())!, places = (await page.locator('.places').boundingBox())!
  expect(places.y + places.height).toBeLessThanOrEqual(b.y + 0.5)
  await bar(page).getByRole('button', { name: 'Pause' }).tap()
  await expect(bar(page).getByRole('button', { name: 'Play' })).toBeVisible()
  await bar(page).getByRole('button', { name: 'Play' }).tap()
  await expect(bar(page).getByRole('button', { name: 'Pause' })).toBeVisible()
  await page.touchscreen.tap(b.x + 40, b.y + 30) // the picture itself
  await expect(title(page)).toHaveText('Embeds')
  await expect(post(page, 2).locator('iframe.video')).toBeVisible()
  await expect(bar(page)).toHaveCount(0)
  await goBack(page)
  await expect(bar(page)).toContainText('Embeds post 2')
  expect(loads(asked)).toBe(1)
})

test('a video shrinks into the bar from where it was', async ({ page }) => {
  await outside(page, true)
  await start(page, 'embeds')
  await open(page, 'Embeds')
  await watch(page)
  const cdp = await page.context().newCDPSession(page)
  await cdp.send('Animation.enable')
  await cdp.send('Animation.setPlaybackRate', { playbackRate: 0.05 })
  const was = await place(post(page, 2).locator('iframe'))
  await page.goBack()
  await expect(bar(page).locator('iframe')).toBeVisible()
  const now = await place(bar(page).locator('iframe'))
  expect(now.w).toBeGreaterThan(140)
  expect(now.w).toBeLessThanOrEqual(was.w)
  await cdp.send('Animation.setPlaybackRate', { playbackRate: 1 })
  await expect.poll(async () => (await place(bar(page).locator('iframe'))).w).toBe(128)
})

test('folding its post, or opening something over it, is leaving it too', async ({ page }) => {
  const asked = await outside(page, true)
  await start(page, 'embeds')
  await open(page, 'Embeds')
  await post(page, 3).getByRole('button', { name: 'Show more' }).tap()
  await watch(page, 3)
  await post(page, 3).getByRole('button', { name: 'Show less' }).evaluate((e: HTMLElement) => e.click()) // while the video shows
  await expect(bar(page).locator('iframe')).toBeVisible()
  await post(page, 3).getByRole('button', { name: 'Show more' }).tap()
  await post(page, 3).locator('a.video').evaluate(e => e.scrollIntoView({ block: 'center' }))
  await expect(post(page, 3).locator('iframe.video')).toBeVisible()
  await expect(bar(page)).toHaveCount(0)
  await title(page).getByRole('button').tap()
  await expect(bar(page)).toContainText('Embeds post 3')
  await goBack(page)
  await expect(post(page, 3).locator('iframe.video')).toBeVisible()
  await expect(bar(page)).toHaveCount(0)
  expect(loads(asked)).toBe(1)
})

test('a video that’s paused stays where it is, and goes with its post', async ({ page }) => {
  await outside(page, true)
  await start(page, 'embeds')
  await open(page, 'Embeds')
  await watch(page)
  await tell(page, 2)
  await list(page).evaluate(e => { e.scrollTop = e.scrollHeight })
  await page.waitForTimeout(300)
  await expect(bar(page)).toHaveCount(0)
  await expect(post(page, 2).locator('iframe')).toHaveCount(1)
  await goBack(page)
  await expect(page.locator('iframe')).toHaveCount(0)
})

test('the bar of a video goes at its end, or when it’s pushed away', async ({ page }) => {
  await outside(page, true)
  await start(page, 'embeds')
  await open(page, 'Embeds')
  await watch(page)
  await goBack(page)
  await expect(bar(page)).toHaveCount(1)
  await tell(page, 0)
  await expect(page.locator('.playing')).toHaveCount(0)
  await expect(page.locator('iframe')).toHaveCount(0)
  await open(page, 'Embeds')
  await watch(page)
  await goBack(page)
  await expect(bar(page)).toHaveCount(1)
  await page.waitForTimeout(300)
  const b = (await bar(page).boundingBox())!
  await drag(page, [100, b.y + 28], [360, b.y + 30])
  await expect(page.locator('.playing')).toHaveCount(0)
  await expect(page.locator('iframe')).toHaveCount(0)
})

test('a Vimeo video plays, goes on in the bar, and comes back', async ({ page, baseURL }) => {
  const asked = await outside(page, true), there = () => asked.filter(a => a.url.startsWith('https://player.vimeo.com'))
  await start(page, 'embeds')
  await open(page, 'Embeds')
  const link = post(page, 5).locator('a.video')
  await expect(link).toHaveText('A film')
  await expect(link).toHaveAttribute('href', 'https://vimeo.com/123456789/0a1b2c3d4e')
  await link.scrollIntoViewIfNeeded()
  const b = (await link.boundingBox())!
  expect(b.width / b.height).toBeCloseTo(16 / 9, 1)
  expect(there()).toEqual([]) // nothing yet
  await link.tap()
  await expect(post(page, 5).frameLocator('iframe').locator('body')).toContainText('playing, reached nothing')
  await page.waitForTimeout(400)
  expect(there()).toEqual([{ url: 'https://player.vimeo.com/video/123456789?h=0a1b2c3d4e&autoplay=1&playsinline=1&dnt=1', referer: baseURL + '/' }])
  await goBack(page)
  await expect(bar(page)).toContainText('Embeds post 5')
  await bar(page).getByRole('button', { name: 'Pause' }).tap()
  await page.waitForTimeout(300) // and what it says of that agrees
  await bar(page).getByRole('button', { name: 'Play' }).tap()
  await expect(bar(page).getByRole('button', { name: 'Pause' })).toBeVisible()
  await bar(page).locator('.what').tap()
  await expect(post(page, 5).locator('iframe.video')).toBeVisible()
  await expect(bar(page)).toHaveCount(0)
  await goBack(page)
  await expect(bar(page)).toHaveCount(1)
  await page.frames().find(f => f.url().includes('vimeo'))!.evaluate(() => (window as any).tell('ended'))
  await expect(page.locator('.playing')).toHaveCount(0)
  await expect(page.locator('iframe')).toHaveCount(0)
  expect(there()).toHaveLength(1)
})

const play = (page: Page, n: number) => post(page, n).getByRole('button', { name: 'Play', exact: true })
const at = (page: Page) => bar(page).getByRole('slider').evaluate((e: HTMLInputElement) => Number(e.value))
const count = (page: Page, n: number) => expect(bar(page).getByRole('button', { name: `Queue, ${n}`, exact: true })).toBeVisible()
const listen = async (page: Page) => {
  const asked = await outside(page, true)
  await page.route('https://example.com/*.wav', r => r.fulfill({ contentType: 'audio/wav', body: wav(), headers: { 'Accept-Ranges': 'bytes' } }))
  await start(page, 'embeds')
  await open(page, 'Embeds')
  return asked
}
/** Has post 4 play from half a minute in, with post 6 after it. */
const fill = async (page: Page) => {
  await play(page, 4).tap()
  await expect(bar(page).getByRole('slider')).toHaveAttribute('max', '60')
  await bar(page).getByRole('slider').evaluate((e: HTMLInputElement) => { e.value = '30'; e.dispatchEvent(new Event('input', { bubbles: true })) })
  await play(page, 6).tap()
  await menu(page).getByText('Add to queue').tap()
  await count(page, 1)
}

test('only one thing plays', async ({ page }) => {
  await listen(page)
  await watch(page)
  await tap(play(page, 4))
  await menu(page).getByText('Play now').tap()
  await expect(bar(page)).toContainText('Embeds post 4')
  await expect(page.locator('iframe')).toHaveCount(0)
  await expect(post(page, 2).locator('a.video')).toBeVisible()
  await post(page, 3).getByRole('button', { name: 'Show more' }).tap()
  await watch(page, 3)
  await expect(bar(page).getByRole('button', { name: 'Play', exact: true })).toBeVisible() // it waits
  await watch(page, 2)
  await expect(post(page, 3).locator('a.video')).toBeVisible()
  await expect(page.locator('iframe')).toHaveCount(1)
  await bar(page).getByRole('button', { name: 'Play', exact: true }).tap() // it's only resumed, so that isn't asked about
  await expect(bar(page).getByRole('button', { name: 'Pause' })).toBeVisible()
  await expect(page.locator('iframe')).toHaveCount(0)
})

test('a video only interrupts what plays, which goes on after it with its queue', async ({ page }) => {
  await listen(page)
  await fill(page)
  await watch(page)
  await expect(bar(page)).toContainText('Embeds post 4')
  await expect(bar(page).getByRole('button', { name: 'Play', exact: true })).toBeVisible()
  await count(page, 1)
  const was = await at(page)
  expect(was).toBeGreaterThanOrEqual(30)
  await tell(page, 0) // it ends where it is
  await expect(bar(page).getByRole('button', { name: 'Pause' })).toBeVisible()
  await count(page, 1)
  await expect(page.locator('iframe')).toHaveCount(0)
  await expect.poll(() => at(page)).toBeGreaterThan(was)
  expect(await at(page)).toBeLessThan(was + 10)

  // In the bar, the video has what it interrupted next.
  await watch(page)
  await goBack(page)
  await expect(bar(page)).toContainText('Embeds post 2')
  await count(page, 2)
  await page.waitForTimeout(300)
  const b = (await bar(page).boundingBox())!
  await drag(page, [180, b.y + 28], [400, b.y + 30])
  await expect(bar(page)).toContainText('Embeds post 4')
  await expect(bar(page).getByRole('button', { name: 'Pause' })).toBeVisible()
  await expect.poll(async () => (await bar(page).boundingBox())!.x).toBe(0)
  await count(page, 1)
  await expect(page.locator('iframe')).toHaveCount(0)
})

test('what was paused before a video still is after it, and so is what a paused video leaves', async ({ page }) => {
  await listen(page)
  await fill(page)
  await bar(page).getByRole('button', { name: 'Pause' }).tap()
  await watch(page)
  await tell(page, 0)
  await page.waitForTimeout(300)
  await expect(bar(page).getByRole('button', { name: 'Play', exact: true })).toBeVisible()
  await bar(page).getByRole('button', { name: 'Play', exact: true }).tap()
  await watch(page)
  await tell(page, 2)
  await goBack(page)
  await expect(page.locator('iframe')).toHaveCount(0)
  await expect(bar(page)).toContainText('Embeds post 4')
  await expect(bar(page).getByRole('button', { name: 'Play', exact: true })).toBeVisible()
})

test('what’s queued behind a video plays after it, and can be moved and removed', async ({ page }) => {
  await listen(page)
  await watch(page)
  await tap(play(page, 4))
  await menu(page).getByText('Add to queue').tap()
  await expect(bar(page)).toContainText('Embeds post 4')
  await expect(bar(page).getByRole('button', { name: 'Play', exact: true })).toBeVisible()
  await expect(post(page, 2).locator('iframe')).toBeVisible()
  await tap(play(page, 6))
  await menu(page).getByText('Add to queue').tap()
  await goBack(page)
  await count(page, 2)
  const names = page.locator('.layer:not(.leaving) .queue .main b')
  await bar(page).getByRole('button', { name: 'Queue, 2' }).tap()
  await expect(names).toHaveText(['Embeds post 4', 'Embeds post 6'])
  await page.waitForTimeout(260)
  await page.locator('.queue .main').first().focus()
  await page.keyboard.press('Shift+ArrowDown')
  await expect(names).toHaveText(['Embeds post 6', 'Embeds post 4'])
  await page.locator('.queue .main').first().focus()
  await page.keyboard.press('x')
  await expect(names).toHaveText(['Embeds post 4'])
  await page.locator('.toast button').tap()
  await expect(names).toHaveText(['Embeds post 6', 'Embeds post 4'])
  await expect(bar(page).locator('iframe')).toBeVisible() // all the while
  await tell(page, 0)
  await expect(names).toHaveText(['Embeds post 4'])
  await expect(bar(page)).toContainText('Embeds post 6')
  await expect(bar(page).getByRole('button', { name: 'Pause' })).toBeVisible()
})

test('Undo takes back the first thing that was queued behind a video', async ({ page }) => {
  await listen(page)
  await watch(page)
  await tap(play(page, 4))
  await menu(page).getByText('Add to queue').tap()
  await expect(bar(page)).toHaveCount(1)
  await page.locator('.toast button').tap()
  await expect(bar(page)).toHaveCount(0)
  await tell(page, 0)
  await page.waitForTimeout(300)
  await expect(bar(page)).toHaveCount(0)
})

test('a video goes on from where it was left, unless that was its end', async ({ page }) => {
  const asked = await listen(page), starts = () => asked.filter(a => a.url.startsWith(player)).map(a => new URL(a.url).searchParams.get('start'))
  await watch(page)
  await tap(play(page, 4))
  await menu(page).getByText('Play now').tap()
  await expect(page.locator('iframe')).toHaveCount(0)
  await watch(page)
  await tell(page, 0)
  await expect(page.locator('iframe')).toHaveCount(0)
  await watch(page)
  expect(starts()).toEqual(['0', '10', '0'])
  await tap(post(page, 5).locator('a.video'))
  await expect(post(page, 5).frameLocator('iframe').locator('body')).toContainText('playing')
  await page.waitForTimeout(400)
  await bar(page).getByRole('button', { name: 'Play', exact: true }).tap()
  await expect(page.locator('iframe')).toHaveCount(0)
  await post(page, 5).locator('a.video').tap()
  await expect(post(page, 5).locator('iframe')).toHaveAttribute('src', /&dnt=1#t=10s$/)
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
  test('a video that’s left plays over its bar, under the list', async ({ page }) => {
    const asked = await outside(page, true)
    await start(page, 'embeds')
    await page.locator('.side').getByText('Embeds', { exact: true }).click()
    await post(page, 2).locator('a.video').click()
    await expect(post(page, 2).frameLocator('iframe').locator('body')).toContainText('playing')
    await page.waitForTimeout(300)
    await page.locator('.places button', { hasText: 'Read later' }).click()
    await expect(bar(page)).toContainText('Embeds post 2')
    await page.waitForTimeout(300)
    const b = (await bar(page).boundingBox())!, film = (await bar(page).locator('iframe').boundingBox())!
    expect([b.x, b.width, film.x, Math.round(film.y - b.y)]).toEqual([0, 288, 0, 1])
    expect(film.width).toBeGreaterThan(280)
    expect(film.width / film.height).toBeCloseTo(16 / 9, 1)
    expect((await place(bar(page).locator('.name'))).y).toBeGreaterThan(film.y + film.height)
    await page.keyboard.press('p')
    await expect(bar(page).getByRole('button', { name: 'Play' })).toBeVisible()
    await page.keyboard.press('p')
    await expect(bar(page).getByRole('button', { name: 'Pause' })).toBeVisible()
    expect(loads(asked)).toBe(1)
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
