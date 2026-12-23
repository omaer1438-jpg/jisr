import { useCallback, useEffect, useState } from 'react'
import { createPortal } from 'react-dom'
import { Bot, ChevronDown, Plus, Trash2, X } from 'lucide-react'
import { effortOf, withOwn } from '../../shared/rules'
import { activeTeam, fromPreset, LANES, MAX_JOB, MAX_MEMBERS, MAX_ROLE, PRESETS, ROLES, startProblem, teamOf, withoutMember } from '../../shared/team'
import type { TeamMember } from '../../shared/types'
import { api, useStore, type Profile } from '../store'
import { effortName, num, profileLabel, providerColor } from '../format'
import { completeModels, modelGroups, versionHint } from './ModelPicker'
import { Menu, type MenuState } from './Sidebar'
import { Toggle } from './Toggle'

// لوحة الوكلاء على اليسار: تضيف وتشيل وتوقّف، ولكل وكيل حسابه ونموذجه وجهده ومهمته.

const ICON = { size: 15, strokeWidth: 1.75, 'aria-hidden': true } as const

export function Agents() {
  const show = useStore((s) => s.ready && s.mode === 'duo' && s.agentsOpen && !s.canvas && !s.board && s.profiles.length > 0 && !!s.settings)
  return show ? <Panel /> : null
}

function Panel() {
  const profiles = useStore((s) => s.profiles)
  const settings = useStore((s) => s.settings)!
  const busy = useStore((s) => (s.detail ? !!s.busy[s.detail.thread.id] : false))
  const patchSettings = useStore((s) => s.patchSettings)
  const setAgentsOpen = useStore((s) => s.setAgentsOpen)
  const [open, setOpen] = useState<number | null>(null)
  const [menu, setMenu] = useState<MenuState | null>(null)
  const closeMenu = useCallback(() => setMenu(null), [])

  const team = teamOf(settings, profiles)
  const on = activeTeam(team)
  const sequential = settings.duoKind === 'sequential'
  const custom = settings.teamTalk === 'custom'
  /** أرقام اللي يكتبون الآن من أعضاء الفريق الشغال. */
  const working = useStore((s) => (s.detail?.messages ?? []).filter((x) => x.status === 'streaming' && x.runId && x.lane).map((x) => LANES.indexOf(x.lane!)).join())
  const problem = startProblem(team, settings.duoKind)
  const save = (next: TeamMember[]): void => void patchSettings({ team: next })

  const add = (x: Pick<TeamMember, 'role' | 'job' | 'reviews'>): void => {
    // نفس الدور مرتين: أول رقم فاضي بعده، عشان يعرفون بعض.
    const taken = new Set(team.map((m) => m.role))
    let role = x.role
    for (let n = 2; taken.has(role); n++) role = `${x.role} ${num(n)}`
    save([...team, { ...x, role, profileId: settings.activeProfileId && profiles.some((p) => p.id === settings.activeProfileId) ? settings.activeProfileId : profiles[0].id }])
    setOpen(team.length)
  }

  return (
    <aside className="agents" aria-label="الوكلاء">
      <div className="agents-head">
        <Bot size={16} strokeWidth={1.75} aria-hidden />
        <h2>الوكلاء</h2>
        <span className="muted-text">
          {num(on.length)} من {num(team.length)} يشتغلون
        </span>
        <button className="icon-btn icon-btn-sm2" aria-label="اقفل لوحة الوكلاء" title="اقفلها" onClick={() => setAgentsOpen(false)}>
          <X size={16} strokeWidth={1.75} aria-hidden />
        </button>
      </div>

      <div className="agents-body">
        <ul className="agent-list" aria-label="أعضاء الفريق">
          {team.map((m, i) => (
            <AgentCard
              key={i}
              index={i}
              m={m}
              team={team}
              custom={custom}
              profiles={profiles}
              disabled={busy}
              working={!m.off && working.split(',').includes(String(team.slice(0, i).filter((x) => !x.off).length))}
              open={open === i}
              onOpen={() => setOpen(open === i ? null : i)}
              onChange={(next) => save(team.map((x, j) => (j === i ? next : x)))}
              onRemove={
                team.length > 1
                  ? () => {
                      setOpen(null)
                      save(withoutMember(team, i))
                    }
                  : null
              }
            />
          ))}
        </ul>
        {team.length < MAX_MEMBERS && (
          <button
            className="agent-add"
            disabled={busy}
            aria-haspopup="menu"
            onClick={(e) => {
              const r = e.currentTarget.getBoundingClientRect()
              setMenu({
                x: r.left,
                y: r.bottom + 4,
                title: 'وش دوره؟',
                items: [...ROLES.map((x) => ({ label: x.role, icon: Bot, run: () => add(x) })), { label: 'وكيل فاضي، أكتب مهمته', icon: Plus, run: () => add({ role: 'وكيل', job: '', reviews: false }) }]
              })
            }}
          >
            <Plus size={16} strokeWidth={1.75} aria-hidden />
            أضف وكيل
          </button>
        )}
        {problem && (
          <p className="agents-problem" role="status">
            {problem}
          </p>
        )}

        <div className="agents-options">
          <label className="agent-field">
            <span>فريق جاهز</span>
            <select
              className="select select-sm"
              value=""
              disabled={busy}
              onChange={(e) => {
                const preset = PRESETS.find((p) => p.id === e.target.value)
                if (!preset) return
                setOpen(null)
                void patchSettings({ team: fromPreset(preset, profiles, team), duoKind: preset.kind })
              }}
            >
              <option value="">اختر…</option>
              {PRESETS.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.label}
                </option>
              ))}
            </select>
          </label>
          <div className="agent-field">
            <span>المود</span>
            <div className="segmented" role="group" aria-label="طريقة الشغل">
              <button aria-pressed={sequential} title="واحد يخلص ثم يبدأ اللي بعده" onClick={() => void patchSettings({ duoKind: 'sequential' })} disabled={busy}>
                بالترتيب
              </button>
              <button aria-pressed={!sequential} title="كلهم يبدؤون في نفس اللحظة، حتى المراجع" onClick={() => void patchSettings({ duoKind: 'parallel' })} disabled={busy}>
                معًا
              </button>
            </div>
          </div>
          <div className="agent-field">
            <span>التواصل</span>
            <div className="segmented" role="group" aria-label="التواصل بين الأعضاء">
              <button aria-pressed={!custom} onClick={() => void patchSettings({ teamTalk: 'all' })} disabled={busy} title="كل وكيل يوصله شغل الكل، ويقدر يسأل أي واحد">
                الكل مع الكل
              </button>
              <button aria-pressed={custom} onClick={() => void patchSettings({ teamTalk: 'custom' })} disabled={busy} title="تحدد تحت كل وكيل مين يوصله شغلهم">
                أنا أحدد
              </button>
            </div>
          </div>
          {on.some((m) => m.reviews) && (
            <label className="agent-field">
              <span>حد الجولات</span>
              <select className="select select-sm" value={settings.duoRounds} disabled={busy} onChange={(e) => void patchSettings({ duoRounds: Number(e.target.value) })}>
                {[1, 2, 3, 4, 5, 6].map((n) => (
                  <option key={n} value={n}>
                    {num(n)}
                  </option>
                ))}
              </select>
            </label>
          )}
        </div>
      </div>
      {menu && createPortal(<Menu menu={menu} onClose={closeMenu} />, document.body)}
    </aside>
  )
}

