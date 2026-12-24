import { useEffect, useState, type FormEvent } from 'react'
import { Copy, Link2, LogIn, Plug, RefreshCw } from 'lucide-react'
import { api, errorText, useStore } from '../store'
import type { PlanLimit, PlanReady, Profile, Provider } from '../../shared/types'
import { limitWord, pct, planName, profileLabel, providerColor, readAt, resetText, shownPct, windowName } from '../format'

// الحسابات بتسجيل الدخول: الربط، والاستخدام، والدخول من جديد. كل واحد عبر برنامجه الرسمي.

interface Words {
  /** زر الربط في الإعدادات. */
  link: string
  /** قبل الدخول: كيف ينحسب، ووش يشغّل جسر. */
  about: string
  /** والصفحة مفتوحة في المتصفح. */
  page: string
  /** الصفحة تعطيك رمزًا تلصقه: نص الخانة. */
  code?: string
  /** البرنامج الرسمي اللي يثبّته جسر إذا ناقص. */
  program: string
  /** الإضافة في VS Code اللي نقدر نستخدم دخولها. */
  extension?: string
  usage: boolean
}

const WORDS: Record<Provider, Words> = {
  anthropic: {
    link: 'اربط اشتراك Claude (Pro أو Max)',
    about: 'بدون مفتاح وبدون تكلفة زيادة: الردود تنحسب من حدود اشتراكك. جسر يشغّل برنامج Claude Code الأصلي على جهازك، وتسجّل دخولك في صفحة Anthropic الرسمية.',
    page: 'صفحة الدخول من Anthropic نفسها، وجسر ما يشوف كلمة السر. تأكد أن المتصفح داخل بالحساب الذي تريد ربطه. لربط حساب ثانٍ: بدّل الحساب في claude.ai أولًا، أو انسخ الرابط وافتحه في نافذة خاصة.',
    code: 'إذا أعطتك الصفحة رمزًا، الصقه هنا',
    program: 'Claude Code من Anthropic (حوالي ٣١٥ م.ب)',
    extension: 'Claude Code',
    usage: true
  },
  openai: {
    link: 'اربط اشتراك ChatGPT (Plus أو Pro)',
    about: 'بدون مفتاح وبدون تكلفة زيادة: الردود تنحسب من حد Codex في اشتراكك. جسر يشغّل برنامج Codex الأصلي على جهازك، وتسجّل دخولك في صفحة OpenAI الرسمية.',
    page: 'صفحة الدخول من OpenAI نفسها، وجسر ما يشوف كلمة السر. ادخل بحساب ChatGPT اللي فيه اشتراكك ووافق، ثم ارجع هنا. مكتوب فيها Codex لأنه البرنامج الرسمي اللي يربط الاشتراك.',
    program: 'Codex من OpenAI (حوالي ٢٠٠ م.ب)',
    extension: 'ChatGPT',
    usage: true
  },
  google: {
    link: 'اربط حساب Gemini (بحساب Google)',
    about:
      'بدون مفتاح: تسجّل دخولك بحساب Google، والردود تنحسب من حد حسابك في Antigravity. لازم يكون عمرك ١٨ أو أكثر. Google ممكن تراجع محادثاتك لتحسين خدمتها إلا إذا وقّفتها من إعدادات حسابك. ينربط حساب واحد بهذه الطريقة، والباقي بمفتاح.',
    page: 'صفحة الدخول من Google نفسها، وجسر ما يشوف كلمة السر. مكتوب فيها Antigravity لأنه برنامج Google الرسمي اللي يربط الحساب. بعد ما توافق تعطيك رمزًا: انسخه والصقه هنا.',
    code: 'الرمز من صفحة Google',
    program: 'Antigravity من Google (حوالي ٣٢٠ م.ب)',
    usage: false
  },
  meta: {
    link: 'اربط حساب Muse (بحساب Meta)',
    about:
      'بدون مفتاح: تسجّل دخولك بحساب Meta، والردود تنحسب من اشتراكك في Muse Code. يحتاج اشتراكًا مدفوعًا من Meta، وما لقيت تأكيدًا أنه متاح في السعودية. يرد على المحادثة، وما يستخدم أدوات جسر (الملفات والسبورة). بالمفتاح يستخدمها.',
    page: 'صفحة الدخول من Meta نفسها، وجسر ما يشوف كلمة السر. مكتوب فيها Muse Code لأنه برنامج Meta الرسمي. وافق فيها ثم ارجع هنا.',
    program: 'Muse Code من Meta (حوالي ٤١٠ م.ب)',
    usage: false
  }
}

