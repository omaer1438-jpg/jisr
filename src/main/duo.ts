import { freemem } from 'node:os'
import { canTakeOver, effortOf, withOwn } from '../shared/rules'
import { activeTeam, AT_ONCE_TIGHT, clean, hears, LANES, MAX_MEMBERS, MAX_ROUNDS, requestsFor, startProblem, teamProblem, without } from '../shared/team'
import type { DuoKind, DuoStartInput, Lane, Profile, TeamMember, TeamTalk } from '../shared/types'
import { begin, cancelResume, end, endKept, generate, isBusy, LIVE_LIMIT, setTitleIfNew, stopThread, teamOn, validText, wait, type Kept, type Outcome, type Work } from './chat'
import { estimateTokens, providerName, threadTurns, type Turn } from './context'
import { UserError } from './errors'
import { emit } from './events'
import { dropMessage, getProfile, getThread, insertMessage, insertRun, setRunStatus, touchThread } from './repo'
import { addWaiting, isWaiting, onTurn } from './queue'

// فريق الوكلاء: من ١ إلى ٨، كل عضو بدوره ومهمته. معًا: الكل يبدأ في نفس اللحظة كل جولة، حتى المراجع.
// بالترتيب: المنفذون واحد ورا الثاني، والمراجعون بعدهم. وتتكرر الجولات حتى «موافق» أو حد الجولات.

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
  /** جلسته عند برنامج اشتراكه: نرسل له الجديد بس كل مرة، بدل المحادثة كاملة. */
  kept: Kept
}

/** رسالة منك وهم يشتغلون، ومين شافها. */
interface News {
  id: string
  words: string
  before: string
  content: string
  /** نص بس: توصل وسط الشغل. فيها مرفقات: توصل مع الخطوة الجاية. */
  live: boolean
  seen: Set<number>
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
  const problem = teamProblem(given) ?? startProblem(given, input.kind)
  if (problem) throw new UserError(problem)
  const members = activeTeam(given).map((m, i) => {
    const profile = getProfile(m.profileId)
    if (!profile) throw new UserError('حساب أحد أعضاء الفريق ما عاد موجود. اختر غيره.')
    return { ...clean(m, i), index: i, profile, lane: LANES[i], inbox: [], turns: [], briefed: false, kept: fresh() }
  })
  const rounds = Math.round(Number(input.rounds))
  if (!Number.isFinite(rounds) || rounds < 1 || rounds > MAX_ROUNDS) throw new UserError('حد الجولات من ١ إلى ٦.')
  return { members, rounds, kind: input.kind, talk: input.talk === 'custom' ? 'custom' : 'all' }
}

/** رسالة للفريق: توصل للي يشتغل الآن، أو تبدأ فريقًا، أو تنتظر دورها. */
export function startDuo(input: DuoStartInput): void {
  if (!getThread(input.threadId)) throw new UserError('المحادثة غير موجودة.')
  validText(input.text, input.before)
  const now = teamOn(input.threadId)
  if (now) return now(input.text, input.before ?? '')
  if (!isBusy(input.threadId) && !isWaiting(input.threadId)) return begunDuo(input)
  validate(input)
  wait({ kind: 'duo', threadId: input.threadId, input, text: input.text.trim(), before: input.before ?? '', live: false })
}

