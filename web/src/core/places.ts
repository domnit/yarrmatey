/** Something remembered about each of the last posts or videos it was about, on this
 *  device alone. */
export function remembered<T, K extends number | string = number>(name: string, most = 100) {
  let all: Map<K, T> | undefined
  const load = () => {
    if (all) return all
    try { all = new Map(JSON.parse(localStorage.getItem(name) ?? '[]')) } catch { all = new Map() }
    return all
  }
  const store = () => { try { localStorage.setItem(name, JSON.stringify([...load()])) } catch { /* it lasts until the app closes */ } }
  return {
    get: (id: K) => load().get(id),
    set(id: K, v: T) {
      const m = load()
      m.delete(id) // so it goes last
      m.set(id, v)
      if (m.size > most) m.delete(m.keys().next().value!)
      store()
    },
    delete(id: K) { if (load().delete(id)) store() },
  }
}
