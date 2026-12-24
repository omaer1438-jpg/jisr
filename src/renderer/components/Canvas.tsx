import { useEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react'
import { ChevronLeft, ChevronRight, Code2, Copy, Crosshair, Download, Eye, LayoutDashboard, Maximize2, Minimize2, RotateCw, X } from 'lucide-react'
import { designsIn, type Design } from '../artifacts'
import { num, providerName } from '../format'
import { rtl } from '../lang'
import { api, errorText, useStore } from '../store'

// الشاشة الجانبية للتصاميم، مثل Claude: معاينة حية تتفاعل معها، نسخ كل تعديل، والكود، و«أشّر على جزء».

const ICON = { size: 15, strokeWidth: 1.75, 'aria-hidden': true } as const
const WIDTH_KEY = 'jisr.canvasWidth'
const MIN = 340

const savedWidth = (): number => {
  const n = Number(localStorage.getItem(WIDTH_KEY))
  return Number.isFinite(n) && n >= MIN ? n : Math.round(window.innerWidth * 0.45)
}

/** عرض الشاشة الجانبية وحدّها اللي ينسحب: نفس العرض للتصميم وللصبورة. */
export function useSideWidth(): { width: number; dragging: boolean; grip: (e: ReactPointerEvent<HTMLDivElement>) => void } {
  const [width, setWidth] = useState(savedWidth)
  const [dragging, setDragging] = useState(false)
  const grip = (e: ReactPointerEvent<HTMLDivElement>): void => {
    e.preventDefault()
    e.stopPropagation()
    // الشاشة على اليسار في الواجهة العربية: سحب الحد لليمين يكبرها. وفي الإنجليزي بالعكس.
    // من العرض الظاهر فعلًا: النافذة الصغيرة تقصّه عن المحفوظ.
    const startX = e.clientX
    const startW = Math.round(e.currentTarget.parentElement?.getBoundingClientRect().width ?? width)
    let last = startW
    // وقت السحب التصميم ما يستلم الماوس، وإلا يبلع الحركة.
    setDragging(true)
    const move = (ev: PointerEvent): void => {
      last = Math.max(MIN, Math.min(window.innerWidth - 420, startW + (rtl ? ev.clientX - startX : startX - ev.clientX)))
      setWidth(last)
    }
    const up = (): void => {
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', up)
      setDragging(false)
      localStorage.setItem(WIDTH_KEY, String(last))
    }
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', up)
  }
  return { width, dragging, grip }
}

/** التصاميم في المحادثة المفتوحة. */
export function useDesigns(): Design[] {
  const messages = useStore((s) => s.detail?.messages)
  const on = useStore((s) => s.extras?.on.preview)
  return useMemo(() => (on && messages ? designsIn(messages) : []), [messages, on])
}

/**
 * أول ما يبدأ رد بتصميم جديد، الشاشة تنفتح عليه لحالها، إلا إذا قفلتها أنت لنفس الرد.
 * رد فيه أكثر من تصميم (شاشات تطبيق أو خيارات)، أو محادثة شغلك فيها على الصبورة: تنفتح الصبورة.
 */
export function useAutoCanvas(): void {
  const designs = useDesigns()
  const threadId = useStore((s) => s.detail?.thread.id)
  const seen = useRef<Set<string> | null>(null)
  const thread = useRef<string | undefined>(undefined)
  useEffect(() => {
    const ids = designs.flatMap((d) => d.versions.map((v) => v.id))
    // أول مرة نشوف المحادثة: القديم ما يفتح شيء.
    if (thread.current !== threadId || !seen.current) {
      thread.current = threadId
      seen.current = new Set(ids)
      return
    }
    const fresh = designs.flatMap((d) => d.versions.filter((v) => !seen.current!.has(v.id)).map((v) => ({ d, v })))
    for (const id of ids) seen.current.add(id)
    const last = fresh.at(-1)
    if (!last || !threadId) return
    const s = useStore.getState()
    if (s.canvasDismissed === last.v.messageId) return
    if (s.board === threadId) return
    const inReply = new Set(designs.filter((d) => d.versions.some((v) => v.messageId === last.v.messageId)).map((d) => d.key))
    if (s.boardFor === threadId || inReply.size > 1) {
      s.openBoard(threadId)
      return
    }
    s.openCanvas({ threadId, key: last.d.key, at: null, ref: last.v.id })
  }, [designs, threadId])
}

export function Canvas() {
  const canvas = useStore((s) => s.canvas)
  const designs = useDesigns()
  const design = canvas ? (designs.find((d) => d.key === canvas.key) ?? designs.find((d) => d.versions.some((v) => v.id === canvas.ref))) : undefined
  if (!canvas || !design) return null
  return <Panel design={design} at={canvas.at} threadId={canvas.threadId} others={designs.filter((d) => d !== design)} />
}

function Panel({ design, at, threadId, others }: { design: Design; at: number | null; threadId: string; others: Design[] }) {
  const openCanvas = useStore((s) => s.openCanvas)
  const openBoard = useStore((s) => s.openBoard)
  const setPicked = useStore((s) => s.setPicked)
  const toast = useStore((s) => s.toast)
  const index = at === null ? design.versions.length - 1 : Math.min(at, design.versions.length - 1)
  const v = design.versions[index]
  const [tab, setTab] = useState<'view' | 'code'>('view')
  const [url, setUrl] = useState('')
  const [reload, setReload] = useState(0)
  const [picking, setPicking] = useState(false)
  const [wide, setWide] = useState(false)
  const { width, dragging, grip } = useSideWidth()
  const frame = useRef<HTMLIFrameElement>(null)
  const code = useRef<HTMLPreElement>(null)
  const shown = v.live ? 'code' : tab

  // الصفحة المعزولة تنبني من الكود بعد ما يكمل.
  useEffect(() => {
    if (v.live) return
    let alive = true
    setUrl('')
    setPicking(false)
    void api.preview.open(v.code).then(
      (u) => alive && setUrl(u),
      (e) => alive && toast(errorText(e), 'error')
    )
    return () => {
      alive = false
    }
  }, [v.code, v.live, reload, toast])

  // الكود وهو ينكتب: يبقى آخره ظاهر.
  useEffect(() => {
    if (v.live && code.current) code.current.scrollTop = code.current.scrollHeight
  }, [v.code, v.live])

  // رد الصفحة لما تضغط على جزء منها. نقبل فقط من نافذتنا، ونقص الطول.
  useEffect(() => {
    const onMessage = (e: MessageEvent): void => {
      if (!frame.current || e.source !== frame.current.contentWindow) return
      const d = e.data as Record<string, unknown> | null
      if (!d || d['jisr'] !== 'picked') return
      setPicking(false)
      if (d['cancel']) return
      const str = (x: unknown, max: number): string => (typeof x === 'string' ? x.slice(0, max) : '')
      const selector = str(d['selector'], 300)
      if (!selector) return
      setPicked({ threadId, title: design.title, version: index + 1, selector, tag: str(d['tag'], 20), text: str(d['text'], 200), html: str(d['html'], 1500) })
      document.getElementById('message')?.focus()
    }
    window.addEventListener('message', onMessage)
    return () => window.removeEventListener('message', onMessage)
  }, [threadId, design.title, index, setPicked])

  // Esc يلغي التأشير، سواء كان التركيز في جسر أو داخل التصميم.
  useEffect(() => {
    if (!picking) return
    const onKey = (e: KeyboardEvent): void => {
      if (e.key !== 'Escape') return
      setPicking(false)
      frame.current?.contentWindow?.postMessage({ jisr: 'pick', on: false }, '*')
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [picking])

  const pick = (): void => {
    const next = !picking
    setPicking(next)
    frame.current?.contentWindow?.postMessage({ jisr: 'pick', on: next }, '*')
  }

  const go = (i: number): void => openCanvas({ threadId, key: design.key, at: i === design.versions.length - 1 ? null : i, ref: design.versions[i].id })
  const save = async (): Promise<void> => {
    try {
      if (await api.preview.save(v.code, v.kind)) toast('انحفظ.')
    } catch (e) {
      toast(errorText(e), 'error')
    }
  }

  return (
    <aside className={`canvas anim-slide${wide ? ' canvas-wide' : ''}${dragging ? ' canvas-dragging' : ''}`} style={wide ? undefined : { width }} aria-label={`التصميم: ${design.title}`}>
      {!wide && <div className="canvas-grip" role="separator" aria-orientation="vertical" aria-label="غيّر عرض الشاشة" onPointerDown={grip} />}
      <header className="canvas-head">
        <div className="canvas-title">
          <strong dir="auto">{design.title}</strong>
          {others.length > 0 && (
            <select
              className="select select-sm"
              aria-label="تصميم ثاني من نفس المحادثة"
              value=""
              onChange={(e) => e.target.value && openCanvas({ threadId, key: e.target.value, at: null })}
            >
              <option value="">تصاميم ثانية ({num(others.length)})</option>
              {others.map((d) => (
                <option key={d.key} value={d.key}>
                  {d.title}
                </option>
              ))}
            </select>
          )}
        </div>
        <div className="canvas-versions" role="group" aria-label="النسخ">
          <button className="icon-btn" aria-label="النسخة السابقة" disabled={index === 0} onClick={() => go(index - 1)}>
            <ChevronRight {...ICON} />
          </button>
          <span className="canvas-version" aria-live="polite">
            نسخة {num(index + 1)} من {num(design.versions.length)}
            {v.provider && <span className="muted-text"> · {providerName[v.provider]}</span>}
          </span>
          <button className="icon-btn" aria-label="النسخة اللي بعدها" disabled={index === design.versions.length - 1} onClick={() => go(index + 1)}>
            <ChevronLeft {...ICON} />
          </button>
        </div>
        <button className="btn btn-sm" title="كل تصاميم المحادثة جنب بعض" onClick={() => openBoard(threadId)}>
          <LayoutDashboard {...ICON} /> الصبورة
        </button>
        <button className="icon-btn" aria-label="قفل الشاشة" title="قفل" onClick={() => openCanvas(null, v.messageId)}>
          <X {...ICON} />
        </button>
      </header>

      <div className="canvas-bar">
        <div className="segmented" role="group" aria-label="العرض">
          <button aria-pressed={shown === 'view'} disabled={v.live} onClick={() => setTab('view')}>
            <Eye {...ICON} /> المعاينة
          </button>
          <button aria-pressed={shown === 'code'} onClick={() => setTab('code')}>
            <Code2 {...ICON} /> الكود
          </button>
        </div>
        <div className="canvas-actions">
          {shown === 'view' && (
            <>
              <button className="btn btn-sm" aria-pressed={picking} disabled={!url} onClick={pick} title="اضغط على أي جزء في التصميم، وبعدها قل وش تبي فيه">
                <Crosshair {...ICON} /> أشّر على جزء
              </button>
              <button className="icon-btn" aria-label="إعادة تشغيل التصميم" title="من البداية" disabled={!url} onClick={() => setReload((n) => n + 1)}>
                <RotateCw {...ICON} />
              </button>
            </>
          )}
          <button
            className="icon-btn"
            aria-label="انسخ الكود"
            title="انسخ الكود"
            onClick={() => void navigator.clipboard.writeText(v.code).then(() => toast('انتسخ الكود.'))}
          >
            <Copy {...ICON} />
          </button>
          <button className="icon-btn" aria-label="احفظه ملفًا" title="احفظه ملفًا" disabled={v.live} onClick={() => void save()}>
            <Download {...ICON} />
          </button>
          <button className="icon-btn" aria-label={wide ? 'صغّر الشاشة' : 'كبّر الشاشة'} title={wide ? 'صغّر' : 'كبّر'} onClick={() => setWide((w) => !w)}>
            {wide ? <Minimize2 {...ICON} /> : <Maximize2 {...ICON} />}
          </button>
        </div>
      </div>

      <div className="canvas-body">
        {shown === 'code' ? (
          <pre ref={code} className="canvas-code" dir="ltr" tabIndex={0} aria-label="كود التصميم">
            {v.code}
          </pre>
        ) : url ? (
          <iframe key={url} ref={frame} src={url} sandbox="allow-scripts" title={`معاينة: ${design.title}`} referrerPolicy="no-referrer" />
        ) : (
          <div className="canvas-wait pulse">يجهّز المعاينة…</div>
        )}
        {v.live && <div className="canvas-live pulse">يكتب التصميم… {num(v.code.split('\n').length)} سطر</div>}
        {picking && <div className="canvas-hint">اضغط على أي جزء في التصميم. Esc يلغي.</div>}
      </div>
    </aside>
  )
}
