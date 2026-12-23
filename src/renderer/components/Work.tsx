import { useEffect, useState } from 'react'
import { Download, FolderOpen, Hammer } from 'lucide-react'
import { INBOX, type OutputFile, type WorkLevel } from '../../shared/types'
import { canTakeOver, takeOvers } from '../../shared/rules'
import { num, profileLabel } from '../format'
import { api, errorText, useStore } from '../store'

const LEVELS: [WorkLevel, string, string][] = [
  ['edits', 'يكتب الملفات، ويسألك قبل الأوامر', 'الملفات داخل المجلد بدون سؤال'],
  ['full', 'سماح كامل، لا يسألني', 'يكتب ويثبّت ويشغّل لين يخلص، في هذه المحادثة بس. الأوامر تشتغل بصلاحياتك في ويندوز وتقدر توصل لبرا المجلد، ويسألك بس في الخطرة المعروفة (مسح برا المجلد، إعدادات ويندوز، الرفع للنت)'],
  ['ask', 'يسألك قبل كل شيء', 'كل ملف وكل أمر']
]

const SHARED = 'يشتغل في المجلدات اللي سمحت بها من الإعدادات، ويسألك قبل كل تغيير. اختر مجلدًا هنا أو سوّ جديدًا عشان تمشي عليه الصلاحية اللي تحت.'

const nameOf = (folder: string) => folder.split(/[\\/]/).at(-1) ?? folder

/** تحت خانة الكتابة: وين يبني الحساب برنامجك. */
export function WorkButton() {
  const work = useStore((s) => s.detail?.work)
  const setDialog = useStore((s) => s.setDialog)
  const label = work?.off ? 'البناء موقّف' : work?.ready && work.folder ? nameOf(work.folder) : 'المشروع'
  return (
    <button className="work-btn" title={work?.ready && work.folder ? `يبني في: ${work.folder}` : 'وين يبني الحساب برنامجك، ووش مسموح له'} onClick={() => setDialog({ type: 'work' })}>
      <Hammer size={14} strokeWidth={1.75} aria-hidden />
      <span className="sr-only">المشروع: </span>
      <bdi className="work-name">{label}</bdi>
    </button>
  )
}

/** تنزّل اللي انبنى من نص المحادثة، بدون ما تدور على مجلده. */
export function FilesButton({ className }: { className: string }) {
  const setDialog = useStore((s) => s.setDialog)
  return (
    <button className={className} onClick={() => setDialog({ type: 'files' })}>
      <Download size={14} strokeWidth={1.75} aria-hidden />
      نزّل الملفات
    </button>
  )
}

const sizeOf = (n: number) => (n < 1024 ? `${n} B` : n < 1024 ** 2 ? `${Math.round(n / 1024)} KB` : n < 1024 ** 3 ? `${(n / 1024 ** 2).toFixed(1)} MB` : `${(n / 1024 ** 3).toFixed(1)} GB`)

export function FilesPanel({ onDone }: { onDone: () => void }) {
  const threadId = useStore((s) => s.activeThreadId)
  const toast = useStore((s) => s.toast)
  const [found, setFound] = useState<{ files: OutputFile[]; total: number } | null>(null)
  const [problem, setProblem] = useState('')
  const [saving, setSaving] = useState<string | null>(null)
  useEffect(() => {
    if (threadId) void api.work.files(threadId).then(setFound, (e) => setProblem(errorText(e)))
  }, [threadId])
  const save = async (name?: string) => {
    if (!threadId || saving !== null) return
    setSaving(name ?? '')
    try {
      const got = await api.work.save(threadId, name)
      toast(`نزل في التنزيلات: \u2068${got.name}\u2069`)
      if (got.missed.length > 0) toast(`${num(got.missed.length)} ملف ما دخل لأنه مقفول أو ما انقرأ، منها: \u2068${got.missed[0]}\u2069`, 'error')
    } catch (e) {
      toast(errorText(e), 'error')
    } finally {
      setSaving(null)
    }
  }
  return (
    <div className="work-panel">
      {problem ? (
        <p className="modal-text">{problem}</p>
      ) : !found ? (
        <p className="modal-text" role="status">
          يقرأ الملفات…
        </p>
      ) : (
        <>
          <p className="modal-text">
            الجاهز أول، ثم الأحدث. {found.total > found.files.length ? `هذي ${num(found.files.length)} من ${num(found.total)} ملف، والباقي داخل الـ ZIP.` : ''}
          </p>
          {found.files.length === 0 && <p className="muted-text">المجلد فاضي للحين.</p>}
          <ul className="out-files">
            {found.files.map((f) => (
              <li key={f.name} className={f.ready ? 'out-ready' : undefined}>
                <bdi dir="ltr" title={f.name}>
                  {f.name}
                </bdi>
                <span className="muted-text" dir="ltr">
                  {sizeOf(f.size)}
                </span>
                <button className="icon-btn icon-btn-sm2" aria-label={`نزّل ${f.name}`} title="نزّله" disabled={saving !== null} onClick={() => void save(f.name)}>
                  <Download size={14} strokeWidth={1.75} aria-hidden />
                </button>
              </li>
            ))}
          </ul>
          <p className="muted-text out-note">الـ ZIP بدون المكتبات اللي تنزل من جديد، وبدون ملفات الأسرار مثل <bdi dir="ltr">.env</bdi>.</p>
        </>
      )}
      <div className="modal-actions">
        <button className="btn btn-primary" disabled={!found?.files.length || saving !== null} onClick={() => void save()}>
          {saving === '' ? 'يجهّز الملف…' : 'نزّل المشروع كامل ZIP'}
        </button>
        <button className="btn" onClick={onDone}>
          تمام
        </button>
      </div>
    </div>
  )
}

