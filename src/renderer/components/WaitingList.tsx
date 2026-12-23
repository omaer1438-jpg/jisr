import { Clock, X } from 'lucide-react'
import { ownWords } from '../../shared/attachments'
import type { WaitingMessage } from '../../shared/types'
import { useStore } from '../store'

const NONE: WaitingMessage[] = []

/** رسائل أرسلتها والحساب يشتغل، وما وصلت للحين. */
export function WaitingList() {
  const list = useStore((s) => (s.detail && s.detail.thread.id === s.activeThreadId ? s.detail.waiting : NONE))
  const busy = useStore((s) => !!s.busy[s.activeThreadId ?? ''])
  const unsend = useStore((s) => s.unsend)
  const sendWaiting = useStore((s) => s.sendWaiting)
  if (list.length === 0) return null
  return (
    <ul className="waiting" aria-label="رسائل تنتظر">
      {list.map((w, i) => {
        const { before, words } = ownWords(w.content)
        return (
          <li key={w.id} className="waiting-item">
            <Clock size={14} strokeWidth={1.75} aria-hidden />
            <span className="waiting-text" dir="auto">
              {words.trim() || 'مرفقات'}
            </span>
            <span className="muted-text">{!busy ? 'تنتظر' : w.live ? 'توصله وهو يشتغل' : w.team ? 'للفريق، أول ما يخلص' : before ? 'مع مرفقاتها، أول ما يخلص' : 'أول ما يخلص'}</span>
            {!busy && i === 0 && (
              <button className="btn btn-sm" onClick={() => void sendWaiting()}>
                أرسلها الآن
              </button>
            )}
            <button className="icon-btn icon-btn-sm2" aria-label="رجّع الرسالة للكتابة" title="رجّعها لمربع الكتابة" onClick={() => void unsend(w.id)}>
              <X size={14} strokeWidth={1.75} aria-hidden />
            </button>
          </li>
        )
      })}
    </ul>
  )
}
