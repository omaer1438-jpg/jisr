import { memo, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { ArrowLeftRight, Copy, Download, KeyRound, Pencil, RefreshCw } from 'lucide-react'
import { api, errorText, ownWords, useStore, type Message, type Profile } from '../store'
import { takeOvers } from '../../shared/rules'
import { LANES } from '../../shared/team'
import { authorColor, authorLabel, num, profileLabel } from '../format'
import { OtherLanguage } from './LanguagePick'
import { UserText } from './RichText'
import { Markdown } from './Markdown'
import { Wordmark } from './Logo'
import { DuoView } from './DuoView'
import { Writing } from './Writing'
import { FilesButton } from './Work'

/** لوحة المحادثة: عمود في الوسط أقصاه 720px. */
export function Pane() {
  const mode = useStore((s) => s.mode)
  const detail = useStore((s) => s.detail)
  const scroller = useRef<HTMLDivElement>(null)
  const stick = useRef(true)
  const threadId = detail?.thread.id
  const messages = detail?.messages
  const last = messages?.[messages.length - 1]
  const signature = `${threadId}|${mode}|${messages?.length ?? 0}|${last?.content.length ?? 0}|${last?.status}|${detail?.runs.length ?? 0}`

  // عند فتح محادثة: إلى آخرها. وأثناء البث: يتبع الرد ما دمت في الأسفل.
  useLayoutEffect(() => {
    stick.current = true
  }, [threadId, mode])

  useLayoutEffect(() => {
    const el = scroller.current
    if (el && stick.current) el.scrollTop = el.scrollHeight
  }, [signature])

  return (
    <div
      className="pane"
      ref={scroller}
      onScroll={(e) => {
        const el = e.currentTarget
        stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80
      }}
    >
      {mode === 'duo' ? (
        <DuoView key={threadId ?? 'none'} />
      ) : messages && messages.length > 0 ? (
        <Timeline key={threadId} list={messages} />
      ) : (
        <EmptyState key={threadId ?? 'none'} />
      )}
    </div>
  )
}

function SwitchLine({ children, delay }: { children: ReactNode; delay: string }) {
  return (
    <div className="switch-line anim-fade" role="separator" style={{ animationDelay: delay }}>
      <span className="switch-text">
        <ArrowLeftRight size={14} strokeWidth={1.75} aria-hidden />
        {children}
      </span>
    </div>
  )
}

function Timeline({ list }: { list: Message[] }) {
  const profiles = useStore((s) => s.profiles)
  // العناصر الموجودة عند فتح المحادثة تدخل متتابعة؛ الجديدة تدخل فورًا.
  const [initialCount] = useState(list.length)
  const byId = (id: string | null) => (id ? profiles.find((p) => p.id === id) : undefined)
  const out: ReactNode[] = []
  let lastTarget: string | null = null

  list.forEach((m, i) => {
    const delay = i < initialCount ? `${Math.min(i, 8) * 0.08}s` : '0s'
    if (m.role === 'note') {
      out.push(
        <SwitchLine key={m.id} delay={delay}>
          من محادثة: {m.content}
        </SwitchLine>
      )
      return
    }
    if (m.role === 'user') {
      const target = byId(m.profileId)
      if (!m.runId && m.profileId && lastTarget && m.profileId !== lastTarget && target) {
        out.push(
          <SwitchLine key={`${m.id}-switch`} delay={delay}>
            تابعت على {profileLabel(target)} — السياق كامل
          </SwitchLine>
        )
      }
      if (!m.runId && m.profileId) lastTarget = m.profileId
      out.push(
        <Mine key={m.id} m={m} delay={delay} last={i >= list.length - 2} />
      )
      return
    }
    if (m.handoffFrom) {
      const from = byId(m.handoffFrom)
      out.push(
        <SwitchLine key={`${m.id}-handoff`} delay={delay}>
          توقف {from ? profileLabel(from) : 'الحساب'}، فأكمل {authorLabel(m, profiles)} — السياق كامل
        </SwitchLine>
      )
    }
    out.push(<Reply key={m.id} m={m} delay={delay} isLast={i === list.length - 1} />)
  })

  return (
    <div className="thread" role="log" aria-live="polite" aria-relevant="additions">
      {out}
    </div>
  )
}

/** رسالتك، ومعها النسخ والتعديل لما تمر عليها. */
const Mine = memo(function Mine({ m, delay, last }: { m: Message; delay: string; last: boolean }) {
  const busy = useStore((s) => !!s.busy[m.threadId])
  const editMessage = useStore((s) => s.editMessage)
  const { before, words } = ownWords(m.content)
  const [draft, setDraft] = useState<string | null>(null)
  const [sending, setSending] = useState(false)
  const box = useRef<HTMLTextAreaElement>(null)
  const editing = draft !== null

  useEffect(() => {
    if (!editing) return
    box.current?.focus()
    box.current?.setSelectionRange(box.current.value.length, box.current.value.length)
  }, [editing])

  useLayoutEffect(() => {
    const el = box.current
    if (!el) return
    el.style.height = 'auto'
    el.style.height = `${Math.min(el.scrollHeight, 320)}px`
  }, [draft])

  const save = (): void => {
    if (draft === null || busy || sending || (!draft.trim() && !before)) return
    // المربع يبقى بكلامك لين ينجح الإرسال: وقتها تنحذف الرسالة القديمة ومعها المربع.
    setSending(true)
    void editMessage(m, before, draft).finally(() => setSending(false))
  }

  if (editing) {
    return (
      <div className="msg-edit">
        {before && <UserText text={before} />}
        <textarea
          ref={box}
          aria-label="عدّل رسالتك"
          dir="auto"
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Escape') setDraft(null)
            else if (e.key === 'Enter' && !e.shiftKey && !e.altKey && !e.nativeEvent.isComposing) {
              e.preventDefault()
              save()
            }
          }}
        />
        <div className="msg-edit-row">
          {!last && <span className="meta-note">كل اللي بعد هذي الرسالة ينحذف، ويجيك رد جديد.</span>}
          <button className="btn btn-sm" onClick={() => setDraft(null)}>
            إلغاء
          </button>
          <button className="btn btn-sm btn-primary" disabled={busy || sending || (!draft.trim() && !before)} onClick={save}>
            أرسل
          </button>
        </div>
      </div>
    )
  }
  return (
    <div className="mine">
      <div className="msg-user anim-up" style={{ animationDelay: delay }}>
        {m.runId && <span className="msg-tag">للفريق</span>}
        <UserText text={m.content} />
      </div>
      <div className="mine-tools">
        <CopyButton text={words || m.content} what="رسالتك" />
        {!m.runId && !busy && (
          <button className="icon-btn icon-btn-sm2" aria-label="تعديل رسالتك" title="عدّلها وأرسلها من جديد" onClick={() => setDraft(words)}>
            <Pencil size={14} strokeWidth={1.75} aria-hidden />
          </button>
        )}
      </div>
    </div>
  )
})

