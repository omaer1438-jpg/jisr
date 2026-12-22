import { useEffect, useState, type FormEvent, type ReactNode } from 'react'
import { ChevronRight, Lock, Plus, RefreshCw, Trash2, X } from 'lucide-react'
import { api, errorText, useStore, type SettingsTab } from '../store'
import type { Job, Profile, Provider, Settings } from '../../shared/types'
import { canTakeOver } from '../../shared/rules'
import { grouped, profileLabel, providerColor, providerName } from '../format'
import { AddPlan, PlanDetails } from './PlanAccounts'
import { ExtrasList } from './Extras'
import { GithubCard } from './Github'
import { PluginManager } from './PluginManager'
import { Toggle } from './Toggle'

/** صاحب البرنامج. نفس الاسم في LICENSE و package.json. */
const OWNER = 'Omar Al Olayan'

const TABS: [SettingsTab, string][] = [
  ['accounts', 'الحسابات والتحويل'],
  ['prompts', 'التعليمات الخفية'],
  ['schedule', 'الجدولة والتكملة'],
  ['plugins', 'الإضافات'],
  ['github', 'GitHub']
]

export function SettingsView() {
  const tab = useStore((s) => s.tab)
  const setView = useStore((s) => s.setView)
  const hosts = useStore((s) => s.hosts)
  const claudePlan = useStore((s) => s.profiles.some((p) => p.kind === 'plan' && p.provider === 'anthropic'))
  const gptPlan = useStore((s) => s.profiles.some((p) => p.kind === 'plan' && p.provider === 'openai'))

  return (
    <div className="settings">
      <aside className="settings-side" aria-label="أقسام الإعدادات">
        <button className="back-link" onClick={() => setView('main')}>
          <ChevronRight size={16} strokeWidth={1.75} aria-hidden />
          رجوع للمحادثات
        </button>
        <div className="settings-label">الإعدادات</div>
        {TABS.map(([id, label]) => (
          <button key={id} className="tab-btn" aria-pressed={tab === id} onClick={() => setView('settings', id)}>
            {label}
          </button>
        ))}
        <div className="local-box">
          <div className="local-title">
            <Lock size={16} strokeWidth={1.75} aria-hidden className="teal-icon" />
            محادثاتك محفوظة عندك
          </div>
          <p>
            الردود من حساباتك في Claude وChatGPT، والمحادثات والمفاتيح محفوظة على جهازك.{' '}
            {hosts.length > 0
              ? 'الاتصال الخارجي الوحيد هو للمزوّدات التي أضفتها:'
              : claudePlan || gptPlan
                ? ''
                : 'لا يوجد أي اتصال خارجي حتى تضيف حسابًا.'}
          </p>
          {hosts.length > 0 && (
            <div className="mono-list" dir="ltr">
              {hosts.map((h) => (
                <div key={h}>{h}</div>
              ))}
            </div>
          )}
          {claudePlan && <p>اشتراكات Claude يتصل بها برنامج Claude Code نفسه بخوادم Anthropic.</p>}
          {gptPlan && <p>اشتراك ChatGPT يتصل به برنامج Codex نفسه بخوادم OpenAI.</p>}
        </div>
        <p className="rights">
          جسر © 2026 <bdi>{OWNER}</bdi>
          <br />
          جميع الحقوق محفوظة
        </p>
      </aside>

      <main className="settings-main">
        <div className="settings-inner" key={tab}>
          {tab === 'accounts' && <AccountsSection />}
          {tab === 'prompts' && <PromptsSection />}
          {tab === 'schedule' && <ScheduleSection />}
          {tab === 'plugins' && <PluginsSection />}
          {tab === 'github' && (
            <div className="section">
              <SectionHead title="GitHub" hint="نسخة من برنامج جسر نفسه في مستودعك الخاص. محادثاتك ومفاتيحك ما تنرفع." />
              <Card delay={1} className="card-pad">
                <GithubCard />
              </Card>
            </div>
          )}
        </div>
      </main>
    </div>
  )
}

function SectionHead({ title, hint }: { title: string; hint: string }) {
  return (
    <div className="anim-up">
      <h1 className="settings-title">{title}</h1>
      <div className="settings-hint">{hint}</div>
    </div>
  )
}

function Card({ children, delay, className = '' }: { children: ReactNode; delay: number; className?: string }) {
  return (
    <div className={`card anim-up ${className}`} style={{ animationDelay: `${delay * 0.06}s` }}>
      {children}
    </div>
  )
}

