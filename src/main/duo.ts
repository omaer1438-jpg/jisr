import { canTakeOver, effortOf, withOwn } from '../shared/rules'
import { activeTeam, AT_ONCE, clean, hears, LANES, MAX_ROUNDS, requestsFor, startProblem, teamProblem } from '../shared/team'
import type { DuoKind, DuoStartInput, Lane, Profile, TeamMember, TeamTalk } from '../shared/types'
import { begin, cancelResume, end, generate, setTitleIfNew, stopThread, validText, type Outcome, type Work } from './chat'
import { estimateTokens, providerName, threadTurns, type Turn } from './context'
import { UserError } from './errors'
import { emit } from './events'
import { getProfile, getThread, insertMessage, insertRun, setRunStatus, touchThread } from './repo'

// فريق الوكلاء: من ١ إلى ٨، كل عضو بدوره ومهمته. المنفذون بالترتيب أو معًا،
// والمراجعون بعدهم، وتتكرر الجولات حتى «موافق» أو حد الجولات.

export { MAX_ROUNDS }
const APPROVED = /^\s*(?:\*\*)?\s*(موافق|approved?\b|lgtm\b)/i

interface Member extends TeamMember {
  index: number
  profile: Profile
  lane: Lane
  /** اللي وصله من الباقين من آخر مرة تكلم. */
  inbox: string[]
  /** محادثة هذا العضو مع الفريق: كل عضو يشوف ما يخصه. */
  turns: Turn[]
  briefed: boolean
}

function validate(input: DuoStartInput): { members: Member[]; rounds: number; kind: DuoKind; talk: TeamTalk } {
  if (input.kind !== 'parallel' && input.kind !== 'sequential') throw new UserError('نوع غير معروف.')
  // الصيغة القديمة: حسابان، كاتب ومراجع.
  const old = input as unknown as { a?: string; b?: string }
  const given: TeamMember[] = Array.isArray(input.members)
    ? input.members
    : old.a && old.b
      ? input.kind === 'parallel'
        ? [{ profileId: old.a, role: 'الأول', job: '', reviews: false }, { profileId: old.b, role: 'الثاني', job: '', reviews: false }]
        : [{ profileId: old.a, role: 'الكاتب', job: '', reviews: false }, { profileId: old.b, role: 'المراجع', job: '', reviews: true }]
      : []
  const problem = teamProblem(given) ?? startProblem(given)
  if (problem) throw new UserError(problem)
  const members = activeTeam(given).map((m, i) => {
    const profile = getProfile(m.profileId)
    if (!profile) throw new UserError('حساب أحد أعضاء الفريق ما عاد موجود. اختر غيره.')
    return { ...clean(m, i), index: i, profile, lane: LANES[i], inbox: [], turns: [], briefed: false }
  })
  const rounds = Math.round(Number(input.rounds))
  if (!Number.isFinite(rounds) || rounds < 1 || rounds > MAX_ROUNDS) throw new UserError('حد الجولات من ١ إلى ٦.')
  return { members, rounds, kind: input.kind, talk: input.talk === 'custom' ? 'custom' : 'all' }
}

export function startDuo(input: DuoStartInput): void {
  const thread = getThread(input.threadId)
  if (!thread) throw new UserError('المحادثة غير موجودة.')
  const { content: text, title } = validText(input.text, input.before)
  const { members, rounds, kind, talk } = validate(input)
  const w = begin(thread.id)
  let runId: string
  let promptSeq: number
  try {
    cancelResume(thread.id)
    const r = insertRun({
      threadId: thread.id,
      kind,
      a: members[0].profileId,
      b: (members[1] ?? members[0]).profileId,
      maxRounds: rounds,
      members: members.map(({ profileId, role, job, reviews, hears: h, profile, model, effort }) => {
        // النموذج والجهد كما اشتغلوا فعلًا، حتى لو غيّرتهم بعدين.
        const used = withOwn(profile, { model, effort })
        const level = effortOf(used).chosen
        return { profileId, role, job, reviews, model: used.model, ...(level ? { effort: level } : {}), ...(h ? { hears: h } : {}) }
      })
    })
    runId = r.id
    const prompt = insertMessage({ threadId: thread.id, role: 'user', content: text, profileId: members[0].profileId, runId: r.id, round: 1 })
    promptSeq = prompt.seq
    setTitleIfNew(thread.id, title)
    touchThread(thread.id)
    emit({ type: 'run', run: r })
    emit({ type: 'message', message: prompt })
    emit({ type: 'threads' })
  } catch (e) {
    end(thread.id)
    throw e
  }

  void (async () => {
    try {
      await team({ threadId: thread.id, runId, members, base: threadTurns(thread.id, promptSeq), text, rounds, kind, talk, w })
    } finally {
      emit({ type: 'run', run: setRunStatus(runId, w.cancelled ? 'stopped' : 'done') })
      emit({ type: 'threads' })
      end(thread.id)
    }
  })()
}

