import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type PointerEvent as ReactPointerEvent } from 'react'
import { ChevronLeft, ChevronRight, Crosshair, Download, Expand, LayoutGrid, Maximize2, Minimize2, Minus, Monitor, PanelLeft, Plus, Scan, Smartphone, X } from 'lucide-react'
import type { Design } from '../artifacts'
import { num } from '../format'
import { api, errorText, useStore } from '../store'
import { useDesigns, useSideWidth } from './Canvas'

// الصبورة: كل تصاميم المحادثة جنب بعض على مساحة داكنة، تقرّب وتبعّد وتحركها، وكل بطاقة حية تتفاعل معها.
// مكانها نص الشاشة جنب المحادثة، مثل شاشة التصميم، وتقدر تكبّرها على الشاشة كلها.

const ICON = { size: 16, strokeWidth: 1.75, 'aria-hidden': true } as const
const GAP = 120
const MIN_Z = 0.08
const MAX_Z = 2

type Device = 'desktop' | 'mobile' | 'free'
const SIZE: Record<Device, [number, number]> = { desktop: [1280, 800], mobile: [390, 844], free: [960, 720] }

interface Spot {
  x: number
  y: number
  device: Device
}

interface View {
  x: number
  y: number
  z: number
}

interface Saved {
  spots: Record<string, Spot>
  /** رتّبتها بيدك: ما نعيد ترتيبها. غير كذا تترتب لحالها حسب مساحة الصبورة. */
  moved: boolean
  view?: View
  /** مقاس الصبورة وقت ما انحفظ العرض: إذا تغيّر كثير نعرض الكل من جديد. */
  size?: [number, number]
}

const keyFor = (threadId: string): string => `jisr.board.${threadId}`

function load(threadId: string): Saved {
  try {
    const s = JSON.parse(localStorage.getItem(keyFor(threadId)) ?? '{}') as Partial<Saved>
    const spots = s.spots && typeof s.spots === 'object' ? s.spots : {}
    // محفوظة من نسخة أقدم: صف واحد يعني ما حركتها بيدك.
    return { spots, moved: s.moved ?? new Set(Object.values(spots).map((x) => x.y)).size > 1, view: s.view, size: s.size }
  } catch {
    return { spots: {}, moved: false }
  }
}

const clampZ = (z: number): number => Math.min(MAX_Z, Math.max(MIN_Z, z))
const sizeOf = (s: Spot): [number, number] => SIZE[s.device] ?? SIZE.desktop

const deviceFor = (d: Design): Device => (d.versions.at(-1)?.kind === 'svg' ? 'free' : 'desktop')
/** المساحة حول البطاقات على الشاشة: الشريط فوق، واسم كل بطاقة فوقها. */
const TOP = 124
const LABEL = 64

/** ترتيب تلقائي: صفوف من اليمين لليسار، بعدد أعمدة يخلي البطاقات أكبر ما يمكن في هذي المساحة. */
function auto(designs: Design[], spots: Record<string, Spot>, [w, h]: [number, number]): Record<string, Spot> {
  const cards = designs.map((d) => ({ key: d.key, device: spots[d.key]?.device ?? deviceFor(d) })).map((c) => ({ ...c, size: SIZE[c.device] ?? SIZE.desktop }))
  let best: { z: number; rows: (typeof cards)[] } | null = null
  for (let cols = 1; cols <= cards.length; cols++) {
    const rows: (typeof cards)[] = []
    for (let i = 0; i < cards.length; i += cols) rows.push(cards.slice(i, i + cols))
    const wide = Math.max(...rows.map((r) => r.reduce((n, c) => n + c.size[0], 0)))
    const high = rows.reduce((n, r) => n + Math.max(...r.map((c) => c.size[1])), 0)
    const z = Math.min(1, (w - 64 - (cols - 1) * 28) / wide, (h - TOP - 40 - (rows.length - 1) * LABEL) / high)
    if (!best || z > best.z) best = { z, rows }
  }
  const out: Record<string, Spot> = {}
  if (!best) return out
  const z = Math.max(MIN_Z, best.z)
  let y = 0
  for (const row of best.rows) {
    let x = 0
    for (const c of row) {
      x -= c.size[0]
      out[c.key] = { x, y, device: c.device }
      x -= 28 / z
    }
    y += Math.max(...row.map((c) => c.size[1])) + LABEL / z
  }
  return out
}

