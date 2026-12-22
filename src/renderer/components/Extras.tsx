import { useEffect, useState, type ReactNode } from 'react'
import { Copy, ExternalLink, FolderOpen, FolderPlus, Link2, RefreshCw, X } from 'lucide-react'
import { api, errorText, useStore } from '../store'
import type { Extras, FeatureKey, OwnPlugin } from '../../shared/types'
import { num } from '../format'
import { ClaudeImport } from './ClaudeImport'
import { Toggle } from './Toggle'

// إضافات جسر: أدوات تستخدمها كل حساباتك، Claude و ChatGPT.

const GOOGLE_KEYS = 'https://aistudio.google.com/apikey'

function Feature({ name, hint, on, badge, onChange, disabled, children }: { name: string; hint: string; on: boolean; badge?: string; disabled?: boolean; onChange: (on: boolean) => void; children?: ReactNode }) {
  return (
    <div className="plugin-card extra">
      <div className="extra-head">
        <span className="switch-text-col">
          <span className="switch-label">
            {name} {badge && <span className="badge">{badge}</span>}
          </span>
          <span className="switch-hint">{hint}</span>
        </span>
        <Toggle on={on} label={name} onChange={onChange} disabled={disabled} />
      </div>
      {children}
    </div>
  )
}

export function ExtrasList() {
  const x = useStore((s) => s.extras)
  const toast = useStore((s) => s.toast)
  const setView = useStore((s) => s.setView)
  const setDialog = useStore((s) => s.setDialog)
  const pluginsDir = useStore((s) => s.pluginsDir)
  const [working, setWorking] = useState('')
  const [key, setKey] = useState('')

  // أضفت ملف إضافة أو مجلدًا وأنت برا جسر: نقرأها من جديد لما تفتح الشاشة أو ترجع لها.
  useEffect(() => {
    const read = (): void => void api.extras.get().then((extras) => useStore.setState({ extras }), () => undefined)
    read()
    window.addEventListener('focus', read)
    return () => window.removeEventListener('focus', read)
  }, [])

  if (!x) return null
  const act = async (id: string, fn: () => Promise<Extras | void>, done?: string): Promise<boolean> => {
    setWorking(id)
    try {
      const next = await fn()
      if (next) useStore.setState({ extras: next })
      if (done) toast(done)
      return true
    } catch (e) {
      toast(errorText(e), 'error')
      return false
    } finally {
      setWorking('')
    }
  }
  const flip = (k: FeatureKey) => (on: boolean) => void act(k, () => api.extras.set(k, on))
  const noFolder = x.folders.length === 0 ? 'يحتاج مجلد' : undefined

  return (
    <div className="plugin-list anim-up" style={{ animationDelay: '.12s' }}>
      <ClaudeImport />
      <Feature name="الملفات" hint="تقرأ حساباتك من المجلدات اللي تختارها فقط، وتشوف التعديل قبل ما ينكتب" on={x.on.files} badge={x.on.files ? noFolder : undefined} onChange={flip('files')}>
        {(x.on.files || x.on.terminal) && (
          <>
            {x.folders.length > 0 && (
              <ul className="extra-rows" aria-label="المجلدات المسموحة">
                {x.folders.map((f) => (
                  <li key={f}>
                    <bdi dir="ltr" className="mono-path" title={f}>
                      {f}
                    </bdi>
                    <button className="icon-btn icon-btn-sm2" aria-label={`امنع المجلد ${f}`} title="امنعه" onClick={() => void act('folder', () => api.extras.removeFolder(f))}>
                      <X size={14} strokeWidth={1.75} aria-hidden />
                    </button>
                  </li>
                ))}
              </ul>
            )}
            <div className="extra-actions">
              <button className="btn btn-sm" disabled={working === 'folder'} onClick={() => void act('folder', api.extras.addFolder)}>
                <FolderPlus size={14} strokeWidth={1.75} aria-hidden />
                اسمح بمجلد
              </button>
            </div>
          </>
        )}
      </Feature>

      <Feature name="Git والطرفية" hint="يشوف تغييرات مشروعك، ويشغّل الأوامر داخل نفس المجلدات. كل أمر بموافقتك، كل مرة" on={x.on.terminal} badge={x.on.terminal ? noFolder : undefined} onChange={flip('terminal')} />

      <Feature
        name="سبورة Obsidian"
        hint={x.vault ? 'قل لأي حساب «اكتبها في السبورة». يضيف بطاقات تحت اللي في سبوراتك، وما يمسح شيء. يسألك أول مرة، ويحفظ نسخة قبل كل تعديل' : 'يكتب في سبورات Obsidian. ما لقيت Obsidian على هذا الجهاز'}
        on={x.on.obsidian}
        badge={x.on.obsidian && !x.vault ? 'ما لقيت Obsidian' : undefined}
        onChange={flip('obsidian')}
      />

      <Feature name="التصميم والمعاينة" hint="زر تحت كود HTML و SVG يعرضه لك داخل المحادثة، معزول وبدون إنترنت" on={x.on.preview} onChange={flip('preview')} />

      <Feature
        name="توليد الصور"
        hint={x.imageAccount ? `قل لأي حساب «ارسم لي». ترسمها OpenAI بمفتاح «${x.imageAccount}»، والتكلفة عليه` : 'ترسمها OpenAI. اشتراك ChatGPT وحده ما يكفي، لازم حساب بمفتاح'}
        on={x.on.images}
        badge={x.on.images && !x.imageAccount ? 'يحتاج مفتاح OpenAI' : undefined}
        onChange={flip('images')}
      >
        {x.on.images && !x.imageAccount && (
          <div className="extra-actions">
            <button className="btn btn-sm" onClick={() => setView('settings', 'accounts')}>
              أضف مفتاح OpenAI
            </button>
          </div>
        )}
      </Feature>

      <Feature name="توليد الفيديو" hint="فيديو بصوت من ٣ إلى ١٥ ثانية من Google Gemini. يحتاج حسابًا مدفوعًا عند Google" on={x.on.video} badge={x.on.video && !x.videoKey ? 'يحتاج مفتاح Google' : undefined} onChange={flip('video')}>
        {x.on.video &&
          (x.videoKey ? (
            <div className="extra-actions">
              <span className="switch-hint">المفتاح محفوظ ومشفّر.</span>
              <button className="btn btn-sm" onClick={() => void act('video', () => api.extras.setVideoKey(''), 'انحذف المفتاح.')}>
                احذف المفتاح
              </button>
            </div>
          ) : (
            <form
              className="extra-actions"
              onSubmit={(e) => {
                e.preventDefault()
                void act('video', () => api.extras.setVideoKey(key), 'انحفظ المفتاح.').then((ok) => ok && setKey(''))
              }}
            >
              <input className="field" type="password" dir="ltr" aria-label="مفتاح Google Gemini" placeholder="AIza…" autoComplete="off" value={key} onChange={(e) => setKey(e.target.value)} />
              <button className="btn btn-sm" type="submit" disabled={!key.trim() || working === 'video'}>
                {working === 'video' ? 'أتأكد منه…' : 'احفظ'}
              </button>
              <button className="link-btn" type="button" onClick={() => void api.openExternal(GOOGLE_KEYS)}>
                من وين أجيبه؟ <ExternalLink size={14} strokeWidth={1.75} aria-hidden />
              </button>
            </form>
          ))}
      </Feature>

      <Feature
        name="الربط مع Claude Code"
        hint="Claude Code في VS Code يقرأ محادثات جسر، ويسأل ChatGPT، ويحفظ شغله هنا"
        on={x.on.bridge}
        badge={x.on.bridge && x.bridge.error ? 'ما اشتغل' : undefined}
        onChange={flip('bridge')}
      >
        {x.on.bridge && (
          <>
            <p className="switch-hint bridge-state" data-state={x.bridge.linked}>
              {x.bridge.error ??
                (x.bridge.linked === 'linked'
                  ? 'مربوط. لو ما شفت أدوات جسر في Claude Code، افتح محادثة جديدة فيه أو أعد تشغيل VS Code. لازم جسر يكون مفتوحًا.'
                  : x.bridge.linked === 'old'
                    ? 'الربط اللي في Claude Code قديم (الرمز تغيّر)، فما يشتغل. اربطه من جديد.'
                    : 'اضغط «اربط Claude Code» ويضيف جسر نفسه له بأمره الرسمي. أو انسخ الأمر والصقه في طرفية VS Code.')}
            </p>
            <div className="extra-actions">
              <button
                className={`btn btn-sm${x.bridge.linked === 'linked' ? '' : ' btn-primary'}`}
                disabled={!!x.bridge.error}
                onClick={() => void act('bridge', api.extras.linkBridge, 'ربطت Claude Code بجسر. افتح محادثة جديدة فيه.')}
              >
                <Link2 size={14} strokeWidth={1.75} aria-hidden />
                {x.bridge.linked === 'none' ? 'اربط Claude Code' : 'اربطه من جديد'}
              </button>
              <button className="btn btn-sm" disabled={!!x.bridge.error} onClick={() => void act('bridge', api.extras.copyBridge, 'انتسخ الأمر. فيه رمز سري، فلا ترسله لأحد.')}>
                <Copy size={14} strokeWidth={1.75} aria-hidden />
                انسخ الأمر
              </button>
              <button
                className="btn btn-sm"
                onClick={() =>
                  setDialog({
                    type: 'confirm',
                    title: 'رمز جديد للربط؟',
                    body: x.bridge.linked === 'none' ? 'الربط الحالي يوقف، ولازم تنسخ الأمر وتلصقه من جديد.' : 'الرمز القديم يوقف، وجسر يربط Claude Code بالجديد بنفسه.',
                    confirmLabel: 'غيّر الرمز',
                    action: () => api.extras.renewBridge()
                  })
                }
              >
                <RefreshCw size={14} strokeWidth={1.75} aria-hidden />
                غيّر الرمز
              </button>
            </div>
          </>
        )}
      </Feature>

      <div className="plugin-card extra">
        <div className="extra-head">
          <span className="switch-text-col">
            <span className="switch-label">إضافاتك</span>
            <span className="switch-hint">أي خادم MCP تحط ملفه في هذا المجلد، وتستخدمه كل حساباتك. ما يشتغل شيء إلا لما تفعّله</span>
          </span>
        </div>
        <div className="mono-box" dir="ltr">
          {pluginsDir}
        </div>
        {x.plugins.length > 0 && (
          <ul className="extra-rows" aria-label="إضافاتك">
            {x.plugins.map((p) => (
              <OwnRow key={p.id} p={p} busy={working === p.id} set={(on) => act(p.id, () => api.extras.setPlugin(p.id, on))} />
            ))}
          </ul>
        )}
        {x.broken.length > 0 && <p className="switch-hint" role="alert">ملفات ما انقرت: {x.broken.join('، ')}. لازم يكون فيها command، و args قائمة نصوص.</p>}
        <div className="extra-actions">
          <button className="btn btn-sm" onClick={() => void act('open', api.extras.openPluginsFolder)}>
            <FolderOpen size={14} strokeWidth={1.75} aria-hidden />
            افتح المجلد
          </button>
        </div>
      </div>
    </div>
  )
}

function OwnRow({ p, busy, set }: { p: OwnPlugin; busy: boolean; set: (on: boolean) => Promise<boolean> }) {
  const setDialog = useStore((s) => s.setDialog)
  const state = busy ? 'تشتغل أول مرة…' : p.changed ? 'تغيّر أمرها فتوقفت. شغّلها إذا التغيير منك' : p.tools !== null ? `${num(p.tools)} أدوات` : ''
  return (
    <li>
      <span className="switch-text-col">
        <bdi>{p.id}</bdi>
        <bdi dir="ltr" className="mono-path" title={p.command}>
          {p.command}
        </bdi>
        {state && <span className="switch-hint">{state}</span>}
      </span>
      <Toggle
        on={p.on}
        label={`إضافة ${p.id}`}
        disabled={busy}
        onChange={(on) => {
          if (!on) return void set(false)
          setDialog({
            type: 'confirm',
            title: `تشغّل «${p.id}»؟`,
            body: `هذا برنامج يشتغل على جهازك بصلاحياتك. شغّله إذا تثق بمصدره.\n\n${p.command}`,
            confirmLabel: 'شغّلها',
            action: async () => void (await set(true))
          })
        }}
      />
    </li>
  )
}
