import { useEffect, useId, useMemo, useRef, useState, type FormEvent, type ReactNode } from 'react'
import { Check, Search, X } from 'lucide-react'
import { attachThread } from '../attach'
import { api, errorText, useStore, type Dialog, type ThreadSummary } from '../store'
import { toolLabel } from '../../shared/rules'
import type { Approval, ApprovalAnswer, Schedule, SearchHit } from '../../shared/types'
import { num, profileLabel, providerColor } from '../format'
import { AddAccount } from './AddAccount'
import { FilesPanel, WorkPanel } from './Work'

/* ───────── أساس النافذة المنبثقة ───────── */

function Modal({ title, onClose, children, wide }: { title: string; onClose: () => void; children: ReactNode; wide?: boolean }) {
  const panel = useRef<HTMLDivElement>(null)
  const titleId = useId()
  const close = useRef(onClose)
  close.current = onClose
  // التركيز اللي كان قبل فتح النافذة، يرجع له عند قفلها.
  const opener = useRef<HTMLElement | null>(null)
  if (opener.current === null && typeof document !== 'undefined') opener.current = document.activeElement as HTMLElement | null

  useEffect(() => {
    const el = panel.current
    // حقل الكتابة أولًا (autoFocus في React لا يضع خاصية في الصفحة). بدون حقول: «إلغاء»،
    // حتى لا يحذف Enter شيئًا بالغلط. وزر الإغلاق آخر خيار.
    if (el && !el.contains(document.activeElement)) {
      const actions = [...el.querySelectorAll<HTMLElement>('.modal-actions button:not([disabled])')]
      const target =
        el.querySelector<HTMLElement>('input:not([disabled]), select:not([disabled]), textarea:not([disabled])') ??
        actions[actions.length - 1] ??
        el.querySelector<HTMLElement>('button')
      target?.focus()
    }
    const onKey = (e: KeyboardEvent) => {
      // مخفية وراء سؤال الموافقة.
      if (!panel.current?.getClientRects().length) return
      if (e.key === 'Escape') {
        e.preventDefault()
        close.current()
      }
      // التركيز يبقى داخل النافذة.
      if (e.key === 'Tab' && panel.current) {
        const items = [...panel.current.querySelectorAll<HTMLElement>('button, input, select, textarea, [tabindex="0"]')].filter(
          (el) => !el.hasAttribute('disabled')
        )
        if (items.length === 0) return
        const firstEl = items[0]
        const lastEl = items[items.length - 1]
        if (e.shiftKey && document.activeElement === firstEl) {
          e.preventDefault()
          lastEl.focus()
        } else if (!e.shiftKey && document.activeElement === lastEl) {
          e.preventDefault()
          firstEl.focus()
        }
      }
    }
    window.addEventListener('keydown', onKey)
    return () => {
      window.removeEventListener('keydown', onKey)
      if (opener.current?.isConnected) opener.current.focus()
    }
  }, [])

  return (
    <div className="modal-backdrop anim-fade" onMouseDown={(e) => e.target === e.currentTarget && close.current()}>
      <div ref={panel} className={`modal anim-pop${wide ? ' modal-wide' : ''}`} role="dialog" aria-modal="true" aria-labelledby={titleId}>
        <div className="modal-head">
          <h2 id={titleId}>{title}</h2>
          <button className="icon-btn icon-btn-sm2" aria-label="إغلاق" onClick={onClose}>
            <X size={16} strokeWidth={1.75} aria-hidden />
          </button>
        </div>
        {children}
      </div>
    </div>
  )
}

export function Dialogs() {
  const dialog = useStore((s) => s.dialog)
  const setDialog = useStore((s) => s.setDialog)
  const close = useMemo(() => () => setDialog(null), [setDialog])
  const approval = useStore((s) => s.approvals[0])
  // الموافقة أولًا: الرد واقف ينتظرها. والنافذة اللي كانت مفتوحة ترجع بعدها مثل ما هي.
  return (
    <>
      {dialog && (
        <div hidden={!!approval}>
          <Current dialog={dialog} close={close} />
        </div>
      )}
      {approval && <ApprovalDialog key={approval.id} a={approval} />}
    </>
  )
}

