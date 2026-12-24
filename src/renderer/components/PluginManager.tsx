import { useCallback, useEffect, useState, type FormEvent } from 'react'
import { Download, ExternalLink, RefreshCw, Search, Trash2 } from 'lucide-react'
import { api, errorText, useStore } from '../store'
import type { PlanTools, StorePlugin } from '../../shared/types'
import { grouped, profileLabel } from '../format'
import { Toggle } from './Toggle'

// إضافات حسابات الاشتراك: موصلات claude.ai ومتجر Claude Code الرسمي، وتطبيقات ChatGPT وإضافاته.

const CONNECTORS = 'https://claude.ai/customize/connectors'
const GPT_APPS = 'https://chatgpt.com/apps'

const STATUS: Record<string, string> = {
  connected: 'متصل',
  pending: 'يتصل…',
  'needs-auth': 'يحتاج تسجيل دخول',
  failed: 'ما اتصل',
  disabled: 'متوقف'
}

const serverName = (name: string): string => name.replace(/^plugin:/, '').replace(/^claude\.ai /, '').split(':')[0]

export function PluginManager() {
  const profiles = useStore((s) => s.profiles)
  const plans = profiles.filter((p) => p.kind === 'plan' && !p.own && (p.provider === 'anthropic' || p.provider === 'openai'))
  const [chosen, setChosen] = useState('')
  const p = plans.find((x) => x.id === chosen) ?? plans[0]
  const setView = useStore((s) => s.setView)

  if (!p) {
    return (
      <div className="card plugin-empty">
        <p>{profiles.some((x) => x.own) ? 'الحساب المربوط بدخول VS Code إضافاته تبقى هناك. تبيها في جسر؟ اربط حسابًا بتسجيل الدخول.' : 'تطبيقات حسابك وإضافاته تجي مع اشتراك Claude أو ChatGPT. اربط حسابك أولًا.'}</p>
        <button className="btn btn-primary" onClick={() => setView('settings', 'accounts')}>
          اربط حسابك
        </button>
      </div>
    )
  }
  return (
    <div className="card plugin-manager">
      {plans.length > 1 && (
        <label className="form-row">
          <span>الحساب</span>
          <select className="select" value={p.id} onChange={(e) => setChosen(e.target.value)}>
            {plans.map((x) => (
              <option key={x.id} value={x.id}>
                {profileLabel(x)}
              </option>
            ))}
          </select>
        </label>
      )}
      {p.provider === 'openai' ? <GptManager key={p.id} id={p.id} on={p.tools} /> : <Manager key={p.id} id={p.id} on={p.tools} />}
    </div>
  )
}

