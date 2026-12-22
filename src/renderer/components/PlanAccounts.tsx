import { useEffect, useState, type FormEvent } from 'react'
import { Copy, Link2, LogIn, RefreshCw } from 'lucide-react'
import { api, errorText, useStore } from '../store'
import type { PlanLimit, Profile, Provider } from '../../shared/types'
import { limitWord, pct, planName, profileLabel, providerColor, readAt, resetText, shownPct, windowName } from '../format'

// حسابات الاشتراك (Claude و ChatGPT): الربط، والاستخدام، وتسجيل الدخول من جديد.

const ICON = { size: 16, strokeWidth: 1.75, 'aria-hidden': true } as const

/** نافذة تسجيل الدخول مفتوحة في المتصفح: الرابط، والرمز إذا طلبته الصفحة. */
function Waiting({ provider, onCancel }: { provider: Provider; onCancel: () => void }) {
  const gpt = provider === 'openai'
  const toast = useStore((s) => s.toast)
  const [url, setUrl] = useState('')
  const [hint, setHint] = useState('')
  const [code, setCode] = useState('')

  useEffect(
    () =>
      api.onEvent((e) => {
        if (e.type !== 'planLogin') return
        if (e.url) setUrl(e.url)
        if (e.hint) setHint(e.hint)
      }),
    []
  )

  const sendCode = async (e: FormEvent) => {
    e.preventDefault()
    setHint('')
    try {
      await api.plans.submitCode(code)
      setCode('')
    } catch (err) {
      setHint(errorText(err))
    }
  }

  return (
    <form className="plan-wait" onSubmit={sendCode}>
      <p role="status" className="plan-wait-title">
        أنتظرك تسجّل الدخول في المتصفح…
      </p>
      {gpt ? (
        <p className="form-hint">
          صفحة الدخول من OpenAI نفسها، وجسر ما يشوف كلمة السر. ادخل بحساب ChatGPT اللي فيه اشتراكك ووافق، ثم ارجع هنا. مكتوب فيها Codex لأنه
          البرنامج الرسمي اللي يربط الاشتراك.
        </p>
      ) : (
        <>
          <p className="form-hint">
            صفحة الدخول من Anthropic نفسها، وجسر ما يشوف كلمة السر. تأكد أن المتصفح داخل بالحساب الذي تريد ربطه. لربط حساب ثانٍ: بدّل الحساب
            في claude.ai أولًا، أو انسخ الرابط وافتحه في نافذة خاصة.
          </p>
          <label className="form-row">
            <span>إذا أعطتك الصفحة رمزًا، الصقه هنا</span>
            <input className="field field-mono" dir="ltr" spellCheck={false} autoComplete="off" value={code} onChange={(e) => setCode(e.target.value)} />
          </label>
        </>
      )}
      {hint && (
        <p role="alert" className="plan-hint">
          {hint}
        </p>
      )}
      <div className="modal-actions">
        {!gpt && (
          <button type="submit" className="btn btn-primary" disabled={!code.trim()}>
            أرسل الرمز
          </button>
        )}
        <button
          type="button"
          className="btn"
          disabled={!url}
          onClick={async () => {
            try {
              await navigator.clipboard.writeText(url)
              toast('نسخت رابط الدخول.')
            } catch {
              toast('تعذّر نسخ الرابط.', 'error')
            }
          }}
        >
          <Copy {...ICON} />
          انسخ الرابط
        </button>
        <button type="button" className="btn" onClick={onCancel}>
          إلغاء
        </button>
      </div>
    </form>
  )
}

/** يشغّل تسجيل الدخول ويرجع true إذا اكتمل. */
type SignIn = { provider?: Provider; name?: string; id?: string }
function useSignIn(): { waiting: boolean; signIn: (input: SignIn) => Promise<boolean> } {
  const [waiting, setWaiting] = useState(false)
  const toast = useStore((s) => s.toast)
  const refreshProfiles = useStore((s) => s.refreshProfiles)
  const signIn = async (input: SignIn): Promise<boolean> => {
    setWaiting(true)
    try {
      const p = await api.plans.signIn(input)
      await refreshProfiles()
      toast(`ربطت ${profileLabel(p)}.`)
      return true
    } catch (e) {
      toast(errorText(e), 'error')
      return false
    } finally {
      setWaiting(false)
    }
  }
  return { waiting, signIn }
}

