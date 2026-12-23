import { useEffect, useState, type ReactNode } from 'react'
import { Bot, Square } from 'lucide-react'
import { effortOf, withOwn } from '../../shared/rules'
import { activeTeam, LANES, startProblem, teamOf } from '../../shared/team'
import { attachmentText } from '../../shared/attachments'
import type { DuoKind, TeamMember } from '../../shared/types'
import { api, useStore, type Message, type Profile, type Run } from '../store'
import { effortName, num, profileLabel, providerColor, providerName, tokens } from '../format'
import { Markdown } from './Markdown'
import { UserText } from './RichText'
import { Writing } from './Writing'

// شغل الفريق جولة بجولة. الوكلاء نفسهم تحددهم من اللوحة على اليسار (Agents).

const ICON = { size: 14, strokeWidth: 1.75, 'aria-hidden': true } as const

export function DuoView() {
  const profiles = useStore((s) => s.profiles)
  const settings = useStore((s) => s.settings)
  const detail = useStore((s) => s.detail)
  const busy = useStore((s) => (s.detail ? !!s.busy[s.detail.thread.id] : false))
  const agentsOpen = useStore((s) => s.agentsOpen && !s.canvas && !s.board)
  const setAgentsOpen = useStore((s) => s.setAgentsOpen)
  const setMode = useStore((s) => s.setMode)
  const setView = useStore((s) => s.setView)

  if (profiles.length === 0) {
    return (
      <div className="duo duo-empty">
        <p className="empty-text">الفريق يحتاج حسابًا واحدًا على الأقل. الحساب الواحد يقدر يلعب أكثر من دور.</p>
        <button className="btn btn-primary" onClick={() => setView('settings', 'accounts')}>
          أضف حسابًا
        </button>
      </div>
    )
  }
  if (!settings) return null

  const all = teamOf(settings, profiles)
  const team = activeTeam(all)
  const problem = startProblem(all, settings.duoKind)
  const runs = detail?.runs ?? []
  const messages = detail?.messages ?? []

  return (
    <div className="duo">
      <div className="duo-bar anim-fade">
        <div className="duo-desc">
          {problem ?? describe(team, settings.duoKind === 'sequential')}
          {!problem && <Estimate threadId={detail?.thread.id ?? null} members={team} rounds={settings.duoRounds} kind={settings.duoKind} />}
        </div>
        {!agentsOpen && (
          <button className="btn btn-outline" onClick={() => setAgentsOpen(true)}>
            <Bot {...ICON} />
            الوكلاء
          </button>
        )}
        <button
          className="btn btn-outline"
          onClick={() => (busy && detail ? void api.duo.stop(detail.thread.id) : setMode('chat'))}
          title={busy ? 'إيقاف الفريق الآن' : 'رجوع للمحادثة العادية'}
        >
          <Square {...ICON} />
          إيقاف
        </button>
      </div>

      <div className="runs">
        {runs.length === 0 && <p className="duo-hint">اكتب رسالة للفريق في الأسفل.</p>}
        {runs.map((run) => (
          <RunBlock key={run.id} run={run} messages={messages.filter((m) => m.runId === run.id)} />
        ))}
      </div>
    </div>
  )
}

function describe(team: TeamMember[], sequential: boolean): string {
  const name = (m: TeamMember): string => m.role
  const workers = team.filter((m) => !m.reviews).map(name)
  const reviewers = team.filter((m) => m.reviews).map(name)
  if (!sequential) {
    const all = team.map(name)
    if (all.length === 1) return `${all[0]} يشتغل`
    return `${all.join(' و')} يشتغلون معًا في نفس اللحظة${reviewers.length ? '، ويتبادلون شغلهم وملاحظاتهم كل جولة' : ''}`
  }
  const doing = workers.join(' ثم ')
  return reviewers.length ? `${doing}، و${reviewers.join(' و')} ${reviewers.length > 1 ? 'يراجعون' : 'يراجع'} بعد كل جولة` : doing
}

function Estimate({ threadId, members, rounds, kind }: { threadId: string | null; members: TeamMember[]; rounds: number; kind: DuoKind }) {
  const [value, setValue] = useState<{ requests: number; tokens: number } | null>(null)
  const count = useStore((s) => s.detail?.messages.length ?? 0)
  const attached = useStore((s) => s.attachments[s.activeThreadId ?? ''])
  const shape = members.map((m) => (m.reviews ? 'r' : 'w')).join('')
  useEffect(() => {
    if (!threadId) return
    let alive = true
    void api.duo.estimate({ threadId, text: (attached ?? []).map(attachmentText).join(''), members: shape.split('').map((c) => ({ profileId: '', role: '', job: '', reviews: c === 'r' })), rounds, kind }).then((v) => alive && setValue(v))
    return () => {
      alive = false
    }
  }, [threadId, shape, rounds, kind, count, attached])
  if (!value) return null
  return (
    <span className="duo-estimate">
      تقديريًا: {value.requests === 1 ? 'طلب واحد' : value.requests === 2 ? 'حتى طلبين' : `حتى ${num(value.requests)} طلبات`}، نحو {tokens(value.tokens)} رمز
    </span>
  )
}

