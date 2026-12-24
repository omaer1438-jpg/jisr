import { app, shell } from 'electron'
import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process'
import { copyFileSync, existsSync, mkdirSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { delimiter, join } from 'node:path'
import { createInterface } from 'node:readline'
import type { ModelInfo, PlanLimit, PlanUsage } from '../shared/types'
import { NoProgram, SessionLost, SignedOut, type PlanAccount, type PlanStreamOptions } from './claudeCode'
import { ProviderStop, UserError } from './errors'
import { fromWinget, runInstaller, trusted, wingetFile, type Vendor } from './official'
import { getProfile, isOwn } from './repo'
import { AbortedError } from './providers/errors'
import { blockWriter, type ToolAnswer } from './tools'
import { dataUrl, pieces } from './vision'
import type { StreamResult } from './providers/types'

// اشتراك ChatGPT: جسر يشغّل برنامج Codex الأصلي كما نشرته OpenAI بدون تعديل (codex app-server)،
// وهو الذي يسجّل الدخول ويتصل ويحسب الاستخدام من اشتراكك. مجلده مستقل عن ‎~/.codex حقك (CODEX_HOME).
// أو دخولك الموجود في VS Code (isOwn): نفس ‎~/.codex، وإعدادات جسر تنمرر مع التشغيل وما تنكتب فيه.
// جسر لا يقرأ بيانات الدخول ولا ينسخها. Codex يحفظها مشفّرة.

const ID = /^[0-9a-f-]{36}$/
const MINUTE = 60_000
/** البرنامج يبقى شغالًا بين الردود (أسرع، ويتذكر المحادثة)، ويقفل بعد هذا الوقت بدون استخدام. */
const IDLE = 10 * MINUTE
/** ما عنده محادثة مفتوحة (قراءة نسبة أو نماذج): يقفل بسرعة ويرجع الرام. */
const IDLE_EMPTY = 20_000

// بدون طرفية Codex ولا ملفاته ولا إضافاته: أدوات جسر فقط، وجسر هو اللي يسألك وينفذها. وضع isolated يشيل الأدوات كلها، وهذا قفل ثانٍ فوقه.
// apps: تطبيقات حسابك وإضافاته (codexApps.ts)، إذا شغّلتها أنت. المحادثات نفسها تبقى معزولة عنها.
const config = (apps: boolean): string => `cli_auth_credentials_store = "keyring"
web_search = "disabled"
approval_policy = "never"
sandbox_mode = "read-only"

[features]
shell_tool = false
unified_exec = false
apps = ${apps}
plugins = ${apps}
hooks = false
memories = false
code_mode_host = false
daemon_auto_start = false

[agents]
enabled = false

[analytics]
enabled = false
`

/** نفس القفل فوق كخيارات تشغيل: لـ ‎~/.codex حقك، اللي ما نكتب فيه. مكان حفظ الدخول يبقى على اختيارك. */
function overrides(): string[] {
  let section = ''
  const out = ['model_provider="openai"']
  for (const l of config(false).split('\n')) {
    const head = /^\[(\w+)\]$/.exec(l)
    const row = /^(\w+) = (.+)$/.exec(l)
    if (head) section = `${head[1]}.`
    else if (row && row[1] !== 'cli_auth_credentials_store') out.push(`${section}${row[1]}=${row[2]}`)
  }
  return out.flatMap((x) => ['-c', x])
}

export type Json = Record<string, unknown>
export const obj = (v: unknown): Json => (v && typeof v === 'object' ? (v as Json) : {})
export const count = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) ? v : 0)

/* ───────── البرنامج والمجلدات ───────── */

const testProgram = (): string | undefined => (app.isPackaged ? undefined : process.env['JISR_TEST_CODEX'])

