import { useState } from 'react'
import { Languages } from 'lucide-react'
import { language } from '../lang'
import { api, errorText, keepDrafts, useStore } from '../store'
import type { Language } from '../../shared/translate'

// كل لغة مكتوبة باسمها، عشان يعرفها اللي ما يقرأ الثانية.
const ARABIC = String.raw`العربية`
const NAMES: [Language, string][] = [
  ['ar', ARABIC],
  ['en', 'English']
]

function useChange(): { working: boolean; change: (to: Language) => Promise<void> } {
  const toast = useStore((s) => s.toast)
  const [working, setWorking] = useState(false)
  const change = async (to: Language): Promise<void> => {
    const { drafts, attachments, attaching } = useStore.getState()
    if (attaching || Object.values(attachments).some((a) => a.length)) return toast('عندك مرفق ما أرسلته. أرسله أو شله، ثم غيّر اللغة.', 'error')
    setWorking(true)
    keepDrafts(drafts)
    try {
      await api.setLanguage(to)
    } catch (e) {
      toast(errorText(e), 'error')
      keepDrafts(null)
      setWorking(false)
    }
  }
  return { working, change }
}

export function LanguagePick() {
  const { working, change } = useChange()
  return (
    <div className="card-actions" role="group" aria-label="اللغة">
      {NAMES.map(([id, name]) => (
        <button key={id} lang={id} className={id === language ? 'btn btn-primary' : 'btn'} aria-pressed={id === language} disabled={working} onClick={() => id !== language && void change(id)}>
          {name}
        </button>
      ))}
    </div>
  )
}

/** في أول شاشة، قبل ما تربط أي حساب. */
export function OtherLanguage() {
  const { working, change } = useChange()
  const [id, name] = NAMES.find(([x]) => x !== language)!
  return (
    <button className="btn" lang={id} disabled={working} onClick={() => void change(id)}>
      <Languages size={16} strokeWidth={1.75} aria-hidden />
      {name}
    </button>
  )
}