/* ───────── الحسابات والتحويل ───────── */

function AccountsSection() {
  const profiles = useStore((s) => s.profiles)
  const settings = useStore((s) => s.settings)
  const patchSettings = useStore((s) => s.patchSettings)
  if (!settings) return null

  const switches: [keyof Settings, string, string][] = [
    ['autoFallback', 'انقل تلقائيًا بدون ما تسألني', 'المحادثة تكمل في البديل والسياق كامل'],
    ['resumeWhenBack', 'كمّل المهمة أول ما يرجع الحساب', 'إذا ما فيه بديل، تنحفظ المهمة وتكمل وحدها'],
    ['budgetStops', 'اعتبر الحساب متوقفًا عند سقف الميزانية', 'السقف اليومي والأسبوعي اللي تحدده لكل مفتاح']
  ]

  return (
    <div className="section">
      <SectionHead title="الحسابات والتحويل" hint="إذا توقف حساب، وين يروح شغلك؟" />

      <Card delay={1} className="card-list">
        <div className="card-head">حساباتك</div>
        {profiles.map((p) => (
          <ProfileRow key={p.id} p={p} />
        ))}
        <AddPlan provider="anthropic" />
        <AddPlan provider="openai" />
        <AddProfile first={profiles.length === 0} />
      </Card>

      {profiles.length > 0 && <RoutesTable />}

      <Card delay={3} className="card-switches">
        {switches.map(([key, label, hint]) => (
          <div key={key} className="switch-row">
            <span className="switch-text-col">
              <span className="switch-label">{label}</span>
              <span className="switch-hint">{hint}</span>
            </span>
            <Toggle on={settings[key] as boolean} label={label} onChange={(on) => void patchSettings({ [key]: on })} />
          </div>
        ))}
      </Card>

      <ImportCard />
    </div>
  )
}

function ProfileRow({ p }: { p: Profile }) {
  const toast = useStore((s) => s.toast)
  const setDialog = useStore((s) => s.setDialog)
  const refreshProfiles = useStore((s) => s.refreshProfiles)
  const [day, setDay] = useState(p.budgetDay ? String(p.budgetDay) : '')
  const [week, setWeek] = useState(p.budgetWeek ? String(p.budgetWeek) : '')
  const [refreshing, setRefreshing] = useState(false)

  const update = async (patch: Parameters<typeof api.profiles.update>[1]) => {
    try {
      await api.profiles.update(p.id, patch)
      await refreshProfiles()
    } catch (e) {
      toast(errorText(e), 'error')
      setDay(p.budgetDay ? String(p.budgetDay) : '')
      setWeek(p.budgetWeek ? String(p.budgetWeek) : '')
    }
  }

  const budget = (raw: string): number | null => {
    const n = Number(raw.replace(/[^\d]/g, ''))
    return raw.trim() && n > 0 ? n : null
  }

  return (
    <div className="profile-row">
      <div className="profile-main">
        <span className="profile-name">
          <span className="dot dot-8" style={{ background: providerColor[p.provider] }} aria-hidden="true" />
          {profileLabel(p)}
          {!p.hasKey && <span className="badge badge-warn">{p.kind === 'plan' ? 'يحتاج تسجيل دخول' : 'بدون مفتاح'}</span>}
        </span>
        <label className="inline-field">
          <span className="sr-only">النموذج لـ {profileLabel(p)}</span>
          <select className="select select-model" dir="ltr" value={p.model} onChange={(e) => void update({ model: e.target.value })}>
            {p.models.length === 0 && <option value={p.model}>{p.model}</option>}
            {p.models.map((m) => (
              <option key={m.id} value={m.id}>
                {m.label}
              </option>
            ))}
          </select>
        </label>
        {(p.kind === 'api' || p.provider === 'openai') && (
        <button
          className="icon-btn icon-btn-sm2"
          aria-label={`تحديث قائمة النماذج لـ ${profileLabel(p)}`}
          title="تحديث قائمة النماذج"
          disabled={refreshing || !p.hasKey}
          onClick={async () => {
            setRefreshing(true)
            try {
              await api.profiles.refreshModels(p.id)
              await refreshProfiles()
              toast('حدّثت قائمة النماذج.')
            } catch (e) {
              toast(errorText(e), 'error')
            }
            setRefreshing(false)
          }}
        >
          <RefreshCw size={14} strokeWidth={1.75} aria-hidden />
        </button>
        )}
        <button
          className="icon-btn icon-btn-sm2"
          aria-label={`حذف ${profileLabel(p)}`}
          title={p.kind === 'plan' ? 'حذف الحساب وتسجيل خروجه' : 'حذف الحساب ومفتاحه'}
          onClick={() =>
            setDialog({
              type: 'confirm',
              title: 'حذف الحساب؟',
              body:
                p.kind === 'plan'
                  ? `جسر يسجّل خروج «${profileLabel(p)}» ويحذفه من عنده. اشتراكك والمحادثات تبقى.`
                  : `«${profileLabel(p)}» ومفتاحه المحفوظ سيُحذفان من جهازك. المحادثات تبقى.`,
              confirmLabel: 'حذف',
              danger: true,
              action: async () => {
                await api.profiles.remove(p.id)
                await refreshProfiles()
              }
            })
          }
        >
          <Trash2 size={14} strokeWidth={1.75} aria-hidden />
        </button>
      </div>
      {p.kind === 'plan' ? (
        <PlanDetails p={p} />
      ) : (
      <div className="profile-budget">
        <label className="inline-field">
          <span>سقف يومي</span>
          <input
            className="field field-sm field-num"
            inputMode="numeric"
            dir="ltr"
            placeholder="بلا سقف"
            value={day}
            onChange={(e) => setDay(e.target.value)}
            onBlur={() => budget(day) !== p.budgetDay && void update({ budgetDay: budget(day) })}
          />
        </label>
        <label className="inline-field">
          <span>سقف أسبوعي</span>
          <input
            className="field field-sm field-num"
            inputMode="numeric"
            dir="ltr"
            placeholder="بلا سقف"
            value={week}
            onChange={(e) => setWeek(e.target.value)}
            onBlur={() => budget(week) !== p.budgetWeek && void update({ budgetWeek: budget(week) })}
          />
        </label>
        <span className="muted-text">
          بالرموز · اليوم {grouped(p.used.day)} · الأسبوع {grouped(p.used.week)}
        </span>
      </div>
      )}
    </div>
  )
}