function begunDuo(input: DuoStartInput): void {
  const thread = getThread(input.threadId)
  if (!thread) throw new UserError('المحادثة غير موجودة.')
  const { content: text, title } = validText(input.text, input.before)
  const { members, rounds, kind, talk } = validate(input)
  const w = begin(thread.id)
  let runId: string
  let promptSeq: number
  const news: News[] = []
  const at = { round: 1 }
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
  w.team = (words, before) => {
    const { content } = validText(words, before)
    const m = insertMessage({ threadId: thread.id, role: 'user', content, profileId: members[0].profileId, runId, round: at.round })
    news.push({ id: m.id, words: words.trim(), before, content, live: !before.trim() && content.length <= LIVE_LIMIT, seen: new Set() })
    emit({ type: 'message', message: m })
  }

  void (async () => {
    try {
      await team({ threadId: thread.id, runId, members, base: threadTurns(thread.id, promptSeq), text, rounds, kind, talk, w, news, at })
    } finally {
      for (const m of members) endKept(m.profile, m.kept)
      // رسالة ما شافها أحد (أوقفتهم، أو وقفت حساباتهم): ما تضيع، تبدأ فريقًا جديدًا في دورها.
      const unread = news.filter((n) => n.seen.size === 0)
      // عضو وقف حسابه ما يمنع رسالتك اللي بعد الفريق. بس إذا وقفوا كلهم تنتظر ضغطتك.
      w.stuck = !w.cancelled && unread.length > 0
      if (unread.length > 0 && getThread(thread.id)) {
        for (const n of unread) dropMessage(n.id)
        emit({ type: 'thread', threadId: thread.id })
        const next = { ...input, text: unread.map((n) => n.words).filter(Boolean).join('\n\n'), before: unread.map((n) => n.before.trim() && `${n.before.trim()}\n\n`).join('') }
        addWaiting({ kind: 'duo', threadId: thread.id, input: next, text: next.text, before: next.before, live: false }, true)
      }
      emit({ type: 'run', run: setRunStatus(runId, w.cancelled ? 'stopped' : 'done') })
      emit({ type: 'threads' })
      end(thread.id)
    }
  })()
}

onTurn('duo', (saved) => {
  const input = saved as DuoStartInput
  // حساب انحذف وهي تنتظر: الفريق يكمل بدونه.
  begunDuo(Array.isArray(input.members) ? { ...input, members: without(input.members, (m) => !getProfile(m.profileId)) } : input)
})

export function stopDuo(threadId: string): void {
  stopThread(threadId)
}

const fresh = (): Kept => ({ id: null, seen: new Set() })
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
    (t.kind === 'parallel'
      ? 'الكل يشتغل الآن في نفس الوقت. سوّ جزءك أنت بس ولا تنتظر أحد، وملفات جزء غيرك لا تعدلها.'
      : `اشتغل على جزئك أنت، وابنِ على شغل الباقين بدل ما تعيده من الصفر.`) +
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
  news: News[]
  at: { round: number }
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

/** كل واحد برنامج على جهازك: إذا الذاكرة ضاقت ٣ بس في نفس اللحظة. */
const atOnce = (): number => (freemem() < 3e9 ? AT_ONCE_TIGHT : MAX_MEMBERS)