function Current({ dialog, close }: { dialog: NonNullable<Dialog>; close: () => void }) {
  if (dialog.type === 'search') return <SearchDialog attach={dialog.attach} onClose={close} />
  if (dialog.type === 'merge') return <MergeDialog onClose={close} />
  if (dialog.type === 'account') {
    return (
      <Modal
        title="إضافة حساب"
        onClose={() => {
          void api.plans.cancel()
          close()
        }}
      >
        <AddAccount onDone={close} />
      </Modal>
    )
  }
  if (dialog.type === 'work') {
    return (
      <Modal title="المشروع" onClose={close}>
        <WorkPanel onDone={close} />
      </Modal>
    )
  }
  if (dialog.type === 'files') {
    return (
      <Modal title="ملفات المشروع" onClose={close}>
        <FilesPanel onDone={close} />
      </Modal>
    )
  }
  if (dialog.type === 'job') return <JobDialog onClose={close} />
  if (dialog.type === 'text') return <TextDialog {...dialog} onClose={close} />
  return <ConfirmDialog {...dialog} onClose={close} />
}

/* ───────── اسم أو تعليمات ───────── */

function TextDialog(props: {
  title: string
  label: string
  value: string
  confirmLabel: string
  multiline?: boolean
  max: number
  hint?: string
  action: (value: string) => Promise<void>
  onClose: () => void
}) {
  const toast = useStore((s) => s.toast)
  const [value, setValue] = useState(props.value)
  const [working, setWorking] = useState(false)
  const submit = async (e: FormEvent) => {
    e.preventDefault()
    setWorking(true)
    try {
      await props.action(value)
      props.onClose()
    } catch (err) {
      toast(errorText(err), 'error')
      setWorking(false)
    }
  }
  return (
    <Modal title={props.title} onClose={props.onClose}>
      <form className="text-dialog" onSubmit={submit}>
        <label className="form-row form-grow">
          <span>{props.label}</span>
          {props.multiline ? (
            <textarea className="field" rows={6} autoFocus maxLength={props.max} value={value} onChange={(e) => setValue(e.target.value)} />
          ) : (
            <input className="field" autoFocus maxLength={props.max} value={value} onChange={(e) => setValue(e.target.value)} onFocus={(e) => e.target.select()} />
          )}
        </label>
        {props.hint && <p className="modal-text">{props.hint}</p>}
        <div className="modal-actions">
          <button type="submit" className="btn btn-primary" disabled={working || (!props.multiline && !value.trim())}>
            {props.confirmLabel}
          </button>
          <button type="button" className="btn" onClick={props.onClose}>
            إلغاء
          </button>
        </div>
      </form>
    </Modal>
  )
}

/* ───────── موافقة على أداة ───────── */

function ApprovalDialog({ a }: { a: Approval }) {
  const toast = useStore((s) => s.toast)
  const profile = useStore((s) => s.profiles.find((p) => p.id === a.profileId))
  const [working, setWorking] = useState(false)
  const other = useStore((s) => !!a.threadId && s.activeThreadId !== a.threadId)
  const [title, setTitle] = useState('')
  useEffect(() => {
    if (other) void api.threads.get(a.threadId).then((d) => setTitle(d.thread.title), () => undefined)
  }, [other, a.threadId])
  const answer = async (value: ApprovalAnswer) => {
    setWorking(true)
    try {
      await api.approvals.answer(a.id, value)
    } catch (e) {
      toast(errorText(e), 'error')
    }
  }
  return (
    <Modal title="تسمح لهذه الأداة؟" onClose={() => void answer('deny')}>
      <p className="modal-text">
        {profile ? profileLabel(profile) : a.profileId === 'bridge' ? 'Claude Code في VS Code' : 'الحساب'} يبي يستخدم <bdi className="approval-tool">{toolLabel(a.tool)}</bdi> بهذي البيانات{other && <>، من محادثة ثانية{title && <>: «<bdi>{title}</bdi>»</>}</>}:
      </p>
      <pre className="approval-input" dir="auto" tabIndex={0}>
        {a.input.split('\n').map((l, i) => (
          <span key={i} className={l.startsWith('+ ') ? 'line-add' : l.startsWith('- ') ? 'line-del' : undefined}>
            {`${l}\n`}
          </span>
        ))}
      </pre>
      <div className="modal-actions">
        <button className="btn btn-primary" disabled={working} onClick={() => void answer('once')}>
          اسمح هذه المرة
        </button>
        {a.canFull && (
          <button className="btn" disabled={working} onClick={() => void answer('full')}>
            {other ? 'اسمح بكل أوامر تلك المحادثة ولا تسألني' : 'اسمح بكل الأوامر هنا ولا تسألني'}
          </button>
        )}
        {!a.once && (
          <button className="btn" disabled={working} onClick={() => void answer('always')}>
            اسمح دائمًا لهذه الأداة
          </button>
        )}
        <button className="btn" disabled={working} onClick={() => void answer('deny')}>
          ارفض
        </button>
      </div>
    </Modal>
  )
}

