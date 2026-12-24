// Sending queued changes. Shared by the worker and the service worker's
// background sync; both may run at once, because the server applies each
// change once.
import { done, tx } from './db.ts'
import { VERSION } from './version.ts'
import type { Op } from './types.ts'

export type Fetch = (url: string, init?: RequestInit) => Promise<Response>
export type Outcome = 'ok' | 'offline' | 'signed_out' | 'epoch' | 'not_private' | 'error'

const BATCH = 200

export function headers(epoch?: string): Record<string, string> {
  return { 'X-Reader': '1', 'X-App-Version': String(VERSION), 'Content-Type': 'application/json', ...(epoch ? { 'X-Epoch': epoch } : {}) }
}

export const isSignedOut = (r: Response) => r.type === 'opaqueredirect' || (r.status >= 300 && r.status < 400)

/** Calls the server without ever following a redirect to the login page. */
export async function call(fetch: Fetch, url: string, init: RequestInit = {}, epoch?: string): Promise<Response | 'offline' | 'signed_out'> {
  try {
    const r = await fetch(url, { redirect: 'manual', cache: 'no-store', credentials: 'same-origin', ...init, headers: headers(epoch) })
    return isSignedOut(r) ? 'signed_out' : r
  } catch {
    return 'offline'
  }
}

export async function sendQueue(db: IDBDatabase, fetch: Fetch, keepalive = false): Promise<Outcome> {
  for (;;) {
    const { keys, ops, epoch } = await tx(db, ['queue', 'kv'], 'readonly', async s => {
      const [keys, ops, epoch] = await Promise.all([
        done(s('queue').getAllKeys(null, BATCH)), done(s('queue').getAll(null, BATCH)) as Promise<Op[]>, done(s('kv').get('epoch')) as Promise<string | undefined>,
      ])
      return { keys, ops, epoch }
    })
    if (!ops.length) return 'ok'
    // Unsubscribing has its own endpoint, so it splits the batch in order.
    const at = ops.findIndex(o => o.type === 'unsubscribe')
    const n = at === 0 ? 1 : at > 0 ? at : ops.length
    const first = ops[0]
    const res = at === 0 && first.type === 'unsubscribe'
      ? await call(fetch, `/api/feeds/${first.feed}`, { method: 'DELETE', keepalive }, epoch)
      : await call(fetch, '/api/ops', { method: 'POST', body: JSON.stringify({ ops: ops.slice(0, n) }), keepalive }, epoch)
    if (typeof res === 'string') return res
    if (res.status === 409) return 'epoch'
    if (res.status === 503) return 'not_private'
    if (!res.ok) return 'error'
    await tx(db, ['queue'], 'readwrite', async s => {
      for (const k of keys.slice(0, n)) s('queue').delete(k)
    })
  }
}