/** memo: رد واحد ينكتب، والباقي ما ينحسب معه. */
const Reply = memo(function Reply({ m, delay, isLast }: { m: Message; delay: string; isLast: boolean }) {
  const profiles = useStore((s) => s.profiles)
  const label = authorLabel(m, profiles)
  const failed = m.status === 'error' || m.status === 'waiting'
  const busy = useStore((s) => isLast && !!s.busy[m.threadId])
  const retry = useStore((s) => s.retry)
  const self = profiles.find((p) => p.id === m.profileId)
  // آخر رد في محادثة لها مشروع: التنزيل قدامك على طول.
  const built = useStore((s) => isLast && !busy && m.status === 'done' && s.detail?.thread.id === m.threadId && s.detail.work.ready)
  // اسم دوره في الفريق، مو رقمه.
  const role = useStore((s) => (m.runId ? (s.detail?.runs.find((r) => r.id === m.runId)?.members[LANES.indexOf(m.lane ?? 'a')]?.role ?? 'الفريق') : ''))

  return (
    <article className="reply anim-up" style={{ animationDelay: delay }} aria-label={`رد ${label}`}>
      <div className="reply-meta">
        <span className="dot dot-8" style={{ background: authorColor(m) }} aria-hidden="true" />
        {label}
        {m.auto && <span className="badge">تلقائي</span>}
        {m.runId && m.round && <span className="meta-note">{role} · الجولة {num(m.round)}</span>}
        {m.status === 'done' && m.content && <CopyButton text={m.content} what="الرد" />}
        {isLast && !busy && !m.runId && self && (m.status === 'done' || m.status === 'stopped') && (
          <button className="icon-btn icon-btn-sm2 copy-btn again-btn" aria-label="رد ثاني" title="خله يرد من جديد" onClick={() => void retry(self.id, m.id)}>
            <RefreshCw size={14} strokeWidth={1.75} aria-hidden />
          </button>
        )}
      </div>
      {failed ? (
        <FailedCard m={m} isLast={isLast} />
      ) : (
        <div className="reply-body">
          {m.status === 'streaming' && !m.content ? (
            <Writing id={m.id} />
          ) : (
            <>
              <Markdown text={m.content} live={m.status === 'streaming'} id={m.id} />
              {m.status === 'streaming' && <span className="pulse caret" aria-hidden="true">…</span>}
              {m.status === 'stopped' && <span className="meta-note">أوقفته قبل أن يكمل.</span>}
              {m.status === 'done' && m.error && <span className="meta-note">{m.error}</span>}
              {built && <FilesButton className="btn btn-sm out-btn" />}
            </>
          )}
        </div>
      )}
    </article>
  )
})