function AgentCard(p: {
  index: number
  m: TeamMember
  team: TeamMember[]
  custom: boolean
  profiles: Profile[]
  disabled: boolean
  /** يكتب الآن في الفريق الشغال. */
  working: boolean
  open: boolean
  onOpen: () => void
  onChange: (m: TeamMember) => void
  onRemove: (() => void) | null
}) {
  const { m, index } = p
  const setDialog = useStore((s) => s.setDialog)
  const refreshProfiles = useStore((s) => s.refreshProfiles)
  const [role, setRole] = useState(m.role)
  const [job, setJob] = useState(m.job)
  useEffect(() => setRole(m.role), [m.role])
  useEffect(() => setJob(m.job), [m.job])
  const profile = p.profiles.find((x) => x.id === m.profileId)!
  const used = withOwn(profile, m)
  const effort = effortOf(used)
  const model = profile.models.find((x) => x.id === used.model)?.label ?? used.model
  const label = m.role || `الوكيل ${num(index + 1)}`
  const commit = (patch: Partial<TeamMember>): void => {
    const next = { ...m, ...patch }
    if (JSON.stringify(next) !== JSON.stringify(m)) p.onChange(next)
  }

  useEffect(() => {
    if (p.open) completeModels(profile)
  }, [p.open, profile.id])

  const pickModel = (id: string): void => {
    if (id !== '+') return commit({ model: id || undefined })
    setDialog({
      type: 'text',
      title: `إصدار ثاني لـ${label}`,
      label: 'رقم الإصدار',
      value: '',
      confirmLabel: 'استخدمه',
      max: 80,
      hint: versionHint(profile),
      action: async (value) => {
        const added = await api.profiles.addModel(profile.id, value)
        await refreshProfiles()
        commit({ model: added })
      }
    })
  }

  return (
    <li className={`agent${m.off ? ' agent-off' : ''}${m.reviews ? ' agent-review' : ''}`}>
      <div className="agent-top">
        <button className="agent-name" aria-expanded={p.open} aria-label={`إعدادات ${label}`} onClick={p.onOpen}>
          <span className="dot dot-8" style={{ background: providerColor[profile.provider] }} aria-hidden="true" />
          <span className="agent-lines">
            <strong>{label}</strong>
            <span className="muted-text">{profileLabel(profile)}</span>
            <span className="muted-text">
              <bdi>{model}</bdi>
              {effort.chosen && ` · ${effortName(effort.chosen)}`}
              {m.reviews && ' · يراجع'}
            </span>
            {p.working && <span className="agent-working">يشتغل الآن</span>}
          </span>
          <ChevronDown {...ICON} className="agent-arrow" />
        </button>
        <Toggle on={!m.off} label={`تشغيل ${label}`} disabled={p.disabled} onChange={(on) => commit({ off: on ? undefined : true })} />
        {p.onRemove && (
          <button className="icon-btn icon-btn-sm2" aria-label={`شيل ${label} من الفريق`} title="شيله" disabled={p.disabled} onClick={p.onRemove}>
            <Trash2 {...ICON} />
          </button>
        )}
      </div>

      {p.open && (
        <div className="agent-more">
          <label className="agent-field">
            <span>الدور</span>
            <input
              className="field field-sm"
              value={role}
              maxLength={MAX_ROLE}
              disabled={p.disabled}
              aria-label={`اسم دور العضو ${num(index + 1)}`}
              onChange={(e) => setRole(e.target.value)}
              onBlur={() => commit({ role })}
              onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()}
            />
          </label>
          <label className="agent-field">
            <span>الحساب</span>
            <select
              className="select select-sm"
              value={m.profileId}
              disabled={p.disabled}
              aria-label={`حساب ${label}`}
              // نموذج حساب ما ينفع لحساب ثاني.
              onChange={(e) => commit({ profileId: e.target.value, model: undefined, effort: undefined })}
            >
              {p.profiles.map((x) => (
                <option key={x.id} value={x.id}>
                  {profileLabel(x)}
                </option>
              ))}
            </select>
          </label>
          <label className="agent-field">
            <span>النموذج</span>
            <select className="select select-sm" value={m.model && profile.models.some((x) => x.id === m.model) ? m.model : ''} disabled={p.disabled} aria-label={`نموذج ${label}`} onChange={(e) => pickModel(e.target.value)}>
              <option value="">نموذج الحساب ({profile.models.find((x) => x.id === profile.model)?.label ?? profile.model})</option>
              {modelGroups(profile.models).map((g) => (
                <optgroup key={g.title} label={g.title}>
                  {g.list.map((x) => (
                    <option key={x.id} value={x.id}>
                      {x.label}
                      {x.note ? ` (${x.note})` : ''}
                    </option>
                  ))}
                </optgroup>
              ))}
              <option value="+">إصدار ثاني…</option>
            </select>
          </label>
          {effort.levels.length > 0 && (
            <label className="agent-field">
              <span>الجهد</span>
              <select className="select select-sm" value={m.effort && effort.levels.includes(m.effort) ? m.effort : ''} disabled={p.disabled} aria-label={`جهد ${label}`} onChange={(e) => commit({ effort: e.target.value || undefined })}>
                <option value="">جهد الحساب{profile.effort && effort.levels.includes(profile.effort) ? ` (${effortName(profile.effort)})` : ''}</option>
                {effort.levels.map((l) => (
                  <option key={l} value={l}>
                    {effortName(l)}
                  </option>
                ))}
              </select>
            </label>
          )}
          <textarea
            className="member-job"
            rows={4}
            value={job}
            maxLength={MAX_JOB}
            disabled={p.disabled}
            placeholder="وش يسوي؟ مثلًا: يبني الواجهة فوق شغل المبرمج"
            aria-label={`مهمة ${label}`}
            onChange={(e) => setJob(e.target.value)}
            onBlur={() => commit({ job })}
          />
          <label className="member-check">
            <input type="checkbox" checked={m.reviews} disabled={p.disabled} onChange={(e) => commit({ reviews: e.target.checked })} />
            يراجع شغل الباقين
          </label>
        </div>
      )}
      {p.custom && p.team.length > 1 && (
        <div className="member-hears" role="group" aria-label={`مين يوصل شغله لـ${label}`}>
          <span className="muted-text">يستلم من:</span>
          {p.team.map((x, j) =>
            j === index ? null : (
              <button
                key={j}
                className="chip"
                aria-pressed={!m.hears || m.hears.includes(j)}
                disabled={p.disabled}
                onClick={() => {
                  const now = m.hears ?? p.team.map((_, k) => k).filter((k) => k !== index)
                  commit({ hears: now.includes(j) ? now.filter((k) => k !== j) : [...now, j].sort() })
                }}
              >
                {x.role || `الوكيل ${num(j + 1)}`}
              </button>
            )
          )}
        </div>
      )}
    </li>
  )
}
