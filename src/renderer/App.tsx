import { useEffect } from 'react'
import { api, useStore } from './store'
import { Sidebar } from './components/Sidebar'
import { Header } from './components/Header'
import { Pane } from './components/Pane'
import { Composer } from './components/Composer'
import { SettingsView } from './components/Settings'
import { Dialogs, Toasts } from './components/Dialogs'
import { Canvas, useAutoCanvas } from './components/Canvas'
import { Agents } from './components/Agents'
import { Board } from './components/Board'

export default function App() {
  const ready = useStore((s) => s.ready)
  const view = useStore((s) => s.view)
  const init = useStore((s) => s.init)
  useHotkeys()
  useAutoCanvas()

  useEffect(() => {
    void init().catch((e) => {
      console.error(e)
      useStore.getState().toast('تعذّر تحميل البيانات.', 'error')
      useStore.setState({ ready: true })
    })
  }, [init])

  return (
    <>
      {view === 'settings' ? (
        <SettingsView />
      ) : (
        <div className="app" aria-busy={!ready}>
          <Sidebar />
          <main className="main">
            <Header />
            <Pane />
            <Composer />
          </main>
          <Canvas />
          <Board />
          <Agents />
        </div>
      )}
      <Dialogs />
      <Toasts />
    </>
  )
}

/**
 * Ctrl+1…9: تفعيل الحساب. Ctrl+K: البحث. Ctrl+Shift+H: الوكيلان (أو إيقافهما).
 * تعتمد على مكان المفتاح، فتشتغل مع لوحة المفاتيح العربية.
 */
function useHotkeys() {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!e.ctrlKey || e.altKey || e.metaKey) return
      const s = useStore.getState()
      if (e.shiftKey) {
        if (e.code === 'KeyH') {
          e.preventDefault()
          const id = s.activeThreadId
          if (id && s.busy[id] && s.mode === 'duo') void api.duo.stop(id)
          else s.setMode(s.mode === 'duo' ? 'chat' : 'duo')
        }
        return
      }
      if (e.code === 'KeyK') {
        e.preventDefault()
        if (!s.dialog) s.setDialog({ type: 'search' })
        else if (s.dialog.type === 'search') s.setDialog(null)
        return
      }
      const match = /^(?:Digit|Numpad)([1-9])$/.exec(e.code)
      if (!match || s.dialog) return
      const profile = s.profiles.find((p) => p.hotkey === Number(match[1]))
      if (profile) {
        e.preventDefault()
        s.setActiveProfile(profile.id)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])
}
