import { useEffect, useState, type FormEvent } from 'react'
import { ChevronLeft, ChevronRight, Plus } from 'lucide-react'
import type { Profile, Provider } from '../../shared/types'
import { profileLabel, providerColor, providerName } from '../format'
import { api, errorText, useStore } from '../store'
import { AddPlan } from './PlanAccounts'

// إضافة حساب: من الشاشة الرئيسية (نافذة) ومن الإعدادات.

/** اسم جاهز ما هو مستخدم، عشان ما توقفك خانة الاسم. */
function freeName(profiles: Profile[], provider: Provider): string {
  const used = new Set(profiles.filter((p) => p.provider === provider).map((p) => p.name))
  return ['شخصي', 'الثاني', 'الثالث', 'الرابع', 'الخامس'].find((n) => !used.has(n)) ?? `حساب ${profiles.length + 1}`
}

const KEY_PAGES: Record<Provider, string> = {
  anthropic: 'https://console.anthropic.com/settings/keys',
  openai: 'https://platform.openai.com/api-keys',
  google: 'https://aistudio.google.com/apikey',
  meta: 'https://dev.meta.ai/'
}

/** بأسمائها، عشان ما تضيع داخل القائمة. */
const BY_KEY: [Provider, string][] = [
  ['google', 'أضف Gemini (مفتاح من Google)'],
  ['meta', 'أضف Muse (مفتاح من Meta)']
]

/** نموذج المفتاح. preset: مفتوح مباشرة لمزوّد اخترته من نافذة الإضافة. */
export function AddProfile({ first = false, preset, onClose }: { first?: boolean; preset?: Provider; onClose?: () => void }) {
  const profiles = useStore((s) => s.profiles)
  const [open, setOpen] = useState(first || !!preset)
  const [provider, setProvider] = useState<Provider>(preset ?? 'anthropic')
  const [name, setName] = useState(preset ? freeName(profiles, preset) : '')
  const [key, setKey] = useState('')
  const [working, setWorking] = useState(false)
  const toast = useStore((s) => s.toast)
  const refreshProfiles = useStore((s) => s.refreshProfiles)

  useEffect(() => setOpen((o) => o || first), [first])

  const submit = async (e: FormEvent) => {
    e.preventDefault()
    setWorking(true)
    try {
      const p = await api.profiles.add({ provider, name, apiKey: key })
      setKey('')
      setName('')
      setOpen(false)
      await refreshProfiles()
      toast(`أضفت ${profileLabel(p)}. النموذج: ${p.model}`)
      return onClose?.()
    } catch (err) {
      toast(errorText(err), 'error')
    }
    setWorking(false)
  }

  if (!open) {
    return (
      <>
        {BY_KEY.map(([id, label]) => (
          <button
            key={id}
            className="add-row"
            onClick={() => {
              setProvider(id)
              setName((n) => n || freeName(profiles, id))
              setOpen(true)
            }}
          >
            <span className="add-dot" aria-hidden="true">
              <span className="dot dot-8" style={{ background: providerColor[id] }} />
            </span>
            {label}
          </button>
        ))}
        <button className="add-row" onClick={() => setOpen(true)}>
          <Plus size={16} strokeWidth={1.75} aria-hidden />
          إضافة حساب بمفتاح API
        </button>
      </>
    )
  }

  return (
    <form className="add-form" onSubmit={submit} autoComplete="off">
      <div className="form-grid">
        {!preset && (
          <label className="form-row">
            <span>المزوّد</span>
            <select className="select" value={provider} onChange={(e) => setProvider(e.target.value as Provider)}>
              <option value="anthropic">Claude (Anthropic)</option>
              <option value="openai">ChatGPT (OpenAI)</option>
              <option value="google">Gemini (Google)</option>
              <option value="meta">Muse (Meta)</option>
            </select>
          </label>
        )}
        <label className="form-row">
          <span>اسم الحساب</span>
          <input className="field" maxLength={40} placeholder="العمل، شخصي…" value={name} onChange={(e) => setName(e.target.value)} />
        </label>
      </div>
      <label className="form-row">
        <span>مفتاح API</span>
        <input
          className="field field-mono"
          type="password"
          autoFocus={!!preset}
          dir="ltr"
          spellCheck={false}
          autoComplete="off"
          placeholder={provider === 'anthropic' ? 'sk-ant-…' : provider === 'google' ? 'AIza…' : provider === 'meta' ? 'LLM_…' : 'sk-…'}
          value={key}
          onChange={(e) => setKey(e.target.value)}
        />
      </label>
      <p className="form-hint">
        يتحقق جسر من المفتاح بطلب قائمة النماذج فقط، ثم يحفظه مشفّرًا في سلسلة مفاتيح Windows. لا يظهر مرة ثانية ولا يُرسل إلا لـ{' '}
        {providerName[provider]}. مفاتيح API تُحاسب حسب الاستخدام، منفصلة عن اشتراك Pro أو Plus.{' '}
        <button type="button" className="link-btn" onClick={() => void api.openExternal(KEY_PAGES[provider])}>
          من أين أجيب المفتاح؟
        </button>
      </p>
      <div className="modal-actions">
        <button type="submit" className="btn btn-primary" disabled={working || !key.trim() || !name.trim()}>
          {working ? 'أتحقق…' : 'تحقق وأضف'}
        </button>
        {!first && (
          <button type="button" className="btn" onClick={() => (onClose ? onClose() : setOpen(false))}>
            إلغاء
          </button>
        )}
      </div>
    </form>
  )
}