const KEY_PAGES: Record<Provider, string> = {
  anthropic: 'https://console.anthropic.com/settings/keys',
  openai: 'https://platform.openai.com/api-keys',
  google: 'https://aistudio.google.com/apikey',
  meta: 'https://dev.meta.ai/'
}

/** اللي ينربط بمفتاح بس يطلع باسمه، عشان ما يضيع داخل القائمة. */
const BY_KEY: [Provider, string][] = [
  ['google', 'أضف Gemini (مفتاح من Google)'],
  ['meta', 'أضف Muse (مفتاح من Meta)']
]

function AddProfile({ first }: { first: boolean }) {
  const [open, setOpen] = useState(first)
  const [provider, setProvider] = useState<Provider>('anthropic')
  const [name, setName] = useState('')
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
              setName((n) => n || 'شخصي')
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
        <label className="form-row">
          <span>المزوّد</span>
          <select className="select" value={provider} onChange={(e) => setProvider(e.target.value as Provider)}>
            <option value="anthropic">Claude (Anthropic)</option>
            <option value="openai">ChatGPT (OpenAI)</option>
            <option value="google">Gemini (Google)</option>
            <option value="meta">Muse (Meta)</option>
          </select>
        </label>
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
        {provider === 'google' && ' اشتراك Gemini نفسه ما ينربط: شروط Google تمنع استخدامه في برامج ثانية، وممكن يوقف حسابك.'}
      </p>
      <div className="modal-actions">
        <button type="submit" className="btn btn-primary" disabled={working || !key.trim() || !name.trim()}>
          {working ? 'أتحقق…' : 'تحقق وأضف'}
        </button>
        {!first && (
          <button type="button" className="btn" onClick={() => setOpen(false)}>
            إلغاء
          </button>
        )}
      </div>
    </form>
  )
}