/** اشتراك ChatGPT: كل شي يتركّب وينحذف في ChatGPT نفسه، وهنا يجي وحده وتوقّف اللي ما تبيه. */
function GptManager({ id, on }: { id: string; on: boolean }) {
  const toast = useStore((s) => s.toast)
  const refreshProfiles = useStore((s) => s.refreshProfiles)
  const [tools, setTools] = useState<PlanTools | null>(null)
  const [loading, setLoading] = useState(false)

  const load = useCallback(async () => {
    setLoading(true)
    try {
      setTools(await api.plugins.list(id))
    } catch (e) {
      toast(errorText(e), 'error')
    }
    setLoading(false)
  }, [id, toast])
  useEffect(() => {
    if (on) void load()
  }, [on, load])

  const flip = async (item: string, v: boolean) => {
    const put = (x: boolean) =>
      setTools(
        (t) =>
          t && {
            servers: t.servers.map((s) => (s.id === item ? { ...s, enabled: x } : s)),
            plugins: t.plugins.map((p) => (p.id === item ? { ...p, enabled: x } : p))
          }
      )
    put(v)
    try {
      await api.plugins.set(id, item, v ? 'enable' : 'disable')
    } catch (e) {
      put(!v)
      toast(errorText(e), 'error')
    }
  }
  const rows = (list: { id?: string; name: string; enabled?: boolean }[]) => (
    <ul className="plugin-rows">
      {list.map((x) => (
        <li key={x.id}>
          <bdi className="plugin-name">{x.name}</bdi>
          <Toggle on={x.enabled !== false} label={x.name} onChange={(v) => void flip(x.id ?? '', v)} />
        </li>
      ))}
    </ul>
  )

  return (
    <>
      <div className="switch-row">
        <span className="switch-text-col">
          <span className="switch-label">خلّ هذا الحساب يستخدم تطبيقاته وإضافاته</span>
          <span className="switch-hint">اللي ربطته أو ركّبته في ChatGPT يجي هنا وحده. جسر يسألك قبل كل أداة، والإضافة تقدر تشغّل برامج على جهازك</span>
        </span>
        <Toggle
          on={on}
          label="خلّ هذا الحساب يستخدم تطبيقاته وإضافاته"
          onChange={async (v) => {
            try {
              await api.profiles.update(id, { tools: v })
              await refreshProfiles()
            } catch (e) {
              toast(errorText(e), 'error')
            }
          }}
        />
      </div>
      {on && (
        <>
          <section className="plugin-part">
            <div className="plugin-part-head">
              <h2>التطبيقات</h2>
              <button className="link-btn" onClick={() => void api.openExternal(GPT_APPS)}>
                اربط تطبيقًا في ChatGPT <ExternalLink size={14} strokeWidth={1.75} aria-hidden />
              </button>
            </div>
            {tools ? (
              tools.servers.length ? rows(tools.servers) : <p className="muted-text">ما ربطت أي تطبيق في ChatGPT للحين.</p>
            ) : (
              <p className="muted-text" role="status">
                {loading ? 'أجيب تطبيقاتك من ChatGPT…' : 'ما وصلت. اضغط «زامن الآن».'}
              </p>
            )}
          </section>
          <section className="plugin-part">
            <h2>الإضافات المركّبة</h2>
            {tools && (tools.plugins.length ? rows(tools.plugins) : <p className="muted-text">ما ركّبت أي إضافة في ChatGPT للحين.</p>)}
            <button className="btn btn-sm plugin-sync" disabled={loading} onClick={() => void load()}>
              <RefreshCw size={14} strokeWidth={1.75} aria-hidden />
              {loading ? 'أزامن…' : 'زامن الآن'}
            </button>
          </section>
        </>
      )}
    </>
  )
}

