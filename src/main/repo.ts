import type {
  Lane,
  TeamMember,
  Author,
  Command,
  Group,
  Job,
  Message,
  ModelInfo,
  PlanUsage,
  Profile,
  Provider,
  Route,
  Run,
  Schedule,
  Settings,
  ThreadSummary
} from '../shared/types'
import { without } from '../shared/team'
import { swapWords, type Language } from '../shared/translate'
import { INBOX } from '../shared/types'
import { all, get, now, run, transaction, uuid } from './db'
import { hasKey } from './vault'

// كل القراءة والكتابة على قاعدة البيانات في مكان واحد.

/* ───────── الإعدادات ───────── */

export const DEFAULT_SETTINGS: Settings = {
  autoFallback: true,
  resumeWhenBack: true,
  budgetStops: true,
  autoImport: true,
  activeProfileId: null,
  duoKind: 'sequential',
  duoA: null,
  duoB: null,
  duoRounds: 3,
  team: [],
  teamTalk: 'all',
  globalPrompt: ''
}

export function getSettings(): Settings {
  const rows = all<{ key: string; value: string }>('SELECT key, value FROM settings')
  const out: Settings = { ...DEFAULT_SETTINGS }
  const target = out as unknown as Record<string, unknown>
  for (const r of rows) {
    if (r.key in DEFAULT_SETTINGS) {
      try {
        target[r.key] = JSON.parse(r.value)
      } catch {
        // قيمة تالفة: تبقى الافتراضية.
      }
    }
  }
  return out
}

/** اللي سمّاه جسر نفسه (مجموعات وعناوين وأدوار الفريق) يمشي مع اللغة. اللي سمّيته أنت يبقى. */
export function swapDefaults(to: Language): void {
  transaction(() => {
    for (const g of all<{ id: string; name: string }>('SELECT id, name FROM groups')) {
      const name = swapWords(g.name, to)
      const ours = g.id === INBOX || [name, g.name].includes('عام')
      if (ours && name !== g.name) run('UPDATE groups SET name = :name WHERE id = :id', { id: g.id, name })
    }
    run('UPDATE threads SET title = :now WHERE title = :before', { before: NEW_TITLE, now: swapWords(NEW_TITLE, to) })
    const { team } = getSettings()
    if (team.length) setSetting('team', team.map((m) => ({ ...m, role: swapWords(m.role, to), job: swapWords(m.job, to) })))
  })
}

export function setSetting<K extends keyof Settings>(key: K, value: Settings[K]): void {
  run('INSERT INTO settings(key, value) VALUES(:key, :value) ON CONFLICT(key) DO UPDATE SET value = excluded.value', {
    key,
    value: JSON.stringify(value)
  })
}

export function getMeta(key: string): string | null {
  return get<{ value: string }>('SELECT value FROM settings WHERE key = :key', { key: `meta:${key}` })?.value ?? null
}

/** رسائل مستوردة حذفها تعديلك: الاستيراد الجاي ما يرجّعها. */
export const cutIds = (threadId: string): string[] => JSON.parse(getMeta(`cut:${threadId}`) ?? '[]') as string[]

export function setMeta(key: string, value: string): void {
  run('INSERT INTO settings(key, value) VALUES(:key, :value) ON CONFLICT(key) DO UPDATE SET value = excluded.value', {
    key: `meta:${key}`,
    value
  })
}

/* ───────── الاستهلاك ───────── */