/** ‎« · Opus 5.6 · عالي» */
function using(p: Profile, m: TeamMember): string {
  if (!m.model) return ''
  const effort = effortOf(withOwn(p, m)).chosen
  return ` · ${p.models.find((x) => x.id === m.model)?.label ?? m.model}${effort ? ` · ${effortName(effort)}` : ''}`
}

function RunBlock({ run, messages }: { run: Run; messages: Message[] }) {
  const profiles = useStore((s) => s.profiles)
  const [prompt, ...later] = messages.filter((m) => m.role === 'user')
  const replies = messages.filter((m) => m.role === 'assistant')
  const lastRound = Math.max(1, ...replies.map((m) => m.round ?? 1))
  const lanes = run.members.map((_, i) => LANES[i])
  const rows: ReactNode[] = []

  for (let r = 1; r <= lastRound; r++) {
    const active = run.status === 'running' && r === lastRound
    if (lastRound > 1) {
      rows.push(
        <div key={`r${r}`} className="round-row anim-fade" aria-hidden="true">
          <span className={`round-dot${active ? ' round-active' : ''}`}>{num(r)}</span>
        </div>
      )
    }
    lanes.forEach((lane, i) =>
      rows.push(
        <div key={`${lane}${r}`} className="duo-cell anim-up" data-lane={lane} style={{ animationDelay: `${Math.min(r + i, 8) * 0.08}s` }}>
          {replies
            .filter((m) => m.round === r && m.lane === lane)
            .map((m) => (
              <DuoCard key={m.id} m={m} profiles={profiles} />
            ))}
        </div>
      )
    )
    // رسائلك وهم يشتغلون، تحت الجولة اللي وصلت فيها.
    const mine = later.filter((m) => (m.round ?? 1) === r)
    if (mine.length > 0) {
      rows.push(
        <div key={`m${r}`} className="run-news anim-up">
          {mine.map((m) => (
            <div key={m.id} className="msg-user">
              <UserText text={m.content} />
            </div>
          ))}
        </div>
      )
    }
  }

  return (
    <section className="run">
      {prompt && (
        <div className="duo-prompt anim-up">
          <div className="msg-user">
            <UserText text={prompt.content} />
          </div>
          {run.status === 'stopped' && <span className="meta-note">أوقفت الفريق.</span>}
        </div>
      )}
      <div className="run-grid" style={{ gridTemplateColumns: `repeat(${lanes.length}, minmax(240px, 1fr))` }}>
        {run.members.map((m, i) => {
          const p = profiles.find((x) => x.id === m.profileId)
          return (
            <div key={i} className="lane-head">
              <span className="lane-name">
                <span className="dot dot-8" style={{ background: p ? providerColor[p.provider] : 'var(--border)' }} aria-hidden="true" />
                {m.role}
              </span>
              <span className="lane-role">{p ? `${profileLabel(p)}${using(p, m)}` : 'حساب محذوف'}</span>
            </div>
          )
        })}
        {rows}
      </div>
      <span className="sr-only" aria-live="polite">
        {run.status === 'running' ? 'الفريق يشتغل' : ''}
      </span>
    </section>
  )
}

function DuoCard({ m, profiles }: { m: Message; profiles: Profile[] }) {
  const round = `الجولة ${num(m.round ?? 1)}`
  const name = m.provider ? providerName[m.provider] : ''
  if (m.status === 'error' || m.status === 'waiting') {
    return (
      <div className="duo-card duo-card-stopped">
        <div className="duo-card-label">{round}</div>
        توقف {name}: {m.error}
      </div>
    )
  }
  const from = m.handoffFrom ? profiles.find((p) => p.id === m.handoffFrom) : undefined
  return (
    <div className={`duo-card${m.handoffFrom ? ' duo-card-handoff' : ''}`}>
      <div className="duo-card-label">
        {round}
        {m.handoffFrom && ` · أكمل مكان ${from ? providerName[from.provider] : 'الحساب'}`}
      </div>
      {m.status === 'streaming' && !m.content ? (
        <Writing id={m.id} />
      ) : (
        <>
          <Markdown text={m.content} live={m.status === 'streaming'} id={m.id} />
          {m.status === 'streaming' && <span className="pulse caret" aria-hidden="true">…</span>}
          {m.status === 'stopped' && <span className="meta-note">أوقفته قبل أن يكمل.</span>}
        </>
      )}
    </div>
  )
}