const CHOICES: { provider: Provider; hint: string }[] = [
  { provider: 'anthropic', hint: 'باشتراكك Pro أو Max، أو بمفتاح' },
  { provider: 'openai', hint: 'باشتراكك Plus أو Pro، أو بمفتاح' },
  { provider: 'google', hint: 'بحساب Google، أو بمفتاح' },
  { provider: 'meta', hint: 'بحساب Meta، أو بمفتاح' }
]

/** داخل نافذة «إضافة حساب»: اختر المزوّد، ثم سجّل دخولك أو الصق المفتاح. */
export function AddAccount({ onDone }: { onDone: () => void }) {
  const profiles = useStore((s) => s.profiles)
  const [pick, setPick] = useState<Provider | null>(null)
  const [byKey, setByKey] = useState(false)
  const choice = CHOICES.find((c) => c.provider === pick)

  if (!choice) {
    return (
      <div className="account-choices">
        {CHOICES.map((c) => {
          const have = profiles.filter((p) => p.provider === c.provider).length
          return (
            <button
              key={c.provider}
              className="account-choice"
              onClick={() => {
                setByKey(false)
                setPick(c.provider)
              }}
            >
              <span className="dot dot-8" style={{ background: providerColor[c.provider] }} aria-hidden="true" />
              <span className="account-choice-text">
                <span className="switch-label">{providerName[c.provider]}</span>
                <span className="switch-hint">{have ? `${c.hint}. عندك الآن: ${have.toLocaleString('ar-u-nu-arab')}` : c.hint}</span>
              </span>
              <ChevronLeft size={16} strokeWidth={1.75} aria-hidden />
            </button>
          )
        })}
      </div>
    )
  }

  const back = (): void => {
    void api.plans.cancel()
    setPick(null)
  }
  return (
    <div className="account-step">
      <button className="link-btn account-back" onClick={back}>
        <ChevronRight size={16} strokeWidth={1.75} aria-hidden />
        كل الحسابات
      </button>
      {byKey ? (
        <AddProfile key="key" preset={choice.provider} onClose={onDone} />
      ) : (
        <AddPlan provider={choice.provider} start={freeName(profiles, choice.provider)} onClose={onDone} />
      )}
      <button
        className="link-btn"
        onClick={() => {
          void api.plans.cancel()
          setByKey(!byKey)
        }}
      >
        {byKey ? 'أبي أسجّل دخولي بحسابي' : 'عندي مفتاح API بدل تسجيل الدخول'}
      </button>
    </div>
  )
}