function RoutesTable() {
  const profiles = useStore((s) => s.profiles)
  const routes = useStore((s) => s.routes)
  const toast = useStore((s) => s.toast)

  const save = async (from: string, to: string | null, then: 'wait' | 'stop') => {
    try {
      useStore.setState({ routes: await api.routes.set({ from, to, then }) })
    } catch (e) {
      toast(errorText(e), 'error')
    }
  }

  return (
    <Card delay={2} className="card-table">
      <div className="table-row table-head cols-3">
        <span>إذا خلص حدّه أو توقف</span>
        <span>انقل الشغل إلى</span>
        <span>وإذا توقف البديل أيضًا</span>
      </div>
      {profiles.map((p) => {
        const route = routes.find((r) => r.from === p.id)
        const options = profiles.filter((x) => canTakeOver(p, x))
        const to = route?.to ?? ''
        const then = route?.then ?? 'wait'
        return (
          <div key={p.id} className="table-row cols-3">
            <span className="cell-name">
              <span className="dot dot-8" style={{ background: providerColor[p.provider] }} aria-hidden="true" />
              {profileLabel(p)}
            </span>
            <label>
              <span className="sr-only">البديل لـ {profileLabel(p)}</span>
              <select className="select" value={to} onChange={(e) => void save(p.id, e.target.value || null, then)}>
                {options.map((o) => (
                  <option key={o.id} value={o.id}>
                    {profileLabel(o)}
                  </option>
                ))}
                <option value="">لا شيء، انتظر</option>
              </select>
            </label>
            <label>
              <span className="sr-only">ماذا يحدث بعدها لـ {profileLabel(p)}</span>
              <select className="select" value={then} onChange={(e) => void save(p.id, to || null, e.target.value as 'wait' | 'stop')}>
                <option value="wait">انتظر وكمّل تلقائيًا</option>
                <option value="stop">أوقف وأخبرني</option>
              </select>
            </label>
          </div>
        )
      })}
      {!profiles.some((p) => profiles.some((x) => canTakeOver(p, x))) && (
        <p className="table-note">
          التحويل يكون بين Claude و ChatGPT، أو من اشتراك إلى مفتاح API. أضف واحدًا منها ليظهر هنا بديلًا. بين اشتراكين Claude تنقل أنت بـ Ctrl+1 و Ctrl+2.
        </p>
      )}
    </Card>
  )
}

function ImportCard() {
  const settings = useStore((s) => s.settings)
  const patchSettings = useStore((s) => s.patchSettings)
  const downloads = useStore((s) => s.downloads)
  const toast = useStore((s) => s.toast)
  const [working, setWorking] = useState(false)
  if (!settings) return null

  const run = async (fn: () => Promise<unknown>) => {
    setWorking(true)
    try {
      await fn()
    } catch (e) {
      toast(errorText(e), 'error')
    }
    setWorking(false)
  }

  return (
    <Card delay={4} className="card-import">
      <div className="card-head-row">
        <span className="switch-text-col">
          <span className="switch-label">استيراد محادثاتك القديمة</span>
          <span className="switch-hint">
            مفتاح API لا يصل لمحادثات claude.ai و chatgpt.com. الطريقة الرسمية هي تصدير بياناتك، وجسر يستورد الملف ويحفظه هنا، فتكمل أي محادثة
            قديمة بأي حساب أو تدمجها.
          </span>
        </span>
      </div>
      <ol className="steps">
        <li>
          <b>Claude:</b> الإعدادات ← الخصوصية ← تصدير البيانات.
        </li>
        <li>
          <b>ChatGPT:</b> الإعدادات ← عناصر التحكم بالبيانات ← تصدير البيانات.
        </li>
        <li>يوصلك رابط على الإيميل. نزّل الملف، وجسر يستورده وحده من مجلد التنزيلات.</li>
      </ol>
      <div className="switch-row">
        <span className="switch-text-col">
          <span className="switch-label">استورد أي تصدير جديد تلقائيًا</span>
          <span className="switch-hint mono-inline" dir="ltr">
            {downloads}
          </span>
        </span>
        <Toggle on={settings.autoImport} label="استورد أي تصدير جديد تلقائيًا" onChange={(on) => void patchSettings({ autoImport: on })} />
      </div>
      <div className="card-actions">
        <button className="btn" disabled={working} onClick={() => void run(() => api.imports.pickFile())}>
          اختر ملف التصدير
        </button>
        <button
          className="btn"
          disabled={working}
          onClick={() =>
            void run(async () => {
              const results = await api.imports.scanDownloads()
              if (results.length === 0) toast('ما لقيت تصديرًا جديدًا في التنزيلات.')
            })
          }
        >
          افحص التنزيلات الآن
        </button>
      </div>
    </Card>
  )
}

/* ───────── التعليمات الخفية ───────── */

