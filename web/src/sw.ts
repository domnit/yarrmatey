// Stores the app itself, never data. What's read aloud is kept by ui/spoken.ts. A new version waits until the app is
// next launched, or takes it: see ui/update.ts. So nothing changes while you're
// reading.
import { openDB } from './core/db.ts'
import { sendQueue } from './core/send.ts'

declare const self: ServiceWorkerGlobalScope & { __SHELL: { version: string; files: string[] } }

const { version, files } = self.__SHELL
const NAME = 'app-' + version

self.addEventListener('install', e => {
  e.waitUntil((async () => {
    const cache = await caches.open(NAME)
    await Promise.all(files.map(async f => {
      // Signed out, every address redirects to a login page. That must never
      // be stored as part of the app.
      const r = await fetch(f, { redirect: 'error', cache: 'no-cache', credentials: 'same-origin' })
      if (!r.ok || r.redirected || r.type !== 'basic') throw new Error('not the app')
      await cache.put(f, r)
    }))
  })())
})

self.addEventListener('message', e => { if (e.data === 'now') void self.skipWaiting() })

self.addEventListener('activate', e => {
  e.waitUntil((async () => {
    for (const k of await caches.keys()) if (k.startsWith('app-') && k !== NAME) await caches.delete(k)
    await self.clients.claim()
  })())
})

self.addEventListener('fetch', e => {
  const u = new URL(e.request.url)
  if (e.request.method !== 'GET' || u.origin !== location.origin) return
  // /api is never cached, and /signin has to reach the network.
  const path = e.request.mode === 'navigate' && (u.pathname === '/' || u.pathname === '/share') ? '/' : u.pathname
  if (!files.includes(path)) return
  e.respondWith((async () => (await (await caches.open(NAME)).match(path)) ?? fetch(e.request))())
})

self.addEventListener('sync' as 'message', e => {
  (e as ExtendableEvent).waitUntil((async () => {
    const db = await openDB('reader')
    try {
      const r = await sendQueue(db, (u, i) => fetch(u, i))
      if (r === 'offline') throw new Error('try again later')
    } finally {
      db.close()
    }
  })())
})