/* ───────── تأكيد ───────── */

/** alt: خيار ثانٍ غير الأول والإلغاء. */
function ConfirmDialog(props: { title: string; body: string; confirmLabel: string; danger?: boolean; action: () => Promise<void>; alt?: { label: string; action: () => Promise<void> }; onClose: () => void }) {
  const toast = useStore((s) => s.toast)
  const [working, setWorking] = useState(false)
  const cancel = () => {
    if (!working) props.onClose()
  }
  const run = async (action: () => Promise<void>) => {
    setWorking(true)
    try {
      await action()
      props.onClose()
    } catch (e) {
      toast(errorText(e), 'error')
      setWorking(false)
    }
  }
  return (
    <Modal title={props.title} onClose={cancel}>
      <p className="modal-text">{props.body}</p>
      <div className="modal-actions">
        <button
          className={`btn ${props.danger ? 'btn-danger' : 'btn-primary'}`}
          disabled={working}
          onClick={() => void run(props.action)}
        >
          {working ? 'لحظة…' : props.confirmLabel}
        </button>
        {props.alt && (
          <button className="btn" disabled={working} onClick={() => void run(props.alt!.action)}>
            {props.alt.label}
          </button>
        )}
        <button className="btn" onClick={cancel}>
          إلغاء
        </button>
      </div>
    </Modal>
  )
}

/* ───────── البحث (Ctrl+K) ───────── */

/** attach: تختار محادثة وتنرفق مع رسالتك بدل ما تنفتح. بدون كلمة بحث: آخر محادثاتك. */
function SearchDialog({ attach, onClose }: { attach?: boolean; onClose: () => void }) {
  const [q, setQ] = useState('')
  const [hits, setHits] = useState<SearchHit[]>([])
  const [index, setIndex] = useState(0)
  const [searched, setSearched] = useState(false)
  const openThread = useStore((s) => s.openThread)
  const groups = useStore((s) => s.groups)
  const current = useStore((s) => s.activeThreadId)

  useEffect(() => {
    const query = q.trim()
    if (!query) {
      const s = useStore.getState()
      const all = [...new Map([...s.pinned, ...Object.values(s.threads).flat()].map((t) => [t.id, t])).values()]
      setHits(
        attach
          ? all
              .filter((t) => t.id !== s.activeThreadId)
              .sort((a, b) => b.updatedAt - a.updatedAt)
              .slice(0, 12)
              .map((t) => ({ threadId: t.id, groupId: t.groupId, title: t.title, snippet: '' }))
          : []
      )
      setIndex(0)
      setSearched(false)
      return
    }
    let alive = true
    const t = setTimeout(() => {
      void api.threads.search(query).then(
        (h) => {
          if (!alive) return
          setHits(attach ? h.filter((x) => x.threadId !== current) : h)
          setIndex(0)
          setSearched(true)
        },
        () => alive && setHits([])
      )
    }, 150)
    return () => {
      alive = false
      clearTimeout(t)
    }
  }, [q, attach, current])

  const go = (hit: SearchHit | undefined) => {
    if (!hit) return
    onClose()
    void (attach ? attachThread(hit.threadId) : openThread(hit.threadId))
  }

  return (
    <Modal title={attach ? 'أرفق محادثة' : 'بحث في المحادثات'} onClose={onClose} wide>
      <div className="search-box">
        <Search size={16} strokeWidth={1.75} aria-hidden className="muted-icon" />
        <label htmlFor="search-q" className="sr-only">
          كلمة البحث
        </label>
        <input
          id="search-q"
          className="search-input"
          autoFocus
          placeholder="ابحث في العناوين والرسائل…"
          value={q}
          onChange={(e) => setQ(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'ArrowDown') {
              e.preventDefault()
              setIndex((i) => Math.min(hits.length - 1, i + 1))
            } else if (e.key === 'ArrowUp') {
              e.preventDefault()
              setIndex((i) => Math.max(0, i - 1))
            } else if (e.key === 'Enter') {
              e.preventDefault()
              go(hits[index])
            }
          }}
          role="combobox"
          aria-expanded={hits.length > 0}
          aria-controls="search-results"
          aria-activedescendant={hits[index] ? `hit-${index}` : undefined}
        />
      </div>
      <ul id="search-results" className="search-results" role="listbox" aria-label="النتائج">
        {hits.map((h, i) => (
          <li
            key={h.threadId}
            id={`hit-${i}`}
            role="option"
            aria-selected={i === index}
            className="search-hit"
            onMouseEnter={() => setIndex(i)}
            onClick={() => go(h)}
          >
            <span className="hit-title">{h.title}</span>
            <span className="hit-group">{groups.find((g) => g.id === h.groupId)?.name}</span>
            {h.snippet && <span className="hit-snippet" dir="auto">{h.snippet}</span>}
          </li>
        ))}
      </ul>
      {searched && hits.length === 0 && <p className="modal-text muted-text">ما لقيت شيئًا.</p>}
    </Modal>
  )
}

