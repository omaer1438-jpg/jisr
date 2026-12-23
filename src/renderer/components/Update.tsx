import { useEffect, useState } from 'react'
import { Download, ExternalLink } from 'lucide-react'
import { api, errorText, useStore } from '../store'

// رقم نسختك، وزر يفتح تحميل آخر نسخة في متصفحك. جسر نفسه ما يتصل بـ GitHub.

const ICON = { size: 16, strokeWidth: 1.75, 'aria-hidden': true } as const
const REPO = 'https://github.com/omaer1438-jpg/jisr'

export function UpdateCard() {
  const toast = useStore((s) => s.toast)
  const [version, setVersion] = useState('')
  useEffect(() => void api.version().then(setVersion, () => undefined), [])
  const open = (path: string) => void api.openExternal(REPO + path).catch((e: unknown) => toast(errorText(e), 'error'))

  return (
    <>
      <p className="own-version">
        نسختك الحالية: <bdi dir="ltr">{version}</bdi>
      </p>
      <p className="modal-text">ينزل ملف Jisr-Setup.exe في متصفحك. اقفل جسر، ثم افتح الملف. محادثاتك وحساباتك تبقى.</p>
      <div className="card-actions">
        <button className="btn btn-primary" onClick={() => open('/releases/latest/download/Jisr-Setup.exe')}>
          <Download {...ICON} />
          حمّل آخر نسخة
        </button>
        <button className="btn" onClick={() => open('/releases/latest')}>
          <ExternalLink {...ICON} />
          وش الجديد؟
        </button>
      </div>
    </>
  )
}
