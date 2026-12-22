import { createContext, useContext, useState, type ReactNode } from 'react'
import { Code2, Download, LayoutTemplate } from 'lucide-react'
import { kindOf, locate, titleOf, type Design } from '../artifacts'
import { num } from '../format'
import { useDesigns } from './Canvas'
import { api, errorText, useStore } from '../store'

// الصور والفيديوهات اللي ولّدها جسر، ومعاينة التصاميم داخل المحادثة.

export const MEDIA = /^jisr-media:\/\/m\/([0-9a-f-]{36}\.(?:png|jpg|webp|mp4))$/

async function attempt(fn: () => Promise<boolean>): Promise<void> {
  const { toast } = useStore.getState()
  try {
    if (await fn()) toast('انحفظ.')
  } catch (e) {
    toast(errorText(e), 'error')
  }
}

export function MediaView({ src, about }: { src: string; about: string }) {
  const name = MEDIA.exec(src)?.[1]
  const [lost, setLost] = useState(false)
  if (!name || lost) return <span className="muted-text">[ما انفتح الملف: {about}]</span>
  return (
    <span className="media">
      {name.endsWith('.mp4') ? (
        <video src={src} controls preload="metadata" aria-label={about} onError={() => setLost(true)} />
      ) : (
        <img src={src} alt={about} loading="lazy" decoding="async" onError={() => setLost(true)} />
      )}
      <button className="btn btn-sm" onClick={() => void attempt(() => api.media.save(name))}>
        <Download size={14} strokeWidth={1.75} aria-hidden />
        احفظ نسخة
      </button>
    </span>
  )
}

/** الرد ينكتب الآن: الكود ناقص. */
export const Live = createContext(false)
/** رقم الرد اللي فيه الكود: يربط البطاقة بنسختها في الشاشة الجانبية. */
export const ReplyId = createContext('')

/**
 * كود HTML أو SVG يصير بطاقة تصميم، مثل Claude: تفتح الشاشة الجانبية على نسخته، والكود مطوي تحتها.
 */
export function CodeBlock({ lang, code, children }: { lang: string; code: string; children: ReactNode }) {
  const live = useContext(Live)
  const replyId = useContext(ReplyId)
  const on = useStore((s) => s.extras?.on.preview)
  const threadId = useStore((s) => s.detail?.thread.id)
  const canvas = useStore((s) => s.canvas)
  const openCanvas = useStore((s) => s.openCanvas)
  const designs = useDesigns()
  const [showCode, setShowCode] = useState(false)
  const kind = kindOf(lang, code)
  if (!on || !kind) return <pre dir="ltr">{children}</pre>
  // الرد وهو ينكتب: آخر نسخة. بعدها: النسخة اللي بنفس الكود.
  const spot = replyId ? (locate(designs, replyId, code) ?? (live ? lastOf(designs, replyId) : null)) : null
  const title = spot?.design.title ?? titleOf(code, kind)
  const open = canvas && spot && (canvas.key === spot.design.key || spot.design.versions.some((x) => x.id === canvas.ref)) && (canvas.at ?? spot.design.versions.length - 1) === spot.index
  const lines = code.split('\n').length
  return (
    <div className={`design-card${open ? ' design-card-open' : ''}`}>
      <button
        className="design-card-main"
        disabled={!spot || !threadId}
        aria-pressed={!!open}
        onClick={() => {
          if (!spot || !threadId) return
          if (open) openCanvas(null, replyId)
          else openCanvas({ threadId, key: spot.design.key, at: spot.index === spot.design.versions.length - 1 ? null : spot.index, ref: spot.design.versions[spot.index].id }, null)
        }}
      >
        <span className="design-card-icon" aria-hidden="true">
          <LayoutTemplate size={18} strokeWidth={1.75} />
        </span>
        <span className="design-card-text">
          <strong dir="auto">{title}</strong>
          <span className="muted-text">
            {live ? `يكتب… ${num(lines)} سطر` : `${kind === 'svg' ? 'رسمة' : 'تصميم'}${spot && spot.design.versions.length > 1 ? ` · نسخة ${num(spot.index + 1)}` : ''} · ${open ? 'مفتوح على الجنب' : 'اضغط تفتحه'}`}
          </span>
        </span>
      </button>
      {!live && (
        <button className="btn btn-sm" aria-expanded={showCode} onClick={() => setShowCode((x) => !x)}>
          <Code2 size={14} strokeWidth={1.75} aria-hidden />
          {showCode ? 'اخفِ الكود' : 'الكود'}
        </button>
      )}
      {showCode && <pre dir="ltr">{children}</pre>}
    </div>
  )
}

function lastOf(designs: Design[], messageId: string): { design: Design; index: number } | null {
  for (const design of designs) {
    for (let index = design.versions.length - 1; index >= 0; index--) {
      const v = design.versions[index]
      if (v.messageId === messageId && v.live) return { design, index }
    }
  }
  return null
}
