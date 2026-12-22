import { useEffect, useState } from 'react'
import { ExternalLink, Lock, Upload } from 'lucide-react'
import type { GithubStatus } from '../../shared/types'
import { num } from '../format'
import { api, errorText, useStore } from '../store'

// نسخة كود جسر على GitHub: وين هي، ومتى آخر رفع، وزر يرفع الجديد.

const ICON = { size: 16, strokeWidth: 1.75, 'aria-hidden': true } as const
const when = (at: number): string => new Intl.DateTimeFormat('ar-u-nu-arab-ca-gregory', { dateStyle: 'medium', timeStyle: 'short' }).format(at)

export function GithubCard() {
  const toast = useStore((s) => s.toast)
  const [status, setStatus] = useState<GithubStatus | null | undefined>(undefined)
  const [working, setWorking] = useState(false)
  useEffect(() => {
    let alive = true
    void api.github.status().then((s) => alive && setStatus(s), () => alive && setStatus(null))
    return () => {
      alive = false
    }
  }, [])

  if (status === undefined) return <p className="muted-text">أشيّك…</p>
  if (!status) return <p className="modal-text">مجلد جسر مو مربوط بمستودع على GitHub.</p>
  const fresh = status.changed === 0 && status.waiting === 0

  const push = async () => {
    setWorking(true)
    try {
      setStatus(await api.github.push())
      toast('رفعت آخر نسخة على GitHub.')
    } catch (e) {
      toast(errorText(e), 'error')
    }
    setWorking(false)
  }

  return (
    <>
      <div className="github-repo">
        <Lock {...ICON} className="teal-icon" />
        <bdi dir="ltr">{status.repo}</bdi>
      </div>
      {status.last && (
        <p className="modal-text">
          آخر رفع: {when(status.last.at)}، <bdi>{status.last.title}</bdi>
        </p>
      )}
      <p className="modal-text" role="status">
        {fresh ? 'كل شيء مرفوع.' : status.changed ? `ملفات متغيرة ما انرفعت: ${num(status.changed)}` : 'فيه تحديث محفوظ على جهازك وما انرفع.'}
      </p>
      <div className="card-actions">
        <button className="btn btn-primary" disabled={working || fresh} onClick={() => void push()}>
          <Upload {...ICON} />
          {working ? 'أرفع…' : 'ارفع آخر نسخة'}
        </button>
        <button className="btn" onClick={() => void api.openExternal(`https://github.com/${status.repo}`)}>
          <ExternalLink {...ICON} />
          افتحه في GitHub
        </button>
      </div>
    </>
  )
}