export function AddPlan({ provider }: { provider: Provider }) {
  const gpt = provider === 'openai'
  const [open, setOpen] = useState(false)
  const [name, setName] = useState('')
  const { waiting, signIn } = useSignIn()

  if (!open) {
    return (
      <button className="add-row" onClick={() => setOpen(true)}>
        <Link2 {...ICON} />
        {gpt ? 'اربط اشتراك ChatGPT (Plus أو Pro)' : 'اربط اشتراك Claude (Pro أو Max)'}
      </button>
    )
  }
  if (waiting) {
    return (
      <div className="add-form">
        <Waiting provider={provider} onCancel={() => void api.plans.cancel()} />
      </div>
    )
  }
  return (
    <form
      className="add-form plan-form"
      autoComplete="off"
      onSubmit={async (e) => {
        e.preventDefault()
        if (await signIn({ provider, name })) {
          setName('')
          setOpen(false)
        }
      }}
    >
      <label className="form-row">
        <span>اسم الحساب</span>
        <input className="field" autoFocus maxLength={40} placeholder={gpt ? 'شخصي، العمل…' : 'الأول، الثاني…'} value={name} onChange={(e) => setName(e.target.value)} />
      </label>
      <p className="form-hint">
        بدون مفتاح وبدون تكلفة زيادة: الردود تنحسب من {gpt ? 'حد Codex في اشتراكك' : 'حدود اشتراكك'}. جسر يشغّل برنامج{' '}
        {gpt ? 'Codex' : 'Claude Code'} الأصلي على جهازك، وتسجّل دخولك في صفحة {gpt ? 'OpenAI' : 'Anthropic'} الرسمية.
      </p>
      <div className="modal-actions">
        <button type="submit" className="btn btn-primary" disabled={!name.trim()}>
          <LogIn {...ICON} />
          سجّل الدخول
        </button>
        <button type="button" className="btn" onClick={() => setOpen(false)}>
          إلغاء
        </button>
      </div>
    </form>
  )
}

function Meter({ label, limit, p }: { label: string; limit: PlanLimit | null; p: Profile }) {
  const value = shownPct(p, limit)
  const reset = resetText(limit)
  return (
    <div className="meter">
      <div className="meter-text">
        <span>{label}</span>
        <span>{limit ? `${limitWord(p)} ${pct(value)}` : 'غير معروف'}</span>
      </div>
      <div
        className="meter-track"
        role="progressbar"
        aria-label={`${label}، ${limitWord(p)}`}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={limit ? Math.round(value) : undefined}
      >
        <span className="meter-fill" style={{ width: `${value}%`, background: providerColor[p.provider] }} />
      </div>
      <span className="muted-text">{reset}</span>
    </div>
  )
}

/** تحت اسم الحساب: الإيميل، والاستخدام، وزر الدخول إذا انتهى. */
export function PlanDetails({ p }: { p: Profile }) {
  const { waiting, signIn } = useSignIn()
  const [reading, setReading] = useState(false)
  const toast = useStore((s) => s.toast)
  const label = profileLabel(p)

  if (waiting) return <Waiting provider={p.provider} onCancel={() => void api.plans.cancel()} />
  // ChatGPT قد يعطي نافذة واحدة فقط: لا نعرض الثانية «غير معروف».
  const show = (l: PlanLimit | null | undefined): boolean => p.provider === 'anthropic' || !p.usage || !!l
  return (
    <div className="plan-details">
      <div className="plan-who">
        <bdi dir="ltr">{p.email}</bdi>
        {p.plan && <span className="badge">{planName(p.plan)}</span>}
        {p.hasKey && p.usage && <span className="muted-text">آخر قراءة {readAt(p.usage.at)}</span>}
        <button
          className="icon-btn icon-btn-sm2"
          aria-label={`تحديث استخدام ${label}`}
          title="تحديث الاستخدام"
          disabled={reading || !p.hasKey}
          onClick={async () => {
            setReading(true)
            try {
              await api.plans.refreshUsage(p.id)
            } catch (e) {
              toast(errorText(e), 'error')
            }
            setReading(false)
          }}
        >
          <RefreshCw size={14} strokeWidth={1.75} aria-hidden />
        </button>
      </div>
      {p.hasKey ? (
        <div className="meters">
          {show(p.usage?.session) && <Meter label={`نافذة ${windowName(p.usage?.session, '٥ ساعات')}`} limit={p.usage?.session ?? null} p={p} />}
          {show(p.usage?.week) && <Meter label={windowName(p.usage?.week, 'الأسبوع')} limit={p.usage?.week ?? null} p={p} />}
        </div>
      ) : (
        <button className="btn btn-sm btn-primary plan-again" onClick={() => void signIn({ id: p.id })}>
          سجّل الدخول من جديد
        </button>
      )}
    </div>
  )
}