export function stopDuo(threadId: string): void {
  stopThread(threadId)
}

const user = (content: string): Turn => ({ role: 'user', content, provider: null, seq: 0 })
const said = (content: string, p: Profile): Turn => ({ role: 'assistant', content, provider: p.provider, seq: 0 })
const who = (m: Member, all: Member[]): string => {
  const same = all.filter((x) => x.role === m.role).length > 1
  return `«${m.role}»${same ? ` (${providerName[m.profile.provider]})` : ''}`
}

/** مع مين يقدر يتكلم: اللي يستلم منهم. */
const contacts = (m: Member, t: Pick<TeamRun, 'members' | 'talk'>): Member[] => t.members.filter((x) => hears(t.members, m.index, x.index, t.talk))

/** تعريف الفريق، يوصل لكل عضو مرة وحدة في أول رسالة له. */
function brief(m: Member, t: TeamRun): string {
  const all = t.members
  const roster = all.map((x) => `- ${who(x, all)}${x.job ? `: ${x.job}` : ''}${x.reviews ? ' (يراجع)' : ''}`).join('\n')
  const can = contacts(m, t)
  if (all.length === 1) return `${m.job ? `[دورك: ${m.role}. مهمتك: ${m.job}]\n\n` : ''}${t.text}`
  return (
    `[أنت في فريق من ${all.length} داخل جسر]\n${roster}\n\n` +
    `أنت ${who(m, all)}. ${m.job ? `مهمتك: ${m.job}` : 'رد على طلب المستخدم بأفضل ما عندك.'}\n` +
    `اشتغل على جزئك أنت، وابنِ على شغل الباقين بدل ما تعيده من الصفر.` +
    (can.length
      ? `\nيوصلك شغل: ${can.map((x) => who(x, all)).join('، ')}. وتقدر تسأل واحد منهم مباشرة: اكتب في سطر لحاله @اسم-الدور: سؤالك، ويوصلك رده قبل ما تكمل.`
      : '\nما يوصلك شغل أحد من الفريق: اشتغل من طلب المستخدم.') +
    `\n\n[طلب المستخدم]\n${t.text}`
  )
}

interface TeamRun {
  threadId: string
  runId: string
  members: Member[]
  base: Turn[]
  text: string
  rounds: number
  kind: DuoKind
  talk: TeamTalk
  w: Work
}

/** «@الواجهة: سؤال» في سطر لحاله. */
const DIRECT = /^[ \t]*\*{0,2}@([^:：،\n*]{1,40}?)\*{0,2}[ \t]*[:：،][ \t]*(.+)$/m
const MAX_ASKS = 6

/** كلهم معًا، وما يزيد الشغال في نفس اللحظة عن الحد. الترتيب محفوظ. */
async function pooled<T, R>(list: T[], limit: number, run: (x: T) => Promise<R>): Promise<R[]> {
  const out: R[] = []
  let next = 0
  await Promise.all(
    Array.from({ length: Math.min(limit, list.length) }, async () => {
      while (next < list.length) {
        const i = next++
        out[i] = await run(list[i])
      }
    })
  )
  return out
}