const ICON = { size: 16, strokeWidth: 1.75, 'aria-hidden': true } as const

/** نافذة تسجيل الدخول مفتوحة في المتصفح: الرابط، والرمز إذا طلبته الصفحة. */
function Waiting({ provider, own = false, onCancel }: { provider: Provider; own?: boolean; onCancel: () => void }) {
  const words = WORDS[provider]
  const toast = useStore((s) => s.toast)
  const [url, setUrl] = useState('')
  const [match, setMatch] = useState('')
  const [progress, setProgress] = useState('')
  const [hint, setHint] = useState('')
  const [code, setCode] = useState('')

  useEffect(
    () =>
      api.onEvent((e) => {
        if (e.type !== 'planLogin') return
        if (e.url) setUrl(e.url)
        if (e.hint) setHint(e.hint)
        if (e.code) setMatch(e.code)
        if (e.progress !== undefined) setProgress(e.progress)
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

  if (progress || own) {
    return (
      <div className="plan-wait">
        <p role="status" className="plan-wait-title">
          {progress || 'أتأكد من دخولك في VS Code…'}
        </p>
        <div className="modal-actions">
          <button type="button" className="btn" onClick={onCancel}>
            إلغاء
          </button>
        </div>
      </div>
    )
  }
  return (
    <form className="plan-wait" onSubmit={sendCode}>
      <p role="status" className="plan-wait-title">
        أنتظرك تسجّل الدخول في المتصفح…
      </p>
      <p className="form-hint">{words.page}</p>
      {match && (
        <p className="plan-match">
          تأكد أن الرمز في الصفحة هو <bdi dir="ltr">{match}</bdi>
        </p>
      )}
      {words.code && (
        <label className="form-row">
          <span>{words.code}</span>
          <input className="field field-mono" dir="ltr" spellCheck={false} autoComplete="off" value={code} onChange={(e) => setCode(e.target.value)} />
        </label>
      )}
      {hint && (
        <p role="alert" className="plan-hint">
          {hint}
        </p>
      )}
      <div className="modal-actions">
        {words.code && (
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
type SignIn = { provider?: Provider; name?: string; id?: string; install?: boolean; own?: boolean }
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

/** start: مفتوح مباشرة باسم جاهز، من نافذة «إضافة حساب». */
export function AddPlan({ provider, start, onClose }: { provider: Provider; start?: string; onClose?: () => void }) {
  const words = WORDS[provider]
  const [open, setOpen] = useState(start !== undefined)
  const [info, setInfo] = useState<PlanReady | null>(null)
  const ready = info?.program !== false
  const [name, setName] = useState(start ?? '')
  const [own, setOwn] = useState(false)
  const { waiting, signIn } = useSignIn()
  const link = async (byOwn: boolean): Promise<void> => {
    setOwn(byOwn)
    if (!(await signIn({ provider, name, install: !ready, own: byOwn }))) return
    if (onClose) return onClose()
    setName('')
    setOpen(false)
  }

  useEffect(() => {
    if (open && !waiting) void api.plans.ready(provider).then(setInfo, () => setInfo({ program: true, own: false }))
  }, [open, waiting, provider])

  if (!open) {
    return (
      <button className="add-row" onClick={() => setOpen(true)}>
        <Link2 {...ICON} />
        {words.link}
      </button>
    )
  }
  if (waiting) {
    return (
      <div className="add-form">
        <Waiting provider={provider} own={own} onCancel={() => void api.plans.cancel()} />
      </div>
    )
  }
  return (
    <form
      className="add-form plan-form"
      autoComplete="off"
      onSubmit={(e) => {
        e.preventDefault()
        void link(false)
      }}
    >
      <label className="form-row">
        <span>اسم الحساب</span>
        <input className="field" autoFocus maxLength={40} placeholder={provider === 'anthropic' ? 'الأول، الثاني…' : 'شخصي، العمل…'} value={name} onChange={(e) => setName(e.target.value)} />
      </label>
      {info?.own && (
        <div className="own-link">
          <button type="button" className="btn btn-primary" onClick={() => void link(true)}>
            <Plug {...ICON} />
            اربط الحساب اللي في VS Code
          </button>
          <p className="form-hint">يستخدم دخولك الموجود في إضافة {words.extension}، بدون دخول جديد. دخولك وإعداداتك في VS Code ما تتغير.</p>
        </div>
      )}
      <p className="form-hint">{info?.own ? `أو سجّل دخول حساب ثاني. ${words.about}` : words.about}</p>
      {!ready && <p className="form-hint">أول مرة بس: جسر ينزّل ويثبّت البرنامج الرسمي {words.program}، ثم يفتح لك صفحة الدخول.</p>}
      <div className="modal-actions">
        <button type="submit" className={info?.own ? 'btn' : 'btn btn-primary'} disabled={!name.trim() || !info}>
          <LogIn {...ICON} />
          {ready ? 'سجّل الدخول' : 'ثبّت البرنامج وسجّل الدخول'}
        </button>
        <button type="button" className="btn" onClick={() => (onClose ? onClose() : setOpen(false))}>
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
  const [ready, setReady] = useState(true)
  useEffect(() => {
    if (!p.hasKey && !waiting) void api.plans.ready(p.provider).then((r) => setReady(r.program), () => undefined)
  }, [p.hasKey, p.provider, waiting])
  const [reading, setReading] = useState(false)
  const toast = useStore((s) => s.toast)
  const label = profileLabel(p)

  if (waiting) return <Waiting provider={p.provider} own={p.own} onCancel={() => void api.plans.cancel()} />
  // ChatGPT قد يعطي نافذة واحدة فقط: لا نعرض الثانية «غير معروف».
  const { usage } = WORDS[p.provider]
  const show = (l: PlanLimit | null | undefined): boolean => p.provider === 'anthropic' || !p.usage || !!l
  return (
    <div className="plan-details">
      <div className="plan-who">
        {p.email ? <bdi dir="ltr">{p.email}</bdi> : <span>بتسجيل الدخول</span>}
        {p.plan && <span className="badge">{planName(p.plan)}</span>}
        {p.own && <span className="badge">من VS Code</span>}
        {p.hasKey && p.usage && <span className="muted-text">آخر قراءة {readAt(p.usage.at)}</span>}
        {!usage && p.hasKey && <span className="muted-text">نسبة الاستخدام ما يعطيها البرنامج، تشوفها في حسابك</span>}
        {usage && <button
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
        </button>}
      </div>
      {p.hasKey ? usage && (
        <div className="meters">
          {show(p.usage?.session) && <Meter label={`نافذة ${windowName(p.usage?.session, '٥ ساعات')}`} limit={p.usage?.session ?? null} p={p} />}
          {show(p.usage?.week) && <Meter label={windowName(p.usage?.week, 'الأسبوع')} limit={p.usage?.week ?? null} p={p} />}
        </div>
      ) : (
        <button className="btn btn-sm btn-primary plan-again" onClick={() => void signIn({ id: p.id, install: !ready })}>
          {!ready ? `ثبّت ${WORDS[p.provider].program} وسجّل الدخول` : p.own ? 'سجّلت دخولي في VS Code، تأكد الآن' : 'سجّل الدخول من جديد'}
        </button>
      )}
    </div>
  )
}