/** Codex على الجهاز: مع إضافة ChatGPT في VS Code (الأحدث)، أو مثبّت لحاله. يبحث كل مرة لأن الإضافة تتحدث. */
function findProgram(): { file: string; lead: string[]; node: boolean } | null {
  const test = testProgram()
  if (test !== undefined) return existsSync(test) ? { file: process.execPath, lead: [test], node: true } : null

  const exe = process.platform === 'win32' ? 'codex.exe' : 'codex'
  const found: { file: string; at: number }[] = []
  const extensions = join(homedir(), '.vscode', 'extensions')
  if (existsSync(extensions)) {
    for (const d of readdirSync(extensions)) {
      const bin = join(extensions, d, 'bin')
      if (!d.startsWith('openai.chatgpt-') || !existsSync(bin)) continue
      for (const platform of readdirSync(bin)) {
        const file = join(bin, platform, exe)
        if (existsSync(file)) found.push({ file, at: statSync(file).mtimeMs })
      }
    }
  }
  found.sort((a, b) => b.at - a.at)
  const path = [STANDALONE, ...(process.env['PATH'] ?? '').split(delimiter)].filter(Boolean)
  const file = found[0]?.file ?? installed() ?? path.map((d) => join(d, exe)).find((f) => existsSync(f))
  return file ? { file, lead: [], node: false } : null
}

export const hasCodex = (): boolean => findProgram() !== null