async function team(t: TeamRun): Promise<void> {
  const workers = t.members.filter((m) => !m.reviews)
  const reviewers = t.members.filter((m) => m.reviews)
  let asks = 0

  /** يوصل كلامه لكل اللي يستلمون منه. */
  const deliver = (from: Member, label: string, content: string): void => {
    for (const x of t.members) if (hears(t.members, x.index, from.index, t.talk)) x.inbox.push(`[${label} ${who(from, t.members)}]\n${content}`)
  }

  const ask = async (m: Member, content: string, round: number): Promise<Outcome> => {
    const mail = m.inbox.splice(0).join('\n\n')
    const prompt = [m.briefed ? '' : brief(m, t), mail, content].filter(Boolean).join('\n\n') || 'الحين سوّ جزءك من طلب المستخدم، وأرسل شغلك كاملًا.'
    m.briefed = true
    const out = await generate({ threadId: t.threadId, profile: m.profile, own: m, work: t.w, turns: [...t.base, ...m.turns, user(prompt)], runId: t.runId, round, lane: m.lane })
    m.turns.push(user(prompt))
    if (out.ok) m.turns.push(said(out.message.content, m.profile))
    return out
  }

  /** يشتغل، وإذا سأل عضو ثاني مباشرة: يجيه الرد ويكمل. */
  const work = async (m: Member, content: string, round: number): Promise<Outcome> => {
    let out = await ask(m, content, round)
    for (let n = 0; out.ok && n < 2 && asks < MAX_ASKS && !t.w.cancelled; n++) {
      const q = DIRECT.exec(out.message.content)
      const target = q ? contacts(m, t).find((x) => x.role === q[1].trim()) : undefined
      if (!q || !target) break
      asks++
      const answer = await ask(target, `[سؤال لك من ${who(m, t.members)}]\n${q[2].trim()}\n\nرد عليه مباشرة وباختصار.`, round)
      if (!answer.ok) break
      out = await ask(m, `[رد ${who(target, t.members)}]\n${answer.message.content}\n\nكمّل شغلك، وأرسل نسختك كاملة.`, round)
    }
    return out
  }

  /** توقف حسابه: عضو بحساب يقدر يكمل مكانه (مزوّد ثانٍ أو طريقة دفع ثانية) يسوي نفس المهمة، وتنتهي الجولات. */
  const takeOver = async (m: Member, round: number): Promise<void> => {
    const other = t.members.find((x) => canTakeOver(m.profile, x.profile))
    if (!other || t.w.cancelled) return
    await generate({ threadId: t.threadId, profile: other.profile, own: other, work: t.w, turns: [...t.base, ...m.turns], runId: t.runId, round, lane: other.lane, auto: true, handoffFrom: m.profileId })
  }

  for (let round = 1; round <= t.rounds; round++) {
    if (t.w.cancelled) return
    const apply = round > 1 ? 'طبّق اللي يخصك من الملاحظات، وأرسل نسختك كاملة.' : ''

    if (t.kind === 'parallel') {
      // معًا: كلهم يبدؤون من نفس النقطة، وشغلهم يوصل بعضهم بعد ما يخلصون.
      const outs = await pooled(workers, AT_ONCE, async (m) => ({ m, out: await work(m, apply, round) }))
      let done = 0
      for (const { m, out } of outs) {
        if (out.ok) {
          deliver(m, 'من', out.message.content)
          done++
        } else if (out.stop) return void (await takeOver(m, round))
      }
      if (done === 0) return
    } else {
      for (const m of workers) {
        if (t.w.cancelled) return
        const out = await work(m, apply, round)
        if (!out.ok) return void (out.stop ? await takeOver(m, round) : undefined)
        deliver(m, 'من', out.message.content)
      }
    }

    // آخر جولة نسخة المنفذين نهائية، إلا إذا ما راجعهم أحد أبدًا.
    if (reviewers.length === 0 || t.w.cancelled || (round === t.rounds && t.rounds > 1)) return
    const notes: string[] = []
    for (const r of reviewers) {
      if (t.w.cancelled) return
      const out = await work(r, `راجع شغل الفريق${round > 1 ? ` بعد الجولة ${round}` : ''}، وأعط كل عضو ملاحظاته باسمه. إذا ما فيه شيء اكتب في أول سطر: موافق`, round)
      if (!out.ok) return
      notes.push(out.message.content)
      deliver(r, 'ملاحظات', out.message.content)
    }
    if (notes.every((n) => APPROVED.test(n))) return
  }
}

/** التكلفة التقديرية قبل البدء: عدد الطلبات والرموز. */
export function estimate(input: { threadId: string; text: string; members: Pick<TeamMember, 'reviews'>[]; rounds: number }): { requests: number; tokens: number } {
  const rounds = Math.min(MAX_ROUNDS, Math.max(1, Math.round(Number(input.rounds)) || 1))
  const members = Array.isArray(input.members) && input.members.length ? input.members : [{ reviews: false }, { reviews: true }]
  const base = threadTurns(input.threadId).reduce((n, t) => n + estimateTokens(t.content), 0) + estimateTokens(String(input.text ?? ''))
  const REPLY = 1_200
  const requests = requestsFor(members, rounds)
  let tokens = 0
  for (let i = 0; i < requests; i++) tokens += base + REPLY * (i + 1)
  return { requests, tokens }
}