export function WorkPanel({ onDone }: { onDone: () => void }) {
  const threadId = useStore((s) => s.activeThreadId)
  const work = useStore((s) => s.detail?.work)
  const profiles = useStore((s) => s.profiles)
  const activeId = useStore((s) => s.settings?.activeProfileId)
  const toast = useStore((s) => s.toast)
  const [name, setName] = useState('')
  const [working, setWorking] = useState(false)
  const [usual, setUsual] = useState<WorkLevel>('edits')
  useEffect(() => void api.work.usual().then(setUsual, () => undefined), [])
  const active = profiles.find((p) => p.id === activeId)
  const others = active ? takeOvers(active, profiles, null) : []
  const level = work?.level ?? usual
  const titleOf = (l: WorkLevel) => LEVELS.find(([v]) => v === l)?.[1]

  /** محادثة جديدة ما انحفظت للحين: ننشئها أول. */
  const act = async (fn: (id: string) => Promise<unknown>) => {
    setWorking(true)
    try {
      let id = threadId
      if (!id) {
        id = (await api.threads.create(INBOX)).id
        // اللي كتبته وأرفقته قبل ما تنفتح المحادثة ينتقل معك.
        const to = id
        useStore.setState((s) => ({ drafts: { ...s.drafts, [to]: s.drafts[''] ?? '', '': '' }, attachments: { ...s.attachments, [to]: s.attachments[''] ?? [], '': [] } }))
        await useStore.getState().openThread(id)
      }
      const out = await fn(id)
      const detail = await api.threads.get(id)
      if (useStore.getState().activeThreadId === id) useStore.setState({ detail })
      return out
    } catch (e) {
      toast(errorText(e), 'error')
      return null
    } finally {
      setWorking(false)
    }
  }

  return (
    <div className="work-panel">
      <p className="modal-text">
        قل للحساب «ابنِ لي…» وهو يشتغل هنا على طول. كل محادثة لها مجلدها، وكل الحسابات اللي فيها تشتغل عليه.
      </p>

      <div className="work-where">
        {work?.folder ? (
          <>
            <bdi dir="ltr" className="work-path">
              {work.folder}
            </bdi>
            {!work.ready && <span className="muted-text">{work.lost ? 'المجلد انحذف أو انتقل من مكانه. اختر غيره عشان يكمل البناء.' : work.shared ? SHARED : 'ينعمل أول ما يبدأ البناء'}</span>}
          </>
        ) : (
          <span className="muted-text">{work?.shared ? SHARED : 'مجلد جديد ينعمل لحاله أول ما يبدأ البناء.'}</span>
        )}
        <div className="card-actions">
          {work?.ready && threadId && (
            <button className="btn btn-sm" disabled={working} onClick={() => void act((id) => api.work.open(id))}>
              <FolderOpen size={14} strokeWidth={1.75} aria-hidden />
              افتح المجلد
            </button>
          )}
          {work?.ready && threadId && <FilesButton className="btn btn-sm" />}
          <button className="btn btn-sm" disabled={working} onClick={() => void act((id) => api.work.folder(id))}>
            اختر مجلد مشروع عندك
          </button>
        </div>
        <form
          className="work-new"
          onSubmit={(e) => {
            e.preventDefault()
            if (name.trim()) void act((id) => api.work.folder(id, name)).then((ok) => ok && setName(''))
          }}
        >
          <label htmlFor="work-name" className="sr-only">
            اسم مجلد جديد بالإنجليزي
          </label>
          <input id="work-name" className="field field-sm" dir="ltr" maxLength={40} placeholder="my-app" value={name} onChange={(e) => setName(e.target.value)} />
          <button className="btn btn-sm" disabled={working || !name.trim()}>
            مجلد جديد
          </button>
        </form>
      </div>

      <fieldset className="work-levels" disabled={working}>
        <legend>وش مسموح له؟</legend>
        {LEVELS.map(([value, title, hint]) => (
          <label key={value} className="work-level">
            <input type="radio" name="work-level" value={value} checked={level === value} onChange={() => void act((id) => api.work.level(id, value))} />
            <span>
              {title}
              <small>{hint}</small>
            </span>
          </label>
        ))}
        <p className="work-usual muted-text">
          المحادثات الجديدة تبدأ بـ«{titleOf(usual)}».
          {level !== usual && (
            <button type="button" className="btn btn-sm" onClick={() => void act((id) => api.work.level(id, level, true)).then((ok) => ok && setUsual(level))}>
              خلّها تبدأ بـ«{titleOf(level)}»
            </button>
          )}
        </p>
      </fieldset>

      {others.length > 0 && (
        <label className="work-next">
          <span>إذا خلص الحد في هذه المحادثة</span>
          <select className="select" disabled={working} value={work?.next ?? ''} onChange={(e) => void act((id) => api.work.next(id, e.target.value || null))}>
            <option value="">مثل الإعدادات</option>
            {others.map((p) => (
              <option key={p.id} value={p.id}>
                يكمل {profileLabel(p)}
                {active && canTakeOver(active, p) ? '' : ' (بضغطة منك)'}
              </option>
            ))}
          </select>
        </label>
      )}

      <div className="modal-actions">
        <button className="btn btn-primary" onClick={onDone}>
          تمام
        </button>
        <button className="btn" disabled={working} onClick={() => void act((id) => api.work.off(id, !work?.off))}>
          {work?.off ? 'شغّل البناء هنا' : 'وقّف البناء هنا'}
        </button>
      </div>
    </div>
  )
}