const VENDOR: Vendor = { program: 'Codex', company: 'OpenAI', signer: /\bO="?OpenAI/, size: 'حوالي ٢٠٠ م.ب' }
const PACKAGE = 'OpenAI.Codex'
/** الحزمة معها أدوات جانبية (codex-command-runner وغيرها)، والبرنامج نفسه مسمّى باسم المعالج. */
const installed = (): string | undefined => wingetFile(PACKAGE, /^codex(-(x86_64|aarch64)-pc-windows-msvc)?\.exe$/i)
/** مكان مثبّت OpenAI إذا ثبّتته بنفسك. */
const STANDALONE = join(process.env['LOCALAPPDATA'] ?? join(homedir(), 'AppData', 'Local'), 'Programs', 'OpenAI', 'Codex', 'bin')

/** يثبّت حزمة OpenAI الرسمية من winget، أو يحدّثها إذا كانت مثبّتة. */
export async function installCodex(say: (text: string) => void, track?: (c: ChildProcessWithoutNullStreams) => void): Promise<boolean> {
  const test = testProgram()
  if (test !== undefined) {
    say('ينزّل Codex من OpenAI…')
    copyFileSync(process.env['JISR_TEST_INSTALL'] ?? '', test)
    return true
  }
  const ok = await runInstaller(VENDOR, { winget: PACKAGE, done: () => !!installed() }, say, track)
  await trusted(VENDOR, installed()!)
  return ok
}

/** شغال الآن؟ ما نبدّل ملفه تحته. */
export const codexBusy = (): boolean => children.size > 0

/** مجلد Codex حقك أنت، اللي تستخدمه إضافة ChatGPT في VS Code. */
const ownDir = (): string => process.env['CODEX_HOME'] || join(homedir(), '.codex')
/** استخدمت Codex على هذا الجهاز؟ دخوله ممكن يكون في سلسلة مفاتيح Windows، فنشوف وجود المجلد بس. */
export const codexHere = (): boolean => existsSync(ownDir())

const baseDir = (): string => join(app.getPath('userData'), 'codex-accounts')

export function homeDir(id: string): string {
  if (!ID.test(id)) throw new Error('bad profile id')
  return join(baseDir(), id)
}

/* ───────── الاتصال بالبرنامج: سطر JSON لكل رسالة ───────── */

type Listener = (method: string, params: Json) => void

export interface Server {
  rpc(method: string, params?: Json, timeout?: number): Promise<Json>
  /** اشتغل ومعه تطبيقات الحساب وإضافاته. */
  apps: boolean
  listeners: Set<Listener>
  /** أدوات جسر للردود الجارية: محادثة Codex ← من ينفذ. */
  tools: Map<string, (name: string, input: unknown) => Promise<ToolAnswer>>
  /** يكتمل إذا انقفل البرنامج. */
  closed: Promise<void>
  stop(): void
  /** جلسة جسر ← محادثة Codex المفتوحة في الذاكرة. key: النموذج والتعليمات التي بدأت بها. */
  sessions: Map<string, { thread: string; key: string }>
  limits: Json
  active: number
  idle: NodeJS.Timeout | null
}

const GONE = 'توقف Codex فجأة. جرّب مرة ثانية.'
const servers = new Map<string, Promise<Server>>()
const children = new Set<ChildProcessWithoutNullStreams>()

async function open(id: string, apps: boolean): Promise<Server> {
  const program = findProgram()
  if (!program) throw new NoProgram('ما لقيت Codex على جهازك. سجّل دخول الحساب من الإعدادات، وجسر يثبّته لك.')
  if (fromWinget(program.file)) await trusted(VENDOR, program.file)
  const own = isOwn(id)
  const home = own ? ownDir() : homeDir(id)
  // مجلد عمل فاضي: الحساب يرد على المحادثة فقط، وما يشوف ملفاتك.
  const cwd = join(baseDir(), 'empty')
  mkdirSync(cwd, { recursive: true })
  if (!own) {
    mkdirSync(home, { recursive: true })
    writeFileSync(join(home, 'config.toml'), config(apps), 'utf8')
  }

  const env: NodeJS.ProcessEnv = {}
  for (const [k, v] of Object.entries(process.env)) {
    // أي مفتاح أو إعداد آخر في البيئة قد يحوّل الحساب عن اشتراكه.
    if (!/^(codex|openai|chatgpt|electron_)/i.test(k) && !/(_KEY|APIKEY|TOKEN|SECRET|PASSWORD|PASSWD|CREDENTIAL)/i.test(k)) env[k] = v
  }
  env['CODEX_HOME'] = home
  if (program.node) env['ELECTRON_RUN_AS_NODE'] = '1'

  const child = spawn(program.file, [...program.lead, 'app-server', ...(own ? overrides() : [])], { cwd, env, windowsHide: true, stdio: 'pipe' })
  children.add(child)
  child.stdin.on('error', () => undefined)
  child.stderr.resume()

  const waiting = new Map<number, { resolve: (v: Json) => void; reject: (e: Error) => void }>()
  let next = 0
  let alive = true
  const send = (m: Json): void => void child.stdin.write(`${JSON.stringify(m)}\n`)
  const closed = new Promise<void>((done) => {
    const end = (): void => {
      alive = false
      children.delete(child)
      for (const w of [...waiting.values()]) w.reject(new UserError(GONE))
      waiting.clear()
      done()
    }
    child.on('close', end)
    child.on('error', end)
  })

  const server: Server = {
    apps,
    listeners: new Set(),
    tools: new Map(),
    closed,
    sessions: new Map(),
    limits: {},
    active: 0,
    idle: null,
    stop: () => void child.kill(),
    rpc: (method, params, timeout = MINUTE) =>
      new Promise((resolve, reject) => {
        if (!alive) return reject(new UserError(GONE))
        const n = ++next
        const timer = setTimeout(() => {
          waiting.delete(n)
          reject(new UserError('Codex ما رد. جرّب مرة ثانية.'))
        }, timeout)
        waiting.set(n, {
          resolve: (v) => {
            clearTimeout(timer)
            resolve(v)
          },
          reject: (e) => {
            clearTimeout(timer)
            reject(e)
          }
        })
        send(params ? { id: n, method, params } : { id: n, method })
      })
  }

  createInterface({ input: child.stdout.setEncoding('utf8'), crlfDelay: Infinity }).on('line', (raw) => {
    let m: Json
    try {
      m = obj(JSON.parse(raw))
    } catch {
      return
    }
    const method = m['method']
    if (typeof method === 'string') {
      const q = obj(m['params'])
      const use = method === 'item/tool/call' && !q['namespace'] ? server.tools.get(String(q['threadId'])) : undefined
      if (m['id'] !== undefined && use) {
        void use(String(q['tool']), q['arguments']).then((r) => alive && send({ id: m['id'], result: { contentItems: [{ type: 'inputText', text: r.text }, ...(r.images ?? []).map((p) => ({ type: 'inputImage', imageUrl: dataUrl(p) }))], success: !r.error } }))
        return
      }
      // البرنامج يطلب شيئًا ثانيًا (موافقة على أمر مثلًا): الجواب دائمًا لا.
      if (m['id'] !== undefined) return send({ id: m['id'], error: { code: -32601, message: 'Not supported by this client' } })
      const params = obj(m['params'])
      if (method === 'account/rateLimits/updated') {
        const limits = obj(params['rateLimits'])
        if (limits['primary'] || limits['secondary']) server.limits = limits
      }
      for (const l of [...server.listeners]) l(method, params)
      return
    }
    const w = waiting.get(Number(m['id']))
    if (!w) return
    waiting.delete(Number(m['id']))
    if (m['error']) w.reject(new Error(String(obj(m['error'])['message'] ?? 'codex error')))
    else w.resolve(obj(m['result']))
  })

  try {
    await server.rpc('initialize', {
      clientInfo: { name: 'jisr', title: 'Jisr', version: app.getVersion() },
      capabilities: { experimentalApi: true }
    })
  } catch {
    server.stop()
    throw new UserError('تعذّر تشغيل Codex. حدّث إضافة ChatGPT في VS Code، ثم جرّب مرة ثانية.')
  }
  send({ method: 'initialized' })
  return server
}

/** يشغّل البرنامج لهذا الحساب إذا ما كان شغالًا، ويقفله إذا طوّل بدون استخدام. */
async function use<T>(id: string, fn: (s: Server) => Promise<T>): Promise<T> {
  const apps = getProfile(id)?.tools === true
  let opening = servers.get(id)
  // شغّلت الإضافات أو وقّفتها: يبدأ من جديد بها، إلا إذا فيه رد جاري.
  const now = await opening?.catch(() => null)
  if (now && now.apps !== apps && now.active === 0 && servers.get(id) === opening) {
    servers.delete(id)
    now.stop()
  }
  opening = servers.get(id)
  if (!opening) {
    const mine = open(id, apps)
    opening = mine
    servers.set(id, mine)
    const forget = (): void => {
      if (servers.get(id) === mine) servers.delete(id)
    }
    mine.then((s) => void s.closed.then(forget), forget)
  }
  const s = await opening
  if (s.idle) clearTimeout(s.idle)
  s.idle = null
  s.active++
  try {
    return await fn(s)
  } finally {
    if (--s.active === 0) {
      s.idle = setTimeout(() => {
        if (servers.get(id) === opening) servers.delete(id)
        s.stop()
      }, s.sessions.size ? IDLE : IDLE_EMPTY)
      s.idle.unref()
    }
  }
}

export { use as useCodex }

export function stopCodex(): void {
  for (const c of children) c.kill()
}

/* ───────── تسجيل الدخول ───────── */

/** الحساب المسجّل في هذا المجلد، أو null. */
export async function codexAccount(id: string): Promise<PlanAccount | null> {
  const a = obj((await use(id, (s) => s.rpc('account/read', {})))['account'])
  return a['type'] === 'chatgpt' ? { email: String(a['email'] ?? ''), plan: String(a['planType'] ?? '') } : null
}

let cancelLogin: (() => void) | null = null

/** يفتح صفحة الدخول الرسمية في المتصفح وينتظر حتى تنتهي. */
export async function signInCodex(id: string, onUrl: (url: string) => void): Promise<void> {
  cancelCodexSignIn()
  let cancelled = false
  let wake = (): void => undefined
  const cancel = (): void => {
    cancelled = true
    wake()
  }
  cancelLogin = cancel
  const stopped = (): UserError => new UserError('ألغيت تسجيل الدخول.')
  try {
    await use(id, async (s) => {
      if (cancelled) throw stopped()
      const results: Json[] = []
      const listen: Listener = (method, params) => {
        if (method !== 'account/login/completed') return
        results.push(params)
        wake()
      }
      s.listeners.add(listen)
      let gone = false
      void s.closed.then(() => {
        gone = true
        wake()
      })
      const timer = setTimeout(cancel, 10 * MINUTE)
      let loginId = ''
      try {
        const r = await s.rpc('account/login/start', { type: 'chatgpt', useHostedLoginSuccessPage: true, appBrand: 'chatgpt' }).catch((e: Error) => {
          throw e instanceof UserError ? e : new UserError('تعذّر فتح تسجيل الدخول. اقفل أي تسجيل دخول ثانٍ لـ Codex، ثم جرّب مرة ثانية.')
        })
        loginId = String(r['loginId'] ?? '')
        const url = new URL(String(r['authUrl']))
        if (url.protocol !== 'https:' || !/(^|\.)(openai|chatgpt)\.com$/.test(url.hostname)) throw new UserError('رابط الدخول غير متوقع، فما فتحته.')
        if (cancelled) throw stopped()
        onUrl(url.href)
        if (testProgram() === undefined) void shell.openExternal(url.href).catch(() => undefined)
        for (;;) {
          const done = results.find((x) => x['loginId'] === loginId)
          if (done?.['success'] === true) return
          if (cancelled) throw stopped()
          if (done || gone) throw new UserError('ما اكتمل تسجيل الدخول. جرّب مرة ثانية.')
          await new Promise<void>((resolve) => (wake = resolve))
        }
      } finally {
        clearTimeout(timer)
        s.listeners.delete(listen)
        if (cancelled && loginId) await s.rpc('account/login/cancel', { loginId }).catch(() => undefined)
      }
    })
  } finally {
    if (cancelLogin === cancel) cancelLogin = null
  }
}

export function cancelCodexSignIn(): void {
  cancelLogin?.()
  cancelLogin = null
}

/** يسجّل الخروج عند OpenAI ثم يحذف مجلد الحساب. دخولك في VS Code يبقى كما هو. */
export async function forgetCodex(id: string): Promise<void> {
  if (isOwn(id)) {
    const s = await servers.get(id)?.catch(() => null)
    s?.stop()
    return s?.closed
  }
  if (existsSync(homeDir(id))) {
    await use(id, async (s) => {
      await s.rpc('account/logout').catch(() => undefined)
      s.stop()
      await s.closed
    }).catch(() => undefined)
  }
  rmSync(homeDir(id), { recursive: true, force: true, maxRetries: 10, retryDelay: 200 })
}

/* ───────── النماذج والاستخدام ───────── */

/** النماذج المتاحة لهذا الاشتراك، والافتراضي منها. */
export async function codexModels(id: string): Promise<{ models: ModelInfo[]; first: string }> {
  return use(id, async (s) => {
    const rows: Json[] = []
    let cursor: unknown = null
    do {
      const page = await s.rpc('model/list', cursor ? { cursor } : {})
      rows.push(...((page['data'] as Json[] | undefined) ?? []).map(obj))
      cursor = page['nextCursor']
    } while (cursor && rows.length < 200)
    const shown = rows.filter((m) => m['hidden'] !== true && m['model'])
    if (shown.length === 0) throw new UserError('ما لقيت نماذج متاحة لهذا الاشتراك.')
    return {
      models: shown.map((m) => ({
        id: String(m['model']),
        label: String(m['displayName'] || m['model']),
        maxOutput: null,
        maxInput: null,
        efforts: ((m['supportedReasoningEfforts'] as Json[] | undefined) ?? []).map((e) => String(obj(e)['reasoningEffort'] ?? '')).filter(Boolean),
        defaultEffort: m['defaultReasoningEffort'] ? String(m['defaultReasoningEffort']) : null
      })),
      first: String((shown.find((m) => m['isDefault'] === true) ?? shown[0])['model'])
    }
  })
}

function windows(limits: Json): PlanLimit[] {
  return [limits['primary'], limits['secondary']]
    .filter(Boolean)
    .map(obj)
    .map((w) => ({
      percent: Math.min(100, Math.max(0, count(w['usedPercent']))),
      resetsAt: count(w['resetsAt']) ? count(w['resetsAt']) * 1000 : null,
      minutes: count(w['windowDurationMins']) || null
    }))
}

/** نسبة الاستخدام كما تقولها OpenAI: النافذة القصيرة، والطويلة (الأسبوع غالبًا). بدون إرسال أي رسالة. */
export async function codexUsage(id: string): Promise<PlanUsage | null> {
  const r = await use(id, (s) => s.rpc('account/rateLimits/read'))
  const all = windows(obj(obj(r['rateLimitsByLimitId'])['codex'] ?? r['rateLimits']))
  const short = (l: PlanLimit): boolean => (l.minutes ?? 0) <= 24 * 60
  return { session: all.find(short) ?? null, week: all.find((l) => !short(l)) ?? null, at: Date.now() }
}

/* ───────── الرد ───────── */

const LIMIT = /^(usageLimitExceeded|sessionBudgetExceeded|\w+SpendLimitExceeded)$/
const DOWN =
  /^(serverOverloaded|internalServerError|policyCapacityUnavailable|httpConnectionFailed|responseStreamConnectionFailed|responseStreamDisconnected|responseTooManyFailedAttempts)$/

function failure(error: Json, limits: Json, model: string): Error {
  const raw = error['codexErrorInfo']
  const info = typeof raw === 'string' ? raw : (Object.keys(obj(raw))[0] ?? '')
  const status = count(obj(obj(raw)[info])['httpStatusCode'])
  let text = String(error['message'] ?? '')
  try {
    const inner = obj(JSON.parse(text))
    text = String(inner['detail'] ?? obj(inner['error'])['message'] ?? text)
  } catch {
    // نص عادي.
  }
  if (info === 'unauthorized' || status === 401) return new SignedOut('انتهى تسجيل دخول هذا الحساب. سجّل دخوله من الإعدادات.')
  if (LIMIT.test(info) || status === 402) {
    const full = windows(limits).filter((l) => l.percent >= 100 && l.resetsAt)
    const at = Math.max(0, ...full.map((l) => l.resetsAt ?? 0))
    return new ProviderStop('rate', 'وصل هذا الاشتراك لحد الاستخدام.', at ? Math.max(MINUTE, at - Date.now()) : 30 * MINUTE)
  }
  if (info === 'rateLimitExceeded' || status === 429) return new ProviderStop('rate', 'طلبات كثيرة على هذا الاشتراك الآن.', MINUTE)
  if (info === 'modelNotFound' || /model is not supported/i.test(text)) {
    return new UserError(`النموذج «${model}» غير متاح لهذا الاشتراك. اختر نموذجًا آخر من مربع الكتابة.`)
  }
  if (info === 'contextWindowExceeded') return new UserError('المحادثة أطول من اللي يقدر عليه هذا النموذج. ابدأ محادثة جديدة، أو اختر نموذجًا آخر.')
  if (DOWN.test(info)) return new ProviderStop('down', 'ChatGPT لا يستجيب الآن، أو الإنترنت مقطوع.', MINUTE)
  return new UserError(`رفض ChatGPT الطلب: ${text.slice(0, 300) || 'بدون سبب.'}`)
}

/** ما عاد لها حاجة: خلص الفريق، أو انحذفت المحادثة. */
export async function endCodexSession(account: string, session: string): Promise<void> {
  const s = await servers.get(account)
  const live = s?.sessions.get(session)
  if (!s || !live) return
  s.sessions.delete(session)
  await s.rpc('thread/unsubscribe', { threadId: live.thread })
}

/** نفس واجهة المزوّدين، لكن عبر Codex والاشتراك. apiKey هنا هو معرّف الحساب. */
export async function streamCodex(o: PlanStreamOptions): Promise<StreamResult> {
  if (o.signal.aborted) throw new AbortedError()
  // الجلسة تعيش في ذاكرة البرنامج فقط: إذا انقفل، نرسل المحادثة كاملة من نسخة جسر.
  if (o.session?.resume && !servers.has(o.apiKey)) throw new SessionLost()
  return use(o.apiKey, async (s) => {
    const tools = (o.toolbox?.specs ?? []).map((t) => ({ type: 'function', name: t.name, description: t.description, inputSchema: t.schema }))
    // تغيّرت الأدوات؟ محادثة جديدة بها.
    const key = `${o.model}\n${o.system ?? ''}\n${JSON.stringify(tools)}`
    const drop = (thread: string): void => {
      if (o.session) s.sessions.delete(o.session.id)
      void s.rpc('thread/unsubscribe', { threadId: thread }).catch(() => undefined)
    }
    let thread: string
    if (o.session?.resume) {
      const live = s.sessions.get(o.session.id)
      if (!live) throw new SessionLost()
      // تغيّر النموذج أو التعليمات: محادثة جديدة بها من البداية.
      if (live.key !== key) {
        drop(live.thread)
        throw new SessionLost()
      }
      thread = live.thread
    } else {
      const r = await s
        .rpc('thread/start', {
          model: o.model,
          baseInstructions: 'You are ChatGPT.',
          developerInstructions: o.system ?? '',
          approvalPolicy: 'never',
          sandbox: 'read-only',
          environments: [],
          ephemeral: true,
          isolatedDynamicTools: true,
          ...(tools.length ? { dynamicTools: tools } : {})
        })
        .catch((e: Error) => {
          throw e instanceof UserError ? e : new UserError(`ما قدر Codex يبدأ المحادثة. حدّث إضافة ChatGPT في VS Code. ${e.message.slice(0, 200)}`)
        })
      thread = String(obj(r['thread'])['id'])
    }
    try {
      const seen = pieces(o.messages)
      const at = o.messages.length - 1
      const last: Json[] = seen[at]?.map((p) => ('text' in p ? { type: 'text', text: p.text } : { type: 'image', url: dataUrl(p.image) })) ?? [{ type: 'text', text: o.messages[at]?.content ?? '' }]
      const items = o.messages
        .slice(0, -1)
        .map((m, i) => ({
          type: 'message',
          role: m.role,
          content: seen[i]?.map((p) => ('text' in p ? { type: 'input_text', text: p.text } : { type: 'input_image', image_url: dataUrl(p.image) })) ?? [
            { type: m.role === 'user' ? 'input_text' : 'output_text', text: m.content }
          ]
        }))
        .filter((_, i) => o.messages[i].content !== '[بداية المحادثة]')
      if (items.length) await s.rpc('thread/inject_items', { threadId: thread, items })
      const result = await turn(s, thread, last, o)
      if (o.session) s.sessions.set(o.session.id, { thread, key })
      else drop(thread)
      return result
    } catch (e) {
      drop(thread)
      throw e
    }
  })
}

function turn(s: Server, thread: string, input: Json[], o: PlanStreamOptions): Promise<StreamResult> {
  return new Promise((resolve, reject) => {
    if (o.signal.aborted) return reject(new AbortedError())
    let full = ''
    let usage: Json = {}
    const streamed = new Set<string>()
    const say = (t: string): void => {
      if (!t || o.signal.aborted) return
      full += t
      o.onToken(t)
    }
    const gap = (): void => {
      if (full && !full.endsWith('\n\n')) say('\n\n')
    }
    const box = o.toolbox
    if (box) s.tools.set(thread, (name, input) => box.call(name, input, blockWriter(() => full, say)))
    const finish = (fn: () => void): void => {
      s.listeners.delete(listen)
      s.tools.delete(thread)
      o.signal.removeEventListener('abort', abort)
      fn()
    }
    const listen: Listener = (method, p) => {
      if (p['threadId'] !== thread) return
      const item = obj(p['item'])
      if (method === 'item/agentMessage/delta') {
        const id = String(p['itemId'])
        if (!streamed.has(id)) gap()
        streamed.add(id)
        say(String(p['delta'] ?? ''))
      } else if (method === 'item/completed' && item['type'] === 'agentMessage' && !streamed.has(String(item['id']))) {
        gap()
        say(String(item['text'] ?? ''))
      } else if (method === 'thread/tokenUsage/updated') {
        usage = obj(obj(p['tokenUsage'])['last'])
      } else if (method === 'turn/completed') {
        const t = obj(p['turn'])
        finish(() => {
          if (t['status'] === 'completed') {
            resolve({ text: full.trim(), tokensIn: count(usage['inputTokens']), tokensOut: count(usage['outputTokens']), refused: false })
          } else if (t['status'] === 'interrupted') reject(new AbortedError())
          else reject(failure(obj(t['error']), s.limits, o.model))
        })
      }
    }
    const started = s.rpc('turn/start', { threadId: thread, input, environments: [], ...(o.effort ? { effort: o.effort } : {}) })
    const abort = (): void => {
      finish(() => reject(new AbortedError()))
      void started.then((r) => s.rpc('turn/interrupt', { threadId: thread, turnId: obj(r['turn'])['id'] })).catch(() => undefined)
    }
    s.listeners.add(listen)
    o.signal.addEventListener('abort', abort, { once: true })
    started.catch((e: Error) => finish(() => reject(e instanceof UserError ? e : new UserError(`رفض Codex الطلب: ${e.message.slice(0, 300)}`))))
    void s.closed.then(() => finish(() => reject(new UserError(GONE))))
  })
}