/** رتّبتها بيدك، وجت بطاقة جديدة: صف من اليمين لليسار، كل وحدة على يسار اللي قبلها. */
function place(designs: Design[], spots: Record<string, Spot>): Record<string, Spot> {
  const out = { ...spots }
  for (const d of designs) {
    if (out[d.key]) continue
    const placed = Object.values(out)
    const device = deviceFor(d)
    const [w] = SIZE[device]
    const left = placed.length ? Math.min(...placed.map((s) => s.x)) : GAP + w
    const top = placed.length ? Math.min(...placed.map((s) => s.y)) : 0
    out[d.key] = { x: left - GAP - w, y: top, device }
  }
  return out
}

/** يفتح الصبورة لحالها لما يجي رد فيه أكثر من تصميم، أو لما تكون الصبورة طريقتك في هذي المحادثة. */
export function Board() {
  const board = useStore((s) => s.board)
  const threadId = useStore((s) => s.detail?.thread.id)
  const designs = useDesigns()
  if (!board || board !== threadId || designs.length === 0) return null
  return <BoardView key={board} threadId={board} designs={designs} />
}

function BoardView({ threadId, designs }: { threadId: string; designs: Design[] }) {
  const openBoard = useStore((s) => s.openBoard)
  const openCanvas = useStore((s) => s.openCanvas)
  const setPicked = useStore((s) => s.setPicked)
  const toast = useStore((s) => s.toast)
  const title = useStore((s) => s.detail?.thread.title ?? '')
  const [saved, setSaved] = useState<Saved>(() => load(threadId))
  const [view, setView] = useState<View>(() => saved.view ?? { x: 0, y: 0, z: 0.5 })
  const [busy, setBusy] = useState(false)
  const [picking, setPicking] = useState<string | null>(null)
  const [at, setAt] = useState<Record<string, number | null>>({})
  const { width, dragging, grip } = useSideWidth()
  const [wide, setWide] = useState(false)
  const root = useRef<HTMLDivElement>(null)
  const frames = useRef(new Map<string, HTMLIFrameElement>())
  const viewRef = useRef(view)
  viewRef.current = view

  const [area, setArea] = useState<[number, number]>([640, 800])
  const spots = useMemo(() => (saved.moved ? place(designs, saved.spots) : auto(designs, saved.spots, area)), [designs, saved.spots, saved.moved, area])

  // يحفظ الأماكن الجديدة والعرض، عشان ترجع الصبورة مثل ما خليتها.
  const persist = useCallback(
    (next: Partial<Saved>) => {
      setSaved((s) => {
        const el = root.current
        const size: Saved['size'] = next.view && el ? [el.clientWidth, el.clientHeight] : s.size
        const merged = { spots: next.spots ?? s.spots, moved: next.moved ?? s.moved, view: next.view ?? s.view, size }
        localStorage.setItem(keyFor(threadId), JSON.stringify(merged))
        return merged
      })
    },
    [threadId]
  )

  const fit = useCallback(() => {
    const el = root.current
    const list = Object.entries(spots).filter(([k]) => designs.some((d) => d.key === k))
    if (!el || list.length === 0) return
    const minX = Math.min(...list.map(([, s]) => s.x))
    const minY = Math.min(...list.map(([, s]) => s.y))
    const maxX = Math.max(...list.map(([, s]) => s.x + sizeOf(s)[0]))
    const maxY = Math.max(...list.map(([, s]) => s.y + sizeOf(s)[1]))
    const vw = el.clientWidth
    const vh = el.clientHeight - TOP - 40
    const z = clampZ(Math.min(1, (vw - 64) / (maxX - minX), vh / (maxY - minY)))
    const next = { z, x: (vw - (maxX - minX) * z) / 2 - minX * z, y: TOP + (vh - (maxY - minY) * z) / 2 - minY * z }
    setView(next)
    persist({ view: next })
  }, [spots, designs, persist])

  // مقاس الصبورة: يتغير لما تكبّرها أو تسحب حدها أو تكبر النافذة.
  useLayoutEffect(() => {
    const el = root.current!
    const read = (): void => setArea((a) => (a[0] === el.clientWidth && a[1] === el.clientHeight ? a : [el.clientWidth, el.clientHeight]))
    read()
    const watch = new ResizeObserver(read)
    watch.observe(el)
    return () => watch.disconnect()
  }, [])

  // تصميم جديد أو مقاس جديد: كل البطاقات تبان. أول ما تنفتح بنفس المقاس ترجع مثل ما خليتها.
  const count = designs.length
  const first = useRef(true)
  useLayoutEffect(() => {
    const el = root.current!
    // المقاس الحقيقي ما وصل بعد: ننتظر الرسم الجاي.
    if (area[0] !== el.clientWidth || area[1] !== el.clientHeight) return
    const [w, h] = saved.size ?? [0, 0]
    const same = Math.abs(w - area[0]) < 24 && Math.abs(h - area[1]) < 24
    const keep = first.current && saved.view && same
    first.current = false
    if (!keep) fit()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [count, area])

  const zoomAt = (factor: number, cx: number, cy: number): void => {
    const v = viewRef.current
    const z = clampZ(v.z * factor)
    const next = { z, x: cx - ((cx - v.x) / v.z) * z, y: cy - ((cy - v.y) / v.z) * z }
    setView(next)
    persist({ view: next })
  }
  const zoomCenter = (factor: number): void => {
    const el = root.current!
    zoomAt(factor, el.clientWidth / 2, el.clientHeight / 2)
  }

  // العجلة تقرّب وتبعّد عند الماوس. داخل التصميم نفسه العجلة له هو.
  useEffect(() => {
    const el = root.current!
    const onWheel = (e: WheelEvent): void => {
      e.preventDefault()
      const r = el.getBoundingClientRect()
      if (e.shiftKey || (!e.ctrlKey && Math.abs(e.deltaX) > Math.abs(e.deltaY))) {
        const v = viewRef.current
        const next = { ...v, x: v.x - (e.shiftKey ? e.deltaY : e.deltaX), y: e.shiftKey ? v.y : v.y - e.deltaY }
        setView(next)
        persist({ view: next })
        return
      }
      zoomAt(Math.exp(-e.deltaY * (e.ctrlKey ? 0.01 : 0.0015)), e.clientX - r.left, e.clientY - r.top)
    }
    el.addEventListener('wheel', onWheel, { passive: false })
    return () => el.removeEventListener('wheel', onWheel)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  /** سحب عام: المساحة الفاضية تحرك الصبورة، ورأس البطاقة يحرك البطاقة. */
  const drag = (e: ReactPointerEvent, onMove: (dx: number, dy: number) => void, onEnd: () => void): void => {
    if (e.button !== 0 && e.button !== 1) return
    e.preventDefault()
    let lx = e.clientX
    let ly = e.clientY
    setBusy(true)
    const move = (ev: PointerEvent): void => {
      onMove(ev.clientX - lx, ev.clientY - ly)
      lx = ev.clientX
      ly = ev.clientY
    }
    const up = (): void => {
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', up)
      setBusy(false)
      onEnd()
    }
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', up)
  }

  const pan = (e: ReactPointerEvent<HTMLDivElement>): void => {
    if (e.target !== e.currentTarget && !(e.target as HTMLElement).classList.contains('board-world')) return
    // الاختصارات (+ و - و 0 والأسهم) تشتغل بعد ما تضغط على الصبورة. ما تسحب التركيز من كتابتك وهي تنفتح.
    root.current?.focus()
    drag(
      e,
      (dx, dy) => setView((v) => ({ ...v, x: v.x + dx, y: v.y + dy })),
      () => persist({ view: viewRef.current })
    )
  }

  const moveCard = (key: string) => (e: ReactPointerEvent<HTMLDivElement>) => {
    if ((e.target as HTMLElement).closest('button')) return
    let live = spots
    drag(
      e,
      (dx, dy) => {
        const z = viewRef.current.z
        const s = live[key]
        live = { ...live, [key]: { ...s, x: s.x + dx / z, y: s.y + dy / z } }
        setSaved((old) => ({ ...old, spots: live, moved: true }))
      },
      () => live !== spots && persist({ spots: live, moved: true })
    )
  }

  /** يقرّب على بطاقة وحدة لين تملى الشاشة. */
  const focusCard = (key: string): void => {
    const el = root.current
    const s = spots[key]
    if (!el || !s) return
    const [w, h] = sizeOf(s)
    const vw = el.clientWidth
    const vh = el.clientHeight - 64
    const z = clampZ(Math.min((vw - 80) / w, (vh - 120) / h))
    const next = { z, x: (vw - w * z) / 2 - s.x * z, y: 64 + 60 + (vh - 120 - h * z) / 2 - s.y * z }
    setView(next)
    persist({ view: next })
  }

  const save = async (d: Design, index: number): Promise<void> => {
    const v = d.versions[index]
    try {
      if (await api.preview.save(v.code, v.kind)) toast('انحفظ.')
    } catch (e) {
      toast(errorText(e), 'error')
    }
  }

  const setDevice = (key: string, device: Device): void => persist({ spots: { ...spots, [key]: { ...spots[key], device } }, moved: true })

  const refit = useRef(fit)
  refit.current = fit
  const arrange = (): void => {
    persist({ spots, moved: false })
    requestAnimationFrame(() => refit.current())
  }

  const close = (): void => openBoard(null)

  // «أشّر على جزء» من البطاقة: نقبل الرد من نافذة البطاقة نفسها بس.
  useEffect(() => {
    const onMessage = (e: MessageEvent): void => {
      const entry = [...frames.current.entries()].find(([, f]) => f.contentWindow === e.source)
      if (!entry) return
      const d = e.data as Record<string, unknown> | null
      if (!d || d['jisr'] !== 'picked') return
      setPicking(null)
      if (d['cancel']) return
      const design = designs.find((x) => x.key === entry[0])
      const str = (x: unknown, max: number): string => (typeof x === 'string' ? x.slice(0, max) : '')
      const selector = str(d['selector'], 300)
      if (!design || !selector) return
      const index = at[design.key] ?? design.versions.length - 1
      setPicked({ threadId, title: design.title, version: index + 1, selector, tag: str(d['tag'], 20), text: str(d['text'], 200), html: str(d['html'], 1500) })
      // تكتب طلبك جنبها، والنسخة الجديدة تطلع على الصبورة.
      setWide(false)
      requestAnimationFrame(() => document.getElementById('message')?.focus())
    }
    window.addEventListener('message', onMessage)
    return () => window.removeEventListener('message', onMessage)
  }, [designs, at, threadId, setPicked])

  const pick = (key: string): void => {
    const next = picking === key ? null : key
    for (const [k, f] of frames.current) if (k === picking || k === next) f.contentWindow?.postMessage({ jisr: 'pick', on: k === next }, '*')
    setPicking(next)
  }

  const keys = (e: ReactKeyboardEvent): void => {
    if ((e.target as HTMLElement).closest('input, textarea, select')) return
    const step = 80
    const v = viewRef.current
    const map: Record<string, () => void> = {
      Escape: () => (picking ? pick(picking) : wide ? setWide(false) : close()),
      '+': () => zoomCenter(1.2),
      '=': () => zoomCenter(1.2),
      '-': () => zoomCenter(1 / 1.2),
      '0': () => fit(),
      ArrowLeft: () => setView({ ...v, x: v.x + step }),
      ArrowRight: () => setView({ ...v, x: v.x - step }),
      ArrowUp: () => setView({ ...v, y: v.y + step }),
      ArrowDown: () => setView({ ...v, y: v.y - step })
    }
    const fn = map[e.key]
    if (!fn) return
    e.preventDefault()
    e.stopPropagation()
    fn()
  }

  return (
    <aside
      className={`board-side anim-slide${wide ? ' board-wide' : ''}${dragging ? ' canvas-dragging' : ''}`}
      style={wide ? undefined : { width }}
      aria-label="الصبورة"
    >
    {!wide && <div className="canvas-grip" role="separator" aria-orientation="vertical" aria-label="غيّر عرض الصبورة" onPointerDown={grip} />}
    <div
      ref={root}
      className={`board${busy ? ' board-busy' : ''}`}
      tabIndex={-1}
      onKeyDown={keys}
      onPointerDown={pan}
      style={{ backgroundPosition: `${view.x}px ${view.y}px`, backgroundSize: `${28 * view.z}px ${28 * view.z}px` }}
    >
      <div className="board-world" style={{ transform: `translate(${view.x}px, ${view.y}px) scale(${view.z})` }}>
        {designs.map((d) => (
          <CardBody
            key={d.key}
            design={d}
            spot={spots[d.key]}
            index={at[d.key] ?? null}
            onFrame={(f) => (f ? frames.current.set(d.key, f) : frames.current.delete(d.key))}
          />
        ))}
      </div>

      {designs.map((d) => {
        const s = spots[d.key]
        if (!s) return null
        const [w] = sizeOf(s)
        const index = at[d.key] ?? d.versions.length - 1
        const v = d.versions[Math.min(index, d.versions.length - 1)]
        return (
          <div
            key={d.key}
            className={`board-label${w * view.z < 330 ? ' board-tight' : ''}`}
            style={{ left: s.x * view.z + view.x, top: s.y * view.z + view.y - 44, width: Math.max(72, w * view.z) }}
            onPointerDown={moveCard(d.key)}
          >
            <strong dir="auto" title={d.title}>
              {d.title}
            </strong>
            <span className="board-more">
            {d.versions.length > 1 && (
              <span className="board-versions" role="group" aria-label={`نسخ ${d.title}`}>
                <button className="icon-btn icon-btn-sm" aria-label="النسخة السابقة" disabled={index === 0} onClick={() => setAt({ ...at, [d.key]: index - 1 })}>
                  <ChevronRight {...ICON} />
                </button>
                <span aria-live="polite">نسخة {num(index + 1)}</span>
                <button
                  className="icon-btn icon-btn-sm"
                  aria-label="النسخة اللي بعدها"
                  disabled={index === d.versions.length - 1}
                  onClick={() => setAt({ ...at, [d.key]: index + 1 === d.versions.length - 1 ? null : index + 1 })}
                >
                  <ChevronLeft {...ICON} />
                </button>
              </span>
            )}
            <span className="board-tools">
              <button className="icon-btn icon-btn-sm" aria-label={`مقاس كمبيوتر: ${d.title}`} aria-pressed={s.device === 'desktop'} title="كمبيوتر" onClick={() => setDevice(d.key, 'desktop')}>
                <Monitor {...ICON} />
              </button>
              <button className="icon-btn icon-btn-sm" aria-label={`مقاس جوال: ${d.title}`} aria-pressed={s.device === 'mobile'} title="جوال" onClick={() => setDevice(d.key, 'mobile')}>
                <Smartphone {...ICON} />
              </button>
              <button
                className="icon-btn icon-btn-sm"
                aria-label={`أشّر على جزء من ${d.title}`}
                aria-pressed={picking === d.key}
                title="أشّر على جزء"
                disabled={v.live}
                onClick={() => pick(d.key)}
              >
                <Crosshair {...ICON} />
              </button>
              <button className="icon-btn icon-btn-sm" aria-label={`كبّر ${d.title}`} title="كبّرها على الشاشة" onClick={() => focusCard(d.key)}>
                <Expand {...ICON} />
              </button>
              <button className="icon-btn icon-btn-sm" aria-label={`حمّل ${d.title}`} title="احفظها ملفًا" disabled={v.live} onClick={() => void save(d, Math.min(index, d.versions.length - 1))}>
                <Download {...ICON} />
              </button>
              <button
                className="icon-btn icon-btn-sm"
                aria-label={`افتح ${d.title} على الجنب`}
                title="افتحه على الجنب"
                onClick={() => {
                  openBoard(null)
                  openCanvas({ threadId, key: d.key, at: at[d.key] ?? null, ref: v.id })
                }}
              >
                <PanelLeft {...ICON} />
              </button>
            </span>
            </span>
          </div>
        )
      })}

      <div className="board-bar" role="toolbar" aria-label="أدوات الصبورة">
        <div className="board-name">
          <strong>الصبورة</strong>
          <span dir="auto">{title}</span>
          <span className="muted-text">· {num(designs.length)} تصميم</span>
        </div>
        <div className="board-zoom" role="group" aria-label="التقريب">
          <button className="icon-btn" aria-label="بعّد" title="بعّد (-)" onClick={() => zoomCenter(1 / 1.2)}>
            <Minus {...ICON} />
          </button>
          <span className="board-pct" aria-live="polite">
            {num(Math.round(view.z * 100))}٪
          </span>
          <button className="icon-btn" aria-label="قرّب" title="قرّب (+)" onClick={() => zoomCenter(1.2)}>
            <Plus {...ICON} />
          </button>
        </div>
        <div className="board-actions">
          <button className="icon-btn" aria-label="اعرض الكل" title="اعرض الكل (0)" onClick={fit}>
            <Scan {...ICON} />
          </button>
          <button className="icon-btn" aria-label="رتّب البطاقات" title="رتّب" onClick={arrange}>
            <LayoutGrid {...ICON} />
          </button>
          <button className="icon-btn" aria-label={wide ? 'صغّر الصبورة' : 'كبّر الصبورة'} title={wide ? 'رجّعها نص الشاشة' : 'على الشاشة كلها'} onClick={() => setWide((w) => !w)}>
            {wide ? <Minimize2 {...ICON} /> : <Maximize2 {...ICON} />}
          </button>
          <button className="icon-btn" aria-label="قفل الصبورة" title="قفل (Esc)" onClick={close}>
            <X {...ICON} />
          </button>
        </div>
      </div>

      {picking && <div className="board-hint">اضغط على أي جزء في «{designs.find((d) => d.key === picking)?.title}». Esc يلغي.</div>}
    </div>
    </aside>
  )
}

function CardBody({ design, spot, index, onFrame }: { design: Design; spot: Spot | undefined; index: number | null; onFrame: (f: HTMLIFrameElement | null) => void }) {
  const toast = useStore((s) => s.toast)
  const v = design.versions[index === null ? design.versions.length - 1 : Math.min(index, design.versions.length - 1)]
  const [url, setUrl] = useState('')
  const code = useRef<HTMLPreElement>(null)

  useEffect(() => {
    if (v.live) return
    let alive = true
    void api.preview.open(v.code).then(
      (u) => alive && setUrl(u),
      (e) => alive && toast(errorText(e), 'error')
    )
    return () => {
      alive = false
    }
  }, [v.code, v.live, toast])

  useEffect(() => {
    if (v.live && code.current) code.current.scrollTop = code.current.scrollHeight
  }, [v.code, v.live])

  if (!spot) return null
  const [w, h] = sizeOf(spot)
  return (
    <div className="board-card" data-key={design.key} style={{ left: spot.x, top: spot.y, width: w, height: h }}>
      {v.live ? (
        <pre ref={code} className="board-code" dir="ltr">
          {v.code}
        </pre>
      ) : url ? (
        <iframe ref={onFrame} src={url} sandbox="allow-scripts" title={`معاينة: ${design.title}`} referrerPolicy="no-referrer" />
      ) : (
        <div className="canvas-wait pulse">يجهّز المعاينة…</div>
      )}
      {v.live && <div className="board-live pulse">يكتب… {num(v.code.split('\n').length)} سطر</div>}
    </div>
  )
}