/* ───────── الدمج ───────── */

function MergeDialog({ onClose }: { onClose: () => void }) {
  const detail = useStore((s) => s.detail)
  const groups = useStore((s) => s.groups)
  const openThread = useStore((s) => s.openThread)
  const refreshLists = useStore((s) => s.refreshLists)
  const toast = useStore((s) => s.toast)
  const [q, setQ] = useState('')
  const [pool, setPool] = useState<{ id: string; title: string; groupId: string; authors?: ThreadSummary['authors'] }[]>([])
  const [picked, setPicked] = useState<string[]>([])
  const [working, setWorking] = useState(false)
  const current = detail?.thread

  // بدون بحث: أحدث محادثات كل مجموعة. مع البحث: نتائج البحث.
  useEffect(() => {
    let alive = true
    const query = q.trim()
    const t = setTimeout(async () => {
      try {
        if (query) {
          const hits = await api.threads.search(query)
          if (alive) setPool(hits.map((h) => ({ id: h.threadId, title: h.title, groupId: h.groupId })))
        } else {
          const lists = await Promise.all(groups.map((g) => api.threads.list(g.id, 0, 30)))
          if (alive) setPool(lists.flat().sort((a, b) => b.updatedAt - a.updatedAt))
        }
      } catch {
        if (alive) setPool([])
      }
    }, query ? 150 : 0)
    return () => {
      alive = false
      clearTimeout(t)
    }
  }, [q, groups])

  if (!current) return null
  const options = pool.filter((t) => t.id !== current.id)

  return (
    <Modal title="دمج المحادثات" onClose={onClose} wide>
      <p className="modal-text">
        «{current.title}» مع المحادثات التي تختارها، في محادثة جديدة واحدة بترتيب بدايتها. أي حساب يكمل منها يقرأها كلها. المحادثات
        الأصلية تبقى كما هي.
      </p>
      <div className="search-box">
        <Search size={16} strokeWidth={1.75} aria-hidden className="muted-icon" />
        <label htmlFor="merge-q" className="sr-only">
          ابحث عن محادثة
        </label>
        <input id="merge-q" className="search-input" autoFocus placeholder="ابحث عن محادثة…" value={q} onChange={(e) => setQ(e.target.value)} />
      </div>
      <ul className="pick-list" aria-label="المحادثات">
        {options.map((t) => {
          const on = picked.includes(t.id)
          return (
            <li key={t.id}>
              <button
                className="pick-item"
                role="checkbox"
                aria-checked={on}
                onClick={() => setPicked((p) => (on ? p.filter((x) => x !== t.id) : [...p, t.id]))}
              >
                <span className={`check${on ? ' check-on' : ''}`} aria-hidden="true">
                  {on && <Check size={12} strokeWidth={2.5} />}
                </span>
                <span className="pick-title">{t.title}</span>
                <span className="dots" aria-hidden="true">
                  {(t.authors ?? []).slice(0, 3).map((a) => (
                    <span key={a.key} className="dot dot-6" style={{ background: providerColor[a.provider] }} />
                  ))}
                </span>
                <span className="hit-group">{groups.find((g) => g.id === t.groupId)?.name}</span>
              </button>
            </li>
          )
        })}
      </ul>
      <div className="modal-actions">
        <button
          className="btn btn-primary"
          disabled={picked.length === 0 || working}
          onClick={async () => {
            setWorking(true)
            try {
              const merged = await api.threads.merge([current.id, ...picked])
              onClose()
              await refreshLists()
              await openThread(merged.id)
              toast(`دمجت ${num(picked.length + 1)} محادثات.`)
            } catch (e) {
              toast(errorText(e), 'error')
              setWorking(false)
            }
          }}
        >
          ادمج {picked.length > 0 ? `(${num(picked.length + 1)})` : ''}
        </button>
        <button className="btn" onClick={onClose}>
          إلغاء
        </button>
      </div>
    </Modal>
  )
}

/* ───────── مهمة مجدولة ───────── */

