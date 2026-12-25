import { render } from 'preact'
import { useEffect, useLayoutEffect, useRef } from 'preact/hooks'
import { AddSource } from './ui/AddSource.tsx'
import { CatchUp } from './ui/CatchUp.tsx'
import { nextFeed } from './ui/feedactions.tsx'
import { keepFocus, moved, nowOpen, useKeys } from './ui/keys.ts'
import { showKeys } from './ui/KeyList.tsx'
import { Layer } from './ui/Layer.tsx'
import { goTab, nav, push, useNav } from './ui/nav.ts'
import { BottomBar, takeBack } from './ui/parts.tsx'
import { ReadLater } from './ui/ReadLater.tsx'
import { refreshAll, SourceList } from './ui/SourceList.tsx'
import { adopt, engine, reload, state, useStore } from './ui/store.ts'
import { useWide } from './ui/wide.ts'

const tabs = ['Sources', 'Catch up', 'Read later'] as const

function App() {
  useStore()
  const layers = useNav().filter(l => !l.choice)
  const wide = useWide()
  const tab = wide && !nav.tab ? 1 : nav.tab // the list is always there, so Catch up is what's beside it
  const top = layers.filter(l => !l.leaving).at(-1)
  // Whether a whole screen, not just a menu, lies over the one before `i`.
  const hidden = (i: number) => layers.slice(i).some(l => !l.sheet && !l.leaving)
  useKeys(useRef(document.body), () => ({
    J: () => nextFeed(1), K: () => nextFeed(-1), 1: () => goTab(1), 2: () => goTab(2),
    r: () => { if (!state.status.refreshing) refreshAll() }, undo: takeBack, '?': showKeys,
  }), 'anywhere')
  useEffect(() => keepFocus(document.getElementById('app')!), [])
  const first = useRef(true)
  useLayoutEffect(() => { if (!first.current) moved(nowOpen()); first.current = false }, [top?.key, nav.tab, nav.asked])
  return (
    <>
      <div class={hidden(0) ? 'tabs under' : 'tabs'} inert={wide ? !!top?.sheet : !!top}>
        {[<SourceList />, <CatchUp shown={tab === 1 && state.ready} />, <ReadLater shown={tab === 2} />].map((view, i) => (
          <main key={tabs[i]} class={(i ? 'tab pane' : 'tab side') + (i === tab || (wide && !i) ? '' : ' off')} inert={wide ? !!i && (i !== tab || hidden(0)) : i !== tab}>{view}</main>
        ))}
        <nav class="tabbar" aria-label="Main">
          {tabs.map((t, i) => <button type="button" key={t} aria-current={i === tab ? 'page' : undefined} onClick={() => { if (i === tab && i === 0) document.getElementById('sources')?.scrollTo({ top: 0 }); goTab(i) }}>{t}</button>)}
        </nav>
      </div>
      {layers.map((l, i) => <Layer key={l.key} layer={l} active={l === top} covered={hidden(i + 1)} />)}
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
  if ('serviceWorker' in navigator) {
    void navigator.serviceWorker.register('/sw.js', { updateViaCache: 'none' }).catch(() => {})
    void navigator.storage?.persist?.()
  }
}

let hiddenAt = 0
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'hidden') {
    hiddenAt = Date.now()
    void engine.flush(true)
    return
  }
  if (!hiddenAt) return
  state.touched = false
  adopt()
  void engine.sync().then(() => { if (Date.now() - hiddenAt > 60000) void engine.refresh('open') })
})

void start()