export function dayKey(t = Date.now()): string {
  const d = new Date(t)
  const p = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`
}

export function addUsage(profileId: string, tokens: number): void {
  if (tokens <= 0) return
  run(
    `INSERT INTO usage(profile_id, day, tokens) VALUES(:profileId, :day, :tokens)
     ON CONFLICT(profile_id, day) DO UPDATE SET tokens = tokens + excluded.tokens`,
    { profileId, day: dayKey(), tokens }
  )
}

export function usageOf(profileId: string): { day: number; week: number } {
  const days: string[] = []
  for (let i = 0; i < 7; i++) days.push(dayKey(Date.now() - i * 86_400_000))
  const rows = all<{ day: string; tokens: number }>('SELECT day, tokens FROM usage WHERE profile_id = :profileId', { profileId })
  let day = 0
  let week = 0
  for (const r of rows) {
    if (r.day === days[0]) day += r.tokens
    if (days.includes(r.day)) week += r.tokens
  }
  return { day, week }
}

/* ───────── الحسابات ───────── */

interface ProfileRow {
  id: string
  name: string
  provider: Provider
  kind: string
  email: string | null
  plan: string | null
  plan_usage: string | null
  signed_in: number
  tools: number
  default_model: string
  effort: string | null
  models_json: string
  budget_day: number | null
  budget_week: number | null
  position: number
}

function toProfile(r: ProfileRow, index: number): Profile {
  let models: ModelInfo[] = []
  try {
    models = JSON.parse(r.models_json) as ModelInfo[]
  } catch {
    models = []
  }
  let usage: PlanUsage | null = null
  try {
    usage = r.plan_usage ? (JSON.parse(r.plan_usage) as PlanUsage) : null
  } catch {
    usage = null
  }
  const kind = r.kind === 'plan' ? 'plan' : 'api'
  return {
    id: r.id,
    name: r.name,
    provider: r.provider,
    kind,
    email: r.email,
    plan: r.plan,
    usage,
    tools: r.tools === 1,
    own: kind === 'plan' && isOwn(r.id),
    model: r.default_model,
    effort: r.effort,
    models,
    hotkey: index < 9 ? index + 1 : null,
    budgetDay: r.budget_day,
    budgetWeek: r.budget_week,
    used: usageOf(r.id),
    hasKey: kind === 'plan' ? r.signed_in === 1 : hasKey(r.id)
  }
}

/** يستخدم دخولك الموجود في VS Code: مجلد البرنامج الأصلي نفسه، وجسر ما يغيّر فيه إعدادًا ولا يسجّل خروجه. */
export const isOwn = (id: string): boolean => getMeta(`own:${id}`) === '1'
export const lostProgram = (id: string): boolean => getMeta(`noProgram:${id}`) === '1'
export const setOwn = (id: string, on: boolean): void => setMeta(`own:${id}`, on ? '1' : '')

export function listProfiles(): Profile[] {
  return all<ProfileRow>('SELECT * FROM profiles ORDER BY position, created_at').map(toProfile)
}

export function getProfile(id: string): Profile | null {
  return listProfiles().find((p) => p.id === id) ?? null
}

export function insertProfile(p: {
  id: string
  name: string
  provider: Provider
  model: string
  models: ModelInfo[]
  kind?: 'api' | 'plan'
}): void {
  const pos = get<{ m: number | null }>('SELECT MAX(position) m FROM profiles')?.m ?? -1
  run(
    `INSERT INTO profiles(id, name, provider, kind, default_model, models_json, position, created_at)
     VALUES(:id, :name, :provider, :kind, :model, :models, :position, :createdAt)`,
    {
      id: p.id,
      name: p.name,
      provider: p.provider,
      kind: p.kind ?? 'api',
      model: p.model,
      models: JSON.stringify(p.models),
      position: pos + 1,
      createdAt: now()
    }
  )
}

export function updateProfileRow(
  id: string,
  patch: { name?: string; model?: string; effort?: string | null; models?: ModelInfo[]; budgetDay?: number | null; budgetWeek?: number | null }
): void {
  if (patch.name !== undefined) run('UPDATE profiles SET name = :v WHERE id = :id', { id, v: patch.name })
  if (patch.model !== undefined) run('UPDATE profiles SET default_model = :v WHERE id = :id', { id, v: patch.model })
  if (patch.effort !== undefined) run('UPDATE profiles SET effort = :v WHERE id = :id', { id, v: patch.effort })
  if (patch.models !== undefined) run('UPDATE profiles SET models_json = :v WHERE id = :id', { id, v: JSON.stringify(patch.models) })
  if (patch.budgetDay !== undefined) run('UPDATE profiles SET budget_day = :v WHERE id = :id', { id, v: patch.budgetDay })
  if (patch.budgetWeek !== undefined) run('UPDATE profiles SET budget_week = :v WHERE id = :id', { id, v: patch.budgetWeek })
}

/* ───────── حسابات الاشتراك ───────── */

export function setPlanAccount(id: string, account: { email: string; plan: string }): void {
  run('UPDATE profiles SET email = :email, plan = :plan, signed_in = 1 WHERE id = :id', { id, email: account.email, plan: account.plan })
}

export function setTools(id: string, on: boolean): void {
  run('UPDATE profiles SET tools = :on WHERE id = :id', { id, on: on ? 1 : 0 })
}

/** noProgram: برنامجه الرسمي مو على الجهاز، والدخول نفسه ممكن يكون باقي. */
export function setSignedOut(id: string, noProgram = false): void {
  setMeta(`noProgram:${id}`, noProgram ? '1' : '')
  run('UPDATE profiles SET signed_in = 0 WHERE id = :id', { id })
}

export function setPlanUsage(id: string, usage: PlanUsage): void {
  run('UPDATE profiles SET plan_usage = :usage WHERE id = :id', { id, usage: JSON.stringify(usage) })
}

/** جلسة Claude Code لهذه المحادثة بهذا الحساب، وآخر رسالة تعرفها. */
export function getPlanSession(threadId: string, profileId: string): { id: string; lastSeq: number } | null {
  return (
    get<{ id: string; lastSeq: number }>(
      'SELECT session_id id, last_seq lastSeq FROM plan_sessions WHERE thread_id = :threadId AND profile_id = :profileId',
      { threadId, profileId }
    ) ?? null
  )
}

export function setPlanSession(threadId: string, profileId: string, session: { id: string; lastSeq: number } | null): void {
  if (!session) {
    run('DELETE FROM plan_sessions WHERE thread_id = :threadId AND profile_id = :profileId', { threadId, profileId })
    return
  }
  run(
    `INSERT INTO plan_sessions(thread_id, profile_id, session_id, last_seq) VALUES(:threadId, :profileId, :id, :lastSeq)
     ON CONFLICT(thread_id, profile_id) DO UPDATE SET session_id = excluded.session_id, last_seq = excluded.last_seq`,
    { threadId, profileId, id: session.id, lastSeq: session.lastSeq }
  )
}

export function deleteProfile(id: string): void {
  transaction(() => {
    run('DELETE FROM plan_sessions WHERE profile_id = :id', { id })
    run('DELETE FROM profiles WHERE id = :id', { id })
    run('DELETE FROM routes WHERE from_profile = :id', { id })
    run('UPDATE routes SET to_profile = NULL WHERE to_profile = :id', { id })
    run("DELETE FROM jobs WHERE profile_id = :id AND kind = 'resume'", { id })
    run("UPDATE jobs SET status = 'paused', last_error = 'حُذف حسابها' WHERE profile_id = :id", { id })
    run('DELETE FROM usage WHERE profile_id = :id', { id })
  })
  const s = getSettings()
  if (s.activeProfileId === id) setSetting('activeProfileId', listProfiles()[0]?.id ?? null)
  if (s.duoA === id) setSetting('duoA', null)
  if (s.duoB === id) setSetting('duoB', null)
  if (s.team.some((m) => m.profileId === id)) setSetting('team', without(s.team, (m) => m.profileId === id))
}

/* ───────── المجموعات ───────── */

const GROUP_SQL = `SELECT g.id, g.name, g.prompt, g.folder_path folder, (SELECT COUNT(*) FROM threads t WHERE t.group_id = g.id) count FROM groups g`

/** مجموعات المستخدم. «الأخيرة» مو منها. */
export function listGroups(): Group[] {
  return all<Group>(`${GROUP_SQL} WHERE g.id != '${INBOX}' ORDER BY g.position, g.created_at`)
}

/** أي مجموعة، و«الأخيرة» معها. */
export function getGroup(id: string): Group | null {
  return get<Group>(`${GROUP_SQL} WHERE g.id = :id`, { id }) ?? null
}

export function inboxCount(): number {
  return get<{ n: number }>('SELECT COUNT(*) n FROM threads WHERE group_id = :id', { id: INBOX })?.n ?? 0
}

export function insertGroup(name: string, id = uuid()): Group {
  const pos = get<{ m: number | null }>('SELECT MAX(position) m FROM groups')?.m ?? -1
  run('INSERT INTO groups(id, name, prompt, position, created_at) VALUES(:id, :name, \'\', :position, :createdAt)', {
    id,
    name,
    position: pos + 1,
    createdAt: now()
  })
  return { id, name, prompt: '', count: 0, folder: null }
}

/* ───────── المحادثات ───────── */

interface ThreadRow {
  id: string
  group_id: string
  title: string
  origin: string | null
  updated_at: number
  pinned: number
}

const THREAD_COLS = 'id, group_id, title, origin, updated_at, pinned'

function authorsFor(ids: string[]): Map<string, Author[]> {
  const map = new Map<string, Author[]>()
  if (ids.length === 0) return map
  // معرّفات UUID فقط، فالإدراج المباشر آمن.
  const list = ids.filter((id) => /^[0-9a-f-]{36}$/.test(id)).map((id) => `'${id}'`).join(',')
  if (!list) return map
  const rows = all<{ thread_id: string; profile_id: string | null; provider: Provider; first: number }>(
    `SELECT thread_id, profile_id, provider, MIN(seq) first FROM messages
     WHERE thread_id IN (${list}) AND role = 'assistant' AND status IN ('done', 'stopped') AND provider IS NOT NULL
     GROUP BY thread_id, COALESCE(profile_id, 'import:' || provider)
     ORDER BY thread_id, first`
  )
  for (const r of rows) {
    const arr = map.get(r.thread_id) ?? []
    arr.push({ key: r.profile_id ?? `import:${r.provider}`, provider: r.provider })
    map.set(r.thread_id, arr)
  }
  return map
}

function toSummaries(rows: ThreadRow[]): ThreadSummary[] {
  const authors = authorsFor(rows.map((r) => r.id))
  return rows.map((r) => ({
    id: r.id,
    groupId: r.group_id,
    title: r.title,
    origin: r.origin,
    updatedAt: r.updated_at,
    authors: authors.get(r.id) ?? [],
    pinned: r.pinned === 1
  }))
}

export function listThreads(groupId: string, offset: number, limit: number): ThreadSummary[] {
  return toSummaries(
    all<ThreadRow>(
      `SELECT ${THREAD_COLS} FROM threads WHERE group_id = :groupId
       ORDER BY updated_at DESC, created_at DESC LIMIT :limit OFFSET :offset`,
      { groupId, limit, offset }
    )
  )
}

export function getThread(id: string): ThreadSummary | null {
  const row = get<ThreadRow>(`SELECT ${THREAD_COLS} FROM threads WHERE id = :id`, { id })
  return row ? toSummaries([row])[0] : null
}

export function listPinned(): ThreadSummary[] {
  return toSummaries(all<ThreadRow>(`SELECT ${THREAD_COLS} FROM threads WHERE pinned = 1 ORDER BY updated_at DESC LIMIT 50`))
}

export const NEW_TITLE = 'محادثة جديدة'

export function insertThread(groupId: string, title = NEW_TITLE, extra: { origin?: string; externalId?: string; createdAt?: number; updatedAt?: number } = {}): string {
  const id = uuid()
  const t = now()
  run(
    `INSERT INTO threads(id, group_id, title, origin, external_id, created_at, updated_at)
     VALUES(:id, :groupId, :title, :origin, :externalId, :createdAt, :updatedAt)`,
    {
      id,
      groupId,
      title,
      origin: extra.origin ?? null,
      externalId: extra.externalId ?? null,
      createdAt: extra.createdAt ?? t,
      updatedAt: extra.updatedAt ?? t
    }
  )
  return id
}

export function touchThread(id: string): void {
  run('UPDATE threads SET updated_at = :t WHERE id = :id', { id, t: now() })
}

/* ───────── الرسائل ───────── */

interface MessageRow {
  id: string
  thread_id: string
  seq: number
  role: Message['role']
  profile_id: string | null
  provider: Provider | null
  model: string | null
  content: string
  source: Message['source']
  status: Message['status']
  error: string | null
  auto: number
  handoff_from: string | null
  run_id: string | null
  round: number | null
  lane: Lane | null
  created_at: number
}

function toMessage(r: MessageRow): Message {
  return {
    id: r.id,
    threadId: r.thread_id,
    seq: r.seq,
    role: r.role,
    profileId: r.profile_id,
    provider: r.provider,
    model: r.model,
    content: r.content,
    source: r.source,
    status: r.status,
    error: r.error,
    auto: r.auto === 1,
    handoffFrom: r.handoff_from,
    runId: r.run_id,
    round: r.round,
    lane: r.lane,
    createdAt: r.created_at
  }
}

export function listMessages(threadId: string): Message[] {
  return all<MessageRow>('SELECT * FROM messages WHERE thread_id = :threadId ORDER BY seq', { threadId }).map(toMessage)
}

export function getMessage(id: string): Message | null {
  const r = get<MessageRow>('SELECT * FROM messages WHERE id = :id', { id })
  return r ? toMessage(r) : null
}

export interface NewMessage {
  threadId: string
  role: Message['role']
  content: string
  profileId?: string | null
  provider?: Provider | null
  model?: string | null
  source?: Message['source']
  status?: Message['status']
  error?: string | null
  auto?: boolean
  handoffFrom?: string | null
  runId?: string | null
  round?: number | null
  lane?: Lane | null
  externalId?: string | null
  createdAt?: number
}

export function insertMessage(m: NewMessage): Message {
  const id = uuid()
  const seq = (get<{ m: number | null }>('SELECT MAX(seq) m FROM messages WHERE thread_id = :threadId', { threadId: m.threadId })?.m ?? 0) + 1
  run(
    `INSERT INTO messages(id, thread_id, seq, role, profile_id, provider, model, content, source, status, error, auto,
       handoff_from, run_id, round, lane, external_id, created_at)
     VALUES(:id, :threadId, :seq, :role, :profileId, :provider, :model, :content, :source, :status, :error, :auto,
       :handoffFrom, :runId, :round, :lane, :externalId, :createdAt)`,
    {
      id,
      threadId: m.threadId,
      seq,
      role: m.role,
      profileId: m.profileId ?? null,
      provider: m.provider ?? null,
      model: m.model ?? null,
      content: m.content,
      source: m.source ?? 'live',
      status: m.status ?? 'done',
      error: m.error ?? null,
      auto: m.auto ? 1 : 0,
      handoffFrom: m.handoffFrom ?? null,
      runId: m.runId ?? null,
      round: m.round ?? null,
      lane: m.lane ?? null,
      externalId: m.externalId ?? null,
      createdAt: m.createdAt ?? now()
    }
  )
  return getMessage(id)!
}

export const dropMessage = (id: string): void => void run('DELETE FROM messages WHERE id = :id', { id })

/** ردود كانت تنكتب لما انقفل جسر فجأة: بدون هذا تبقى «يكتب…» للأبد. */
export function settleInterrupted(): void {
  run("UPDATE messages SET status = 'stopped' WHERE status = 'streaming' AND content <> ''")
  run("UPDATE messages SET status = 'error', error = 'انقفل جسر قبل ما يكمل هذا الرد.' WHERE status = 'streaming'")
}

export function finishMessage(
  id: string,
  patch: { content: string; status: Message['status']; error?: string | null; tokensIn?: number; tokensOut?: number }
): Message {
  run(
    `UPDATE messages SET content = :content, status = :status, error = :error,
       tokens_in = :tokensIn, tokens_out = :tokensOut WHERE id = :id`,
    {
      id,
      content: patch.content,
      status: patch.status,
      error: patch.error ?? null,
      tokensIn: patch.tokensIn ?? 0,
      tokensOut: patch.tokensOut ?? 0
    }
  )
  return getMessage(id)!
}

/* ───────── جولات الوكيلين ───────── */

interface RunRow {
  id: string
  thread_id: string
  kind: Run['kind']
  profile_a: string
  profile_b: string
  max_rounds: number
  members: string | null
  status: Run['status']
  created_at: number
}

function membersOf(r: RunRow): TeamMember[] {
  try {
    const m = JSON.parse(r.members ?? 'null') as TeamMember[] | null
    if (Array.isArray(m) && m.length) return m
  } catch {
    // قديمة أو تالفة: كاتب ومراجع.
  }
  return r.kind === 'parallel'
    ? [{ profileId: r.profile_a, role: 'الأول', job: '', reviews: false }, { profileId: r.profile_b, role: 'الثاني', job: '', reviews: false }]
    : [{ profileId: r.profile_a, role: 'الكاتب', job: '', reviews: false }, { profileId: r.profile_b, role: 'المراجع', job: '', reviews: true }]
}

const toRun = (r: RunRow): Run => ({
  id: r.id,
  threadId: r.thread_id,
  kind: r.kind,
  a: r.profile_a,
  b: r.profile_b,
  maxRounds: r.max_rounds,
  members: membersOf(r),
  status: r.status,
  createdAt: r.created_at
})

export function listRuns(threadId: string): Run[] {
  return all<RunRow>('SELECT * FROM runs WHERE thread_id = :threadId ORDER BY created_at', { threadId }).map(toRun)
}

export function insertRun(r: Omit<Run, 'id' | 'createdAt' | 'status'>): Run {
  const id = uuid()
  run(
    `INSERT INTO runs(id, thread_id, kind, profile_a, profile_b, max_rounds, members, status, created_at)
     VALUES(:id, :threadId, :kind, :a, :b, :maxRounds, :members, 'running', :createdAt)`,
    { id, threadId: r.threadId, kind: r.kind, a: r.a, b: r.b, maxRounds: r.maxRounds, members: JSON.stringify(r.members), createdAt: now() }
  )
  return toRun(get<RunRow>('SELECT * FROM runs WHERE id = :id', { id })!)
}

export function setRunStatus(id: string, status: Run['status']): Run {
  run('UPDATE runs SET status = :status WHERE id = :id', { id, status })
  return toRun(get<RunRow>('SELECT * FROM runs WHERE id = :id', { id })!)
}

/* ───────── التعليمات والأوامر ───────── */

export function getPrompt(scope: 'global' | 'group' | 'command', scopeId: string): string {
  return get<{ content: string }>('SELECT content FROM prompts WHERE scope = :scope AND scope_id = :scopeId', { scope, scopeId })?.content ?? ''
}

export function listCommands(): Command[] {
  return all<{ scope_id: string; content: string }>("SELECT scope_id, content FROM prompts WHERE scope = 'command' ORDER BY scope_id").map(
    (r) => ({ name: r.scope_id, content: r.content })
  )
}

export function setCommand(name: string, content: string): void {
  run(
    `INSERT INTO prompts(scope, scope_id, content) VALUES('command', :name, :content)
     ON CONFLICT(scope, scope_id) DO UPDATE SET content = excluded.content`,
    { name, content }
  )
}

export function removeCommand(name: string): void {
  run("DELETE FROM prompts WHERE scope = 'command' AND scope_id = :name", { name })
}

/* ───────── قواعد التحويل ───────── */

export function listRoutes(): Route[] {
  return all<{ from_profile: string; to_profile: string | null; then_action: Route['then'] }>('SELECT * FROM routes').map((r) => ({
    from: r.from_profile,
    to: r.to_profile,
    then: r.then_action === 'stop' ? 'stop' : 'wait'
  }))
}

export function routeFor(profileId: string): Route | null {
  return listRoutes().find((r) => r.from === profileId) ?? null
}

export function saveRoute(r: Route): void {
  run(
    `INSERT INTO routes(from_profile, to_profile, then_action) VALUES(:from, :to, :then)
     ON CONFLICT(from_profile) DO UPDATE SET to_profile = excluded.to_profile, then_action = excluded.then_action`,
    { from: r.from, to: r.to, then: r.then }
  )
}

/* ───────── المهام ───────── */

interface JobRow {
  id: string
  kind: Job['kind']
  name: string
  group_id: string | null
  thread_id: string | null
  profile_id: string | null
  schedule: string | null
  prompt: string
  status: Job['status']
  next_run: number | null
  attempts: number
  last_error: string | null
}

const toJob = (r: JobRow): Job => ({
  id: r.id,
  kind: r.kind,
  name: r.name,
  groupId: r.group_id,
  threadId: r.thread_id,
  profileId: r.profile_id,
  schedule: r.schedule ? (JSON.parse(r.schedule) as Schedule) : null,
  prompt: r.prompt,
  status: r.status,
  nextRun: r.next_run,
  lastError: r.last_error
})

export function listJobs(): Job[] {
  return all<JobRow>("SELECT * FROM jobs ORDER BY CASE kind WHEN 'resume' THEN 0 ELSE 1 END, created_at").map(toJob)
}

export function getJobRow(id: string): (Job & { attempts: number }) | null {
  const r = get<JobRow>('SELECT * FROM jobs WHERE id = :id', { id })
  return r ? { ...toJob(r), attempts: r.attempts } : null
}

export function dueJobs(t: number): Job[] {
  return all<JobRow>("SELECT * FROM jobs WHERE status IN ('active', 'waiting') AND next_run IS NOT NULL AND next_run <= :t", { t }).map(toJob)
}

export function insertJob(j: {
  kind: Job['kind']
  name: string
  groupId: string | null
  threadId: string | null
  profileId: string | null
  schedule: Schedule | null
  prompt: string
  status: Job['status']
  nextRun: number | null
}): string {
  const id = uuid()
  run(
    `INSERT INTO jobs(id, kind, name, group_id, thread_id, profile_id, schedule, prompt, status, next_run, created_at)
     VALUES(:id, :kind, :name, :groupId, :threadId, :profileId, :schedule, :prompt, :status, :nextRun, :createdAt)`,
    {
      id,
      kind: j.kind,
      name: j.name,
      groupId: j.groupId,
      threadId: j.threadId,
      profileId: j.profileId,
      schedule: j.schedule ? JSON.stringify(j.schedule) : null,
      prompt: j.prompt,
      status: j.status,
      nextRun: j.nextRun,
      createdAt: now()
    }
  )
  return id
}

export function updateJob(id: string, patch: { status?: Job['status']; nextRun?: number | null; threadId?: string; attempts?: number; lastError?: string | null }): void {
  if (patch.status !== undefined) run('UPDATE jobs SET status = :v WHERE id = :id', { id, v: patch.status })
  if (patch.nextRun !== undefined) run('UPDATE jobs SET next_run = :v WHERE id = :id', { id, v: patch.nextRun })
  if (patch.threadId !== undefined) run('UPDATE jobs SET thread_id = :v WHERE id = :id', { id, v: patch.threadId })
  if (patch.attempts !== undefined) run('UPDATE jobs SET attempts = :v WHERE id = :id', { id, v: patch.attempts })
  if (patch.lastError !== undefined) run('UPDATE jobs SET last_error = :v WHERE id = :id', { id, v: patch.lastError })
}

export function deleteJob(id: string): void {
  run('DELETE FROM jobs WHERE id = :id', { id })
}