async function team(t: TeamRun): Promise<void> {
  const workers = t.members.filter((m) => !m.reviews)
  const reviewers = t.members.filter((m) => m.reviews)
  let asks = 0

  /** يوصل كلامه لكل اللي يستلمون منه. */
  const deliver = (from: Member, label: string, content: string): void => {
    for (const x of t.members) if (hears(t.members, x.index, from.index, t.talk)) x.inbox.push(`[${label} ${who(from, t.members)}]\n${content}`)
  }

  /** رسائلك اللي ما شافها هذا العضو. live: اللي تنفع وسط الشغل بس. */
  const newsFor = (m: Member, live: boolean): string => {
    if (t.w.cancelled) return ''
    let list = t.news.filter((n) => !n.seen.has(m.index))
    // بترتيبها: اللي بعد رسالة فيها مرفق ما يسبقها.
    const stop = live ? list.findIndex((n) => !n.live) : -1
    if (stop >= 0) list = list.slice(0, stop)
    for (const n of list) n.seen.add(m.index)
    return list.map((n) => n.content).join('\n\n')
  }

  /** question: عضو ثاني يسأله. جواب مختصر، فرسائلك الجديدة تبقى لشغله الأساسي. */
  const ask = async (m: Member, content: string, round: number, question = false): Promise<Outcome> => {
    // ينسأل وهو يشتغل: وبريده بعد يبقى لشغله.
    const side = !!m.kept.busy
    const mail = side ? '' : m.inbox.splice(0).join('\n\n')
    const fromYou = question ? '' : newsFor(m, false)
    const prompt =
      [m.briefed ? '' : brief(m, t), mail, fromYou && `[رسالة جديدة من المستخدم للفريق]\n${fromYou}`, content].filter(Boolean).join('\n\n') ||
      'الحين سوّ جزءك من طلب المستخدم، وأرسل شغلك كاملًا.'
    m.briefed = true
    const mine = user(prompt)
    m.turns.push(mine)
    // السؤال الجانبي بدون جلسة عشان ما تتداخل، ويوصل جلسته بعدين.
    const kept = side ? undefined : m.kept
    if (kept) kept.busy = true
    const out = await generate({
      threadId: t.threadId,
      profile: m.profile,
      own: m,
      work: t.w,
      turns: [...t.base, ...m.turns],
      kept,
      runId: t.runId,
      round,
      lane: m.lane,
      news: () => {
        const text = question ? '' : newsFor(m, true)
        if (text) mine.content += `\n\n[وصلت من المستخدم وأنت تشتغل]\n${text}`
        return text
      }
    }).finally(() => kept && (kept.busy = false))
    if (out.ok) {
      const reply = said(out.message.content, m.profile)
      m.turns.splice(m.turns.indexOf(mine) + 1, 0, reply)
      if (kept?.id) kept.seen.add(reply)
    }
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
      const answer = await ask(target, `[سؤال لك من ${who(m, t.members)}]\n${q[2].trim()}\n\nرد عليه مباشرة وباختصار.`, round, true)
      if (!answer.ok) break
      out = await ask(m, `[رد ${who(target, t.members)}]\n${answer.message.content}\n\nكمّل شغلك، وأرسل نسختك كاملة.`, round)
    }
    return out
  }

  /** حسابات وقفت في هذا الشغل. */
  const stopped = new Set<string>()

  /** توقف حسابه: عضو بحساب يقدر يكمل مكانه (مزوّد ثانٍ أو طريقة دفع ثانية) يسوي نفس المهمة. */
  const takeOver = async (m: Member, round: number): Promise<string | null> => {
    stopped.add(m.profile.id)
    const other = t.members.find((x) => !stopped.has(x.profile.id) && canTakeOver(m.profile, x.profile))
    if (!other || t.w.cancelled) return null
    const out = await generate({ threadId: t.threadId, profile: other.profile, own: other, work: t.w, turns: [...t.base, ...m.turns], runId: t.runId, round, lane: other.lane, auto: true, handoffFrom: m.profile.id })
    if (!out.ok) return null
    // من الآن دوره على الحساب الثاني.
    m.turns.push(said(out.message.content, other.profile))
    endKept(m.profile, m.kept)
    Object.assign(m, { profile: other.profile, model: other.model, effort: other.effort, kept: fresh() })
    deliver(m, m.reviews ? 'ملاحظات' : 'من', out.message.content)
    return out.message.content
  }

  /** مجموعة تبدأ في نفس اللحظة، وشغلهم يوصل بعضهم بعد ما يخلصون. يرجّع اللي خلصوا. */
  const together = async (list: Member[], task: (m: Member) => string, round: number): Promise<Map<Member, string>> => {
    const outs = await pooled(list, atOnce(), async (m) => ({ m, out: await work(m, task(m), round) }))
    const done = new Map<Member, string>()
    for (const { m, out } of outs) {
      if (!out.ok) continue
      deliver(m, m.reviews ? 'ملاحظات' : 'من', out.message.content)
      done.set(m, out.message.content)
    }
    // اللي وقفت حساباتهم يكمل غيرهم مكانهم، والباقون ما يتعطلون.
    const lost = outs.filter((x) => !x.out.ok && x.out.stop).map((x) => x.m)
    for (const m of lost) stopped.add(m.profile.id)
    await Promise.all(
      lost.map(async (m) => {
        const text = await takeOver(m, round)
        if (text !== null) done.set(m, text)
      })
    )
    return done
  }

  const APPLY = 'طبّق اللي يخصك من الملاحظات، وأرسل نسختك كاملة.'

  /** معًا: الكل، حتى المراجع، يبدأ في نفس اللحظة كل جولة. */
  const allTogether = async (): Promise<void> => {
    let alive = t.members
    for (let round = 1; round <= (reviewers.length ? t.rounds : 1) && !t.w.cancelled; round++) {
      t.at.round = round
      const task = (m: Member): string =>
        !m.reviews
          ? round > 1 ? APPLY : ''
          : round === 1
            ? t.members.length > 1
              ? 'الباقون بدؤوا الآن معك، وشغلهم يوصلك في الجولة الجاية. ابدأ مهمتك من الحين من طلب المستخدم: جهّز اللي تحتاجه، وشف الملفات الموجودة أول بأول.'
              : ''
            : `كمّل مهمتك على شغل الفريق بعد الجولة ${round - 1}، وأعط كل عضو ملاحظاته باسمه. إذا ما فيه شيء اكتب في أول سطر: موافق`
      const done = await together(alive, task, round)
      // اللي ما قدر وما لقى بديلًا يطلع، والباقون يكملون.
      alive = alive.filter((m) => done.has(m))
      if (alive.length === 0 || (workers.length > 0 && alive.every((m) => m.reviews))) return
      const notes = alive.filter((m) => m.reviews).map((m) => done.get(m)!)
      if (reviewers.length > 0 && notes.length === 0) return
      // الجولة الأولى ما شاف أحد شغل أحد: موافقته ما تعني شيئًا.
      if (round > 1 && notes.every((n) => APPROVED.test(n))) return
    }
  }

  const inOrder = async (): Promise<void> => {
    for (let round = 1; round <= t.rounds; round++) {
      t.at.round = round
      for (const m of workers) {
        if (t.w.cancelled) return
        const out = await work(m, round > 1 ? APPLY : '', round)
        if (!out.ok) return void (out.stop ? await takeOver(m, round) : undefined)
        deliver(m, 'من', out.message.content)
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

  await (t.kind === 'parallel' ? allTogether() : inOrder())

  // رسالتك وصلت متأخرة: المنفذون اللي ما شافوها (أو اللي ذكرت دوره) يشتغلون عليها قبل ما يخلص الفريق.
  for (;;) {
    const able = t.members.filter((m) => !stopped.has(m.profile.id))
    const main = able.some((m) => !m.reviews) ? able.filter((m) => !m.reviews) : able
    const late = able.filter((m) => t.news.some((n) => !n.seen.has(m.index) && (main.includes(m) || n.content.includes(m.role))))
    if (late.length === 0 || t.w.cancelled) return
    t.at.round++
    const say = 'سوّ المطلوب في رسالة المستخدم الجديدة إذا يخص جزءك، وأرسل نسختك كاملة.'
    if (t.kind === 'parallel') await together(late, () => say, t.at.round)
    else for (const m of late) if (!t.w.cancelled) await together([m], () => say, t.at.round)
  }
}

/** التكلفة التقديرية قبل البدء: عدد الطلبات والرموز. */
export function estimate(input: { threadId: string; text: string; members: Pick<TeamMember, 'reviews'>[]; rounds: number; kind?: DuoKind }): { requests: number; tokens: number } {
  const rounds = Math.min(MAX_ROUNDS, Math.max(1, Math.round(Number(input.rounds)) || 1))
  const members = Array.isArray(input.members) && input.members.length ? input.members : [{ reviews: false }, { reviews: true }]
  const base = threadTurns(input.threadId).reduce((n, t) => n + estimateTokens(t.content), 0) + estimateTokens(String(input.text ?? ''))
  const REPLY = 1_200
  const requests = requestsFor(members, rounds, input.kind)
  let tokens = 0
  for (let i = 0; i < requests; i++) tokens += base + REPLY * (i + 1)
  return { requests, tokens }
}