function Manager({ id, on }: { id: string; on: boolean }) {
  const toast = useStore((s) => s.toast)
  const refreshProfiles = useStore((s) => s.refreshProfiles)
  const [tools, setTools] = useState<PlanTools | null>(null)
  const [working, setWorking] = useState('')

  const load = useCallback(async () => {
    try {
      setTools(await api.plugins.list(id))
    } catch (e) {
      toast(errorText(e), 'error')
      setTools({ plugins: [], servers: [] })
    }
  }, [id, toast])
  useEffect(() => void load(), [load])

  const act = async (key: string, fn: () => Promise<void>, done: string) => {
    setWorking(key)
    try {
      await fn()
      await load()
      toast(done)
    } catch (e) {
      toast(errorText(e), 'error')
    }
    setWorking('')
  }

  return (
    <>
      <div className="switch-row">
        <span className="switch-text-col">
          <span className="switch-label">خلّ هذا الحساب يستخدم الإضافات والبحث في الويب</span>
          <span className="switch-hint">جسر يسألك قبل أي أداة: تسمح مرة، أو دائمًا، أو ترفض</span>
        </span>
        <Toggle
          on={on}
          label="خلّ هذا الحساب يستخدم الإضافات والبحث في الويب"
          onChange={async (v) => {
            try {
              await api.profiles.update(id, { tools: v })
              await refreshProfiles()
            } catch (e) {
              toast(errorText(e), 'error')
            }
          }}
        />
      </div>

      <section className="plugin-part">
        <div className="plugin-part-head">
          <h2>الموصلات</h2>
          <button className="link-btn" onClick={() => void api.openExternal(CONNECTORS)}>
            أضف موصلًا من claude.ai <ExternalLink size={14} strokeWidth={1.75} aria-hidden />
          </button>
        </div>
        <p className="form-hint">اللي ربطته قبل في claude.ai (مثل Gmail و Google Drive) يجي هنا وحده مع حسابك.</p>
        {!tools ? (
          <p className="muted-text" role="status">
            أقرأ الإضافات…
          </p>
        ) : tools.servers.length === 0 ? (
          <p className="muted-text">ما فيه موصلات للحين.</p>
        ) : (
          <ul className="plugin-rows">
            {tools.servers.map((s) => (
              <li key={s.name}>
                <bdi className="plugin-name">{serverName(s.name)}</bdi>
                <span className={`badge${s.status === 'connected' ? '' : ' badge-warn'}`}>{STATUS[s.status] ?? s.status}</span>
                {s.status === 'needs-auth' && (
                  <button
                    className="btn btn-sm"
                    disabled={!!working}
                    onClick={() => void act(s.name, () => api.plugins.connect(id, s.name), 'حدّثت حالة الموصل.')}
                  >
                    {working === s.name ? 'كمّل في المتصفح…' : 'سجّل الدخول'}
                  </button>
                )}
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="plugin-part">
        <h2>الإضافات المركّبة</h2>
        {tools && tools.plugins.length === 0 && <p className="muted-text">ما ركّبت أي إضافة للحين.</p>}
        <ul className="plugin-rows">
          {tools?.plugins.map((x) => (
            <li key={x.id}>
              <bdi className="plugin-name">{x.name}</bdi>
              <button
                className="icon-btn icon-btn-sm2"
                aria-label={`احذف ${x.name}`}
                title="احذف الإضافة"
                disabled={!!working}
                onClick={() => void act(x.id, () => api.plugins.set(id, x.id, 'uninstall'), `حذفت ${x.name}.`)}
              >
                <Trash2 size={14} strokeWidth={1.75} aria-hidden />
              </button>
              <Toggle
                on={x.enabled}
                label={x.name}
                disabled={!!working}
                onChange={(v) => void act(x.id, () => api.plugins.set(id, x.id, v ? 'enable' : 'disable'), v ? `شغّلت ${x.name}.` : `وقّفت ${x.name}.`)}
              />
            </li>
          ))}
        </ul>
      </section>

      <Store id={id} installed={tools?.plugins.map((x) => x.id) ?? []} working={working} act={act} />
    </>
  )
}

function Store(props: {
  id: string
  installed: string[]
  working: string
  act: (key: string, fn: () => Promise<void>, done: string) => Promise<void>
}) {
  const toast = useStore((s) => s.toast)
  const [q, setQ] = useState('')
  const [found, setFound] = useState<StorePlugin[] | null>(null)
  const [searching, setSearching] = useState(false)

  const search = async (e: FormEvent) => {
    e.preventDefault()
    setSearching(true)
    try {
      setFound(await api.plugins.search(props.id, q))
    } catch (err) {
      toast(errorText(err), 'error')
    }
    setSearching(false)
  }

  return (
    <section className="plugin-part">
      <h2>متجر الإضافات</h2>
      <p className="form-hint">
        متجر Claude Code الرسمي. أغلب الأسماء بالإنجليزي. الإضافة تقدر تشغّل برامج على جهازك، فركّب اللي تثق فيه فقط. والإضافات اللي تحتاج
        ملفاتك أو الطرفية ما تشتغل كاملة هنا.
      </p>
      <form className="plugin-search" onSubmit={search}>
        <label className="sr-only" htmlFor="plugin-q">
          ابحث عن إضافة
        </label>
        <input id="plugin-q" className="field" maxLength={80} placeholder="مثل: notion أو github أو translate" value={q} onChange={(e) => setQ(e.target.value)} />
        <button type="submit" className="btn" disabled={searching}>
          <Search size={16} strokeWidth={1.75} aria-hidden />
          {searching ? 'أبحث…' : q.trim() ? 'ابحث' : 'اعرض الأشهر'}
        </button>
      </form>
      {found?.length === 0 && <p className="muted-text">ما لقيت شيء بهذا الاسم.</p>}
      {found && found.length > 0 && (
        <ul className="plugin-rows plugin-found">
          {found.map((x) => (
            <li key={x.id}>
              <span className="switch-text-col">
                <bdi className="plugin-name">{x.name}</bdi>
                <span className="switch-hint plugin-about" dir="auto">
                  {x.description}
                </span>
                <span className="switch-hint">{grouped(x.installs)} تركيب</span>
              </span>
              {props.installed.includes(x.id) ? (
                <span className="badge">مركّبة</span>
              ) : (
                <button
                  className="btn btn-sm"
                  aria-label={`ركّب ${x.name}`}
                  disabled={!!props.working}
                  onClick={() => void props.act(x.id, () => api.plugins.install(props.id, x.id), `ركّبت ${x.name}.`)}
                >
                  <Download size={14} strokeWidth={1.75} aria-hidden />
                  {props.working === x.id ? 'أركّب…' : 'ركّب'}
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}