function CopyButton({ text, what }: { text: string; what: 'الرد' | 'رسالتك' }) {
  const toast = useStore((s) => s.toast)
  return (
    <button
      className="icon-btn icon-btn-sm2 copy-btn"
      aria-label={`نسخ ${what}`}
      title="نسخ"
      onClick={() =>
        void navigator.clipboard.writeText(text).then(
          () => toast(`نسخت ${what}.`),
          () => toast('تعذّر النسخ.', 'error')
        )
      }
    >
      <Copy size={14} strokeWidth={1.75} aria-hidden />
    </button>
  )
}

/** بطاقة متقطعة: الحساب توقف أو رفض. معها خيارات الإكمال. */
function FailedCard({ m, isLast }: { m: Message; isLast: boolean }) {
  const profiles = useStore((s) => s.profiles)
  const routes = useStore((s) => s.routes)
  const jobs = useStore((s) => s.jobs)
  const busy = useStore((s) => s.busy[m.threadId])
  const retry = useStore((s) => s.retry)
  const continueOn = useStore((s) => s.continueOn)
  const toast = useStore((s) => s.toast)
  const refreshJobs = useStore((s) => s.refreshJobs)
  const self = profiles.find((p) => p.id === m.profileId)
  const route = routes.find((r) => r.from === m.profileId)
  const next = useStore((s) => (s.detail?.thread.id === m.threadId ? s.detail.work.next : null))
  // حسابه انحذف؟ الباقين يقدرون يكملون.
  const others = takeOvers(self ?? { id: '', provider: m.provider ?? 'anthropic', kind: 'plan' }, profiles, next ?? route?.to ?? null, m.handoffFrom)
  // اشتراك ومفتاح بنفس الاسم: نفرّق بينهم، المفتاح يصرف رصيد.
  const nameOf = (p: Profile) => `${profileLabel(p)}${others.some((x) => x.id !== p.id && profileLabel(x) === profileLabel(p)) ? (p.kind === 'api' ? ' (مفتاح)' : ' (اشتراك)') : ''}`
  const job = jobs.find((j) => j.kind === 'resume' && j.threadId === m.threadId)
  const showActions = isLast && !busy && !m.runId

  return (
    <div className="failed-card" role="status">
      <p>{m.error ?? 'توقف الرد.'}</p>
      {m.content && <div className="failed-partial">{m.content}</div>}
      {showActions && (
        <div className="card-actions">
          {m.status === 'waiting' && job ? (
            <button
              className="btn btn-sm"
              onClick={async () => {
                try {
                  await api.jobs.remove(job.id)
                  await refreshJobs()
                } catch (e) {
                  toast(errorText(e), 'error')
                }
              }}
            >
              ألغِ الانتظار
            </button>
          ) : (
            self && (
              <button className="btn btn-sm" onClick={() => void retry(self.id)}>
                أعد المحاولة
              </button>
            )
          )}
          {others.map((p, i) => (
            <button key={p.id} className={i === 0 ? 'btn btn-sm btn-primary' : 'btn btn-sm'} onClick={() => void continueOn(p.id)}>
              أكمل على {nameOf(p)}
            </button>
          ))}
        </div>
      )}
    </div>
  )
}

function EmptyState() {
  const profiles = useStore((s) => s.profiles)
  const setView = useStore((s) => s.setView)
  const toast = useStore((s) => s.toast)

  return (
    <div className="empty">
      <Wordmark width={120} />
      <p className="empty-text anim-fade" style={{ animationDelay: '.3s' }}>
        كل حساباتك، محادثة واحدة. اكتب رسالتك، أو اذكر حسابًا بـ <bdi dir="ltr">@</bdi>.
      </p>
      {profiles.length === 0 && (
        <div className="empty-actions anim-fade" style={{ animationDelay: '.45s' }}>
          <button className="btn btn-primary" onClick={() => setView('settings', 'accounts')}>
            <KeyRound size={16} strokeWidth={1.75} aria-hidden />
            اربط حساباتك
          </button>
          <button
            className="btn"
            onClick={async () => {
              try {
                await api.imports.pickFile()
              } catch (e) {
                toast(errorText(e), 'error')
              }
            }}
          >
            <Download size={16} strokeWidth={1.75} aria-hidden />
            استورد محادثاتك القديمة
          </button>
          <OtherLanguage />
        </div>
      )}
    </div>
  )
}