function PromptsSection() {
  const settings = useStore((s) => s.settings)
  const patchSettings = useStore((s) => s.patchSettings)
  const groups = useStore((s) => s.groups)
  const commands = useStore((s) => s.commands)
  const toast = useStore((s) => s.toast)
  const refreshLists = useStore((s) => s.refreshLists)
  const [global, setGlobal] = useState(settings?.globalPrompt ?? '')
  const [cmdName, setCmdName] = useState('')
  const [cmdText, setCmdText] = useState('')

  const addCommand = async (e: FormEvent) => {
    e.preventDefault()
    try {
      useStore.setState({ commands: await api.commands.set({ name: cmdName, content: cmdText }) })
      setCmdName('')
      setCmdText('')
    } catch (err) {
      toast(errorText(err), 'error')
    }
  }

  return (
    <div className="section">
      <SectionHead title="التعليمات الخفية" hint="تُرسل مع كل رسالة ولا تظهر في المحادثة. الأدق يغلب: المجموعة فوق العامة." />

      <Card delay={1} className="card-pad">
        <label htmlFor="p-all" className="field-label">
          لكل المحادثات
        </label>
        <textarea
          id="p-all"
          className="field"
          rows={3}
          value={global}
          placeholder="مثلًا: رد بالعربية الواضحة، ومختصر. إذا ما كنت متأكد قل ذلك."
          onChange={(e) => setGlobal(e.target.value)}
          onBlur={() => {
            if (global !== settings?.globalPrompt) {
              void patchSettings({ globalPrompt: global }).then(() => toast('حفظت التعليمات العامة.'))
            }
          }}
        />
      </Card>

      <Card delay={2} className="card-list">
        <div className="card-head">لكل مجموعة</div>
        {groups.map((g) => (
          <GroupPrompt key={g.id} id={g.id} name={g.name} prompt={g.prompt} onSaved={refreshLists} />
        ))}
      </Card>

      <Card delay={3} className="card-pad">
        <div className="field-label">أوامر سريعة</div>
        <p className="switch-hint">اكتب الأمر في أول رسالتك، ونصه يدخل التعليمات الخفية لذلك الرد فقط.</p>
        <div className="command-chips">
          {commands.length === 0 && <span className="muted-text">ما فيه أوامر بعد.</span>}
          {commands.map((c) => (
            <span key={c.name} className="command-chip" title={c.content}>
              <bdi dir="ltr">/{c.name}</bdi>
              <button
                className="chip-x"
                aria-label={`حذف الأمر ${c.name}`}
                onClick={async () => {
                  try {
                    useStore.setState({ commands: await api.commands.remove(c.name) })
                  } catch (e) {
                    toast(errorText(e), 'error')
                  }
                }}
              >
                <X size={12} strokeWidth={1.75} aria-hidden />
              </button>
            </span>
          ))}
        </div>
        <form className="command-form" onSubmit={addCommand}>
          <label className="form-row">
            <span>اسم الأمر</span>
            <input className="field field-mono" dir="auto" maxLength={40} placeholder="مراجعة_كود" value={cmdName} onChange={(e) => setCmdName(e.target.value)} />
          </label>
          <label className="form-row form-grow">
            <span>ماذا يفعل</span>
            <input className="field" maxLength={2000} placeholder="راجع الكود وابحث عن الأخطاء…" value={cmdText} onChange={(e) => setCmdText(e.target.value)} />
          </label>
          <button type="submit" className="btn" disabled={!cmdName.trim() || !cmdText.trim()}>
            إضافة
          </button>
        </form>
      </Card>
    </div>
  )
}

function GroupPrompt({ id, name, prompt, onSaved }: { id: string; name: string; prompt: string; onSaved: () => Promise<void> }) {
  const [value, setValue] = useState(prompt)
  const toast = useStore((s) => s.toast)
  const fieldId = `gp-${id}`
  return (
    <div className="group-prompt">
      <label htmlFor={fieldId} className="group-prompt-name">
        {name}
      </label>
      <textarea
        id={fieldId}
        className="field"
        rows={2}
        value={value}
        placeholder="بدون تعليمات خاصة"
        onChange={(e) => setValue(e.target.value)}
        onBlur={async () => {
          if (value === prompt) return
          try {
            await api.groups.setPrompt(id, value)
            await onSaved()
            toast(`حفظت تعليمات «${name}».`)
          } catch (e) {
            toast(errorText(e), 'error')
          }
        }}
      />
    </div>
  )
}

