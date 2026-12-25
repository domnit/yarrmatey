/** Something remembered about each of the last posts it was about, on this
 *  device alone. */
export function remembered<T>(name: string, most = 100) {
  let all: Map<number, T> | undefined
  const load = () => {
    if (all) return all
    try { all = new Map(JSON.parse(localStorage.getItem(name) ?? '[]')) } catch { all = new Map() }
    return all
  }
  const store = () => { try { localStorage.setItem(name, JSON.stringify([...load()])) } catch { /* it lasts until the app closes */ } }
  return {
    get: (id: number) => load().get(id),
    set(id: number, v: T) {
      const m = load()
      m.delete(id) // so it goes last
      m.set(id, v)
      if (m.size > most) m.delete(m.keys().next().value!)
      store()
    },
    delete(id: number) { if (load().delete(id)) store() },
  }
}
