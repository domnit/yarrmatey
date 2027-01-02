import { render } from 'preact'
import { useEffect, useLayoutEffect, useRef } from 'preact/hooks'
import { faster, skip, toggle } from './ui/audio.ts'
import { AddSource } from './ui/AddSource.tsx'
import { CatchUp } from './ui/CatchUp.tsx'
import { choosing } from './ui/chosen.ts'
import { nextFeed } from './ui/feedactions.tsx'
import { keepFocus, moved, nowOpen, useKeys } from './ui/keys.ts'
import { useDots } from './ui/hold.ts'
import { showKeys } from './ui/KeyList.tsx'
import { Layer } from './ui/Layer.tsx'
import { shown, live, nav, push, useNav } from './ui/nav.ts'
import { BottomBar, takeBack } from './ui/parts.tsx'
import { Playing } from './ui/Playing.tsx'
import { showQueue } from './ui/Queue.tsx'
import { catchUp, readLater, refreshAll, SourceList } from './ui/SourceList.tsx'
import { useKeeping } from './ui/spoken.ts'
import { adopt, engine, reload, reorder, showAll, state, tidy, useStore } from './ui/store.ts'
import { look, whileAway } from './ui/update.ts'
import { SETTLE } from './ui/gestures.ts'
import { film, toggleFilm } from './ui/video.ts'
import { useWide } from './ui/wide.ts'

function App() {
  useStore()
  useKeeping()
  const layers = useNav().filter(l => !l.choice)
  const wide = useWide()
  const top = shown(), first = live()[0]?.row
  // Whether a whole screen, not just a menu, lies over the one before `i`.
  const hidden = (i: number) => layers.slice(i).some(l => !l.sheet && !l.leaving)
  // In a small window, what was read is folded away in the list while something
  // covers it, so that it's done by the time the list is back. What closing reads goes then.
  const covered = !wide && hidden(0)
  useEffect(() => {
    if (!covered) return
    const t = setTimeout(tidy, SETTLE)
    return () => clearTimeout(t)
  })
  useEffect(() => (covered ? tidy : undefined), [covered])
  useKeys(useRef(document.body), () => ({
    J: () => nextFeed(1), K: () => nextFeed(-1), 1: catchUp, 2: readLater,
    r: () => { if (!state.status.refreshing) refreshAll() }, a: reorder, e: () => { if (!choosing()) showAll() }, p: () => (film.item ? toggleFilm() : toggle()), '[': () => skip(-1), ']': () => skip(1), q: showQueue, '<': () => faster(-1), '>': () => faster(1), undo: takeBack, '?': showKeys,
  }), 'anywhere')
  useDots(useRef(document.getElementById('app')))
  useEffect(() => keepFocus(document.getElementById('app')!), [])
  const { commit } = state.status.app
  useEffect(() => { if (commit) look().catch(() => {}) }, [commit]) // the server has another version
  const starting = useRef(true)
  useLayoutEffect(() => { if (!starting.current) moved(nowOpen()); starting.current = false }, [top?.key, nav.asked])
  return (
    <>
      <div class={hidden(0) ? 'home under' : 'home'} inert={wide ? !!top?.sheet : !!top}>
        <main class="side"><SourceList /></main>
        {/* Beside the list there's always something. Opened in a small window, Catch up is a screen already. */}
        {wide && first !== 'catch' && <main class="pane" inert={hidden(0)}><CatchUp shown={state.ready && first !== 'later'} /></main>}
      </div>
      {layers.map((l, i) => <Layer key={l.key} layer={l} active={l === top} covered={hidden(i + 1)} />)}
      <Playing />
      <BottomBar />
    </>
  )
}

async function start() {
  const path = location.pathname
  const q = new URLSearchParams(location.search)
  if (path !== '/') history.replaceState({ depth: 0 }, '', '/')
  render(<App />, document.getElementById('app')!)
  await reload()
  if (path === '/share') {
    const text = [q.get('url'), q.get('text'), q.get('title')].join(' ')
    const address = text.match(/https?:\/\/\S+/)?.[0] ?? ''
    push(() => <AddSource address={address} />)
  }
  if (!state.lastExport) {
    state.lastExport = Date.now()
    void engine.setLastExport(state.lastExport)
  }
  await engine.sync()
  void engine.refresh('open')
  if ('serviceWorker' in navigator) void navigator.storage?.persist?.()
}

let hiddenAt = 0
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'hidden') {
    hiddenAt = Date.now()
    void engine.flush(true)
    whileAway()
    return
  }
  if (!hiddenAt) return
  state.touched = false
  adopt()
  void engine.sync().then(() => { if (Date.now() - hiddenAt > 60000) void engine.refresh('open') })
})

void start()