/* ───────── الجدولة والتكملة ───────── */

const DAYS = ['الأحد', 'الإثنين', 'الثلاثاء', 'الأربعاء', 'الخميس', 'الجمعة', 'السبت']
const timeFmt = new Intl.DateTimeFormat('ar-u-nu-arab', { hour: 'numeric', minute: '2-digit' })

function clock(t: string): string {
  const [h, m] = t.split(':').map(Number)
  const d = new Date()
  d.setHours(h, m, 0, 0)
  return timeFmt.format(d)
}

function when(j: Job): string {
  if (j.kind === 'resume') return 'عند رجوع الحساب'
  if (!j.schedule) return ''
  return j.schedule.type === 'daily' ? `يوميًا ${clock(j.schedule.time)}` : `${DAYS[j.schedule.day]} ${clock(j.schedule.time)}`
}

function ScheduleSection() {
  const jobs = useStore((s) => s.jobs)
  const profiles = useStore((s) => s.profiles)
  const groups = useStore((s) => s.groups)
  const setDialog = useStore((s) => s.setDialog)
  const toast = useStore((s) => s.toast)

  const act = async (fn: () => Promise<Job[]>) => {
    try {
      useStore.setState({ jobs: await fn() })
    } catch (e) {
      toast(errorText(e), 'error')
    }
  }

  return (
    <div className="section">
      <SectionHead title="الجدولة والتكملة" hint="مهام تشتغل وحدها، ومهام موقوفة تكمل أول ما يرجع حسابها. البرنامج لازم يكون مفتوح." />
      <Card delay={1} className="card-table">
        <div className="table-row table-head cols-jobs">
          <span>المهمة</span>
          <span>الحساب</span>
          <span>الموعد</span>
          <span>الحالة</span>
          <span className="sr-only">إجراءات</span>
        </div>
        {jobs.length === 0 && <p className="table-note">ما فيه مهام بعد.</p>}
        {jobs.map((j) => {
          const p = profiles.find((x) => x.id === j.profileId)
          const g = groups.find((x) => x.id === j.groupId)
          const state = j.status === 'waiting' ? 'waiting' : j.status === 'active' ? 'active' : 'paused'
          const label = state === 'waiting' ? 'بانتظار الحساب' : state === 'active' ? 'مفعّلة' : 'متوقفة'
          return (
            <div key={j.id} className="table-row cols-jobs">
              <span className="cell-stack">
                <span>{j.name}</span>
                <span className="cell-sub">{j.lastError ? j.lastError : (g?.name ?? 'الكل')}</span>
              </span>
              <span className="cell-name">
                {p && <span className="dot dot-8" style={{ background: providerColor[p.provider] }} aria-hidden="true" />}
                {p ? profileLabel(p) : '—'}
              </span>
              <span className="cell-muted">{when(j)}</span>
              <span>
                <button
                  className={`status status-${state}`}
                  title={state === 'paused' ? 'شغّلها' : 'أوقفها'}
                  aria-label={`${label}: ${state === 'paused' ? 'شغّلها' : 'أوقفها'}`}
                  onClick={() => void act(() => api.jobs.setStatus(j.id, state === 'paused' ? 'active' : 'paused'))}
                >
                  {label}
                </button>
              </span>
              <span>
                <button
                  className="icon-btn icon-btn-sm2"
                  aria-label={`حذف المهمة ${j.name}`}
                  onClick={() => void act(() => api.jobs.remove(j.id))}
                >
                  <Trash2 size={14} strokeWidth={1.75} aria-hidden />
                </button>
              </span>
            </div>
          )
        })}
      </Card>
      <button className="dashed-btn anim-up" style={{ animationDelay: '.12s' }} onClick={() => setDialog({ type: 'job' })}>
        <Plus size={16} strokeWidth={1.75} aria-hidden />
        مهمة مجدولة
      </button>
    </div>
  )
}

/* ───────── الإضافات ───────── */

function PluginsSection() {
  return (
    <div className="section">
      <SectionHead title="الإضافات" hint="أدوات تستخدمها حساباتك، وجسر يسألك قبل أي شيء يكتب أو يكلّف" />
      <ExtrasList />
      <h2 className="settings-subtitle">إضافات اشتراكاتك</h2>
      <PluginManager />
    </div>
  )
}