const DAYS = ['الأحد', 'الإثنين', 'الثلاثاء', 'الأربعاء', 'الخميس', 'الجمعة', 'السبت']

function JobDialog({ onClose }: { onClose: () => void }) {
  const profiles = useStore((s) => s.profiles)
  const groups = useStore((s) => s.groups)
  const toast = useStore((s) => s.toast)
  const [name, setName] = useState('')
  const [prompt, setPrompt] = useState('')
  const [profileId, setProfileId] = useState(profiles[0]?.id ?? '')
  const [groupId, setGroupId] = useState(groups[0]?.id ?? '')
  const [type, setType] = useState<'daily' | 'weekly'>('daily')
  const [day, setDay] = useState(0)
  const [time, setTime] = useState('07:00')
  const [working, setWorking] = useState(false)

  if (profiles.length === 0) {
    return (
      <Modal title="مهمة مجدولة" onClose={onClose}>
        <p className="modal-text">أضف حسابًا أولًا، ثم جدول مهامه.</p>
      </Modal>
    )
  }

  const submit = async () => {
    const schedule: Schedule = type === 'daily' ? { type, time } : { type, day, time }
    setWorking(true)
    try {
      const jobs = await api.jobs.create({ name, prompt, profileId, groupId, schedule })
      useStore.setState({ jobs })
      onClose()
    } catch (e) {
      toast(errorText(e), 'error')
      setWorking(false)
    }
  }

  return (
    <Modal title="مهمة مجدولة" onClose={onClose}>
      <form
        className="form"
        onSubmit={(e) => {
          e.preventDefault()
          void submit()
        }}
      >
        <label className="form-row">
          <span>اسم المهمة</span>
          <input className="field" autoFocus maxLength={80} value={name} onChange={(e) => setName(e.target.value)} placeholder="ملخص صباحي" />
        </label>
        <label className="form-row">
          <span>ماذا تفعل</span>
          <textarea className="field" rows={3} value={prompt} onChange={(e) => setPrompt(e.target.value)} placeholder="لخّص لي أهم ما في…" />
        </label>
        <div className="form-grid">
          <label className="form-row">
            <span>الحساب</span>
            <select className="select" value={profileId} onChange={(e) => setProfileId(e.target.value)}>
              {profiles.map((p) => (
                <option key={p.id} value={p.id}>
                  {profileLabel(p)}
                </option>
              ))}
            </select>
          </label>
          <label className="form-row">
            <span>المجموعة</span>
            <select className="select" value={groupId} onChange={(e) => setGroupId(e.target.value)}>
              {groups.map((g) => (
                <option key={g.id} value={g.id}>
                  {g.name}
                </option>
              ))}
            </select>
          </label>
          <label className="form-row">
            <span>التكرار</span>
            <select className="select" value={type} onChange={(e) => setType(e.target.value as 'daily' | 'weekly')}>
              <option value="daily">يوميًا</option>
              <option value="weekly">أسبوعيًا</option>
            </select>
          </label>
          {type === 'weekly' && (
            <label className="form-row">
              <span>اليوم</span>
              <select className="select" value={day} onChange={(e) => setDay(Number(e.target.value))}>
                {DAYS.map((d, i) => (
                  <option key={d} value={i}>
                    {d}
                  </option>
                ))}
              </select>
            </label>
          )}
          <label className="form-row">
            <span>الوقت</span>
            <input className="field" type="time" dir="ltr" value={time} onChange={(e) => setTime(e.target.value)} />
          </label>
        </div>
        <p className="form-hint">المهمة تشتغل والبرنامج مفتوح، وتكتب نتيجتها في محادثة باسمها داخل المجموعة.</p>
        <div className="modal-actions">
          <button type="submit" className="btn btn-primary" disabled={working}>
            أضف المهمة
          </button>
          <button type="button" className="btn" onClick={onClose}>
            إلغاء
          </button>
        </div>
      </form>
    </Modal>
  )
}

/* ───────── الإشعارات ───────── */

export function Toasts() {
  const toasts = useStore((s) => s.toasts)
  const dismiss = useStore((s) => s.dismissToast)
  return (
    <div className="toasts" role="status" aria-live="polite">
      {toasts.map((t) => (
        <div key={t.id} className={`toast anim-up${t.tone === 'error' ? ' toast-error' : ''}`}>
          <span>{t.text}</span>
          <button className="icon-btn icon-btn-sm2" aria-label="إخفاء" onClick={() => dismiss(t.id)}>
            <X size={14} strokeWidth={1.75} aria-hidden />
          </button>
        </div>
      ))}
    </div>
  )
}
