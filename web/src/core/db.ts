// A thin promise layer over IndexedDB.

export const STORES = ['kv', 'feeds', 'sections', 'items', 'bodies', 'saved', 'queue'] as const
export type StoreName = (typeof STORES)[number]

export const done = <T>(r: IDBRequest<T>) =>
  new Promise<T>((ok, no) => {
    r.onsuccess = () => ok(r.result)
    r.onerror = () => no(r.error)
  })

export function openDB(name: string): Promise<IDBDatabase> {
  return new Promise((ok, no) => {
    const r = indexedDB.open(name, 1)
    r.onupgradeneeded = () => {
      const db = r.result
      db.createObjectStore('kv')
      db.createObjectStore('feeds', { keyPath: 'id' })
      db.createObjectStore('sections', { keyPath: 'id' })
      db.createObjectStore('items', { keyPath: 'id' }).createIndex('feed', ['feed', 'id'])
      db.createObjectStore('bodies', { keyPath: 'id' }).createIndex('feed', ['feed', 'id'])
      db.createObjectStore('saved', { keyPath: 'id' })
      db.createObjectStore('queue', { autoIncrement: true })
    }
    r.onsuccess = () => ok(r.result)
    r.onerror = () => no(r.error)
  })
}

export type Get = (name: StoreName) => IDBObjectStore

/** Runs f in one transaction. f may await only requests on that transaction. */
export function tx<T>(db: IDBDatabase, names: readonly StoreName[], mode: IDBTransactionMode, f: (s: Get) => Promise<T>): Promise<T> {
  const t = db.transaction(names as string[], mode, mode === 'readwrite' ? { durability: 'relaxed' } : undefined)
  const finished = new Promise<void>((ok, no) => {
    t.oncomplete = () => ok()
    t.onabort = () => no(t.error ?? new Error('aborted'))
  })
  finished.catch(() => {})
  return f(n => t.objectStore(n)).then(
    async v => (await finished, v),
    e => {
      try { t.abort() } catch { /* already finished */ }
      throw e
    },
  )
}

export const range = (feed: number, after: number, upTo = Infinity) => IDBKeyRange.bound([feed, after], [feed, upTo], true, upTo === Infinity)
