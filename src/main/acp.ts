import { app, shell } from 'electron'
import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process'
import { existsSync, mkdirSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { delimiter, join } from 'node:path'
import { createInterface } from 'node:readline'
import type { ModelInfo } from '../shared/types'
import { openGate, type Gate } from './approvals'
import { promptFrom, SessionLost, SignedOut, type PlanAccount, type PlanStreamOptions } from './claudeCode'
import { count, obj, type Json } from './codex'
import { ProviderStop, UserError } from './errors'
import { BASIC_ENV } from './mcp'
import { AbortedError } from './providers/errors'
import { museEfforts } from './providers/meta'
import type { StreamResult } from './providers/types'
import { getMeta, setMeta } from './repo'
import { blockWriter } from './tools'
import { killTree } from './tools/terminal'
import { pieces } from './vision'

// حساب Gemini وحساب Muse بتسجيل الدخول: جسر يشغّل البرنامج الرسمي كما هو (Antigravity من Google، و Muse Code من Meta)
// ويكلمه بالطريقة الرسمية للواجهات (Agent Client Protocol). البرنامج هو اللي يسجّل الدخول ويتصل ويحسب استخدامك.
// جسر ما يقرأ بيانات الدخول ولا يستخدمها بنفسه: شروطهم تسمح بالواجهة، وما تسمح بأخذ الدخول من البرنامج.

export type AcpProvider = 'google' | 'meta'
export const isAcp = (p: string): p is AcpProvider => p === 'google' || p === 'meta'

const ID = /^[0-9a-f-]{36}$/
const MINUTE = 60_000
/** البرنامج يبقى شغالًا بين الردود ويتذكر المحادثة، ويقفل بعد هذا الوقت بدون استخدام. */
const IDLE = 10 * MINUTE
/** ما عنده محادثة (قراءة نماذج): يقفل ويرجع الرام. Muse ياخذ وقت لين يجهز، فينتظر أول رسالة منك شوي. */
const IDLE_EMPTY: Record<AcpProvider, number> = { google: 20_000, meta: 3 * MINUTE }
/** Muse ياخذ نص دقيقة أو أكثر لين يجهز على جهاز مشغول. */
const START = 3 * MINUTE

const NAME: Record<AcpProvider, { ai: string; program: string; company: string; signer: RegExp; size: string }> = {
  google: { ai: 'Gemini', program: 'Antigravity', company: 'Google', signer: /\bO=Google LLC\b/, size: 'حوالي ٣٢٠ م.ب' },
  meta: { ai: 'Muse', program: 'Muse Code', company: 'Meta', signer: /\bO="?Meta Platforms, Inc/, size: 'حوالي ٤١٠ م.ب' }
}

/* ───────── البرنامج والمجلدات ───────── */

interface Program {
  file: string
  lead: string[]
  node: boolean
}

const testProgram = (p: AcpProvider): string | undefined =>
  app.isPackaged ? undefined : process.env[p === 'google' ? 'JISR_TEST_AGY' : 'JISR_TEST_MUSE']

const local = (): string => process.env['LOCALAPPDATA'] ?? join(app.getPath('home'), 'AppData', 'Local')
const museDir = (): string => join(local(), 'Programs', 'muse')

function findProgram(p: AcpProvider): Program | null {
  const test = testProgram(p)
  if (test !== undefined) return existsSync(test) ? { file: process.execPath, lead: [test], node: true } : null
  if (p === 'google') {
    const path = (process.env['PATH'] ?? '').split(delimiter).filter(Boolean)
    const file = [join(local(), 'agy', 'bin'), ...path].map((d) => join(d, 'agy.exe')).find((f) => existsSync(f))
    return file ? { file, lead: [], node: false } : null
  }
  // مشغّل Meta يحط كل نسخة بملفها: نأخذ الأحدث.
  if (!existsSync(museDir())) return null
  const found = readdirSync(museDir())
    .filter((f) => /^muse-bin-[\w.-]+\.exe$/.test(f))
    .map((f) => join(museDir(), f))
    .sort((a, b) => statSync(b).mtimeMs - statSync(a).mtimeMs)
  return found[0] ? { file: found[0], lead: [], node: false } : null
}

export const hasProgram = (p: AcpProvider): boolean => findProgram(p) !== null

function powershell(command: string, env: NodeJS.ProcessEnv, timeout: number, track?: (c: ChildProcessWithoutNullStreams) => void): Promise<{ code: number | null; out: string }> {
  return new Promise((resolve) => {
    const child = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', command], { env, windowsHide: true, stdio: 'pipe' })
    children.add(child)
    track?.(child)
    let out = ''
    const add = (d: string): void => void (out = (out + d).slice(-20_000))
    child.stdout.setEncoding('utf8').on('data', add)
    child.stderr.setEncoding('utf8').on('data', add)
    child.stdin.on('error', () => undefined)
    child.stdin.end()
    const timer = setTimeout(() => killTree(child), timeout)
    const end = (code: number | null): void => {
      clearTimeout(timer)
      children.delete(child)
      resolve({ code, out })
    }
    child.on('close', end)
    child.on('error', () => end(null))
  })
}

/** قبل أول تشغيل لكل نسخة: لازم يكون موقّعًا من Google أو Meta نفسها. */
async function trusted(p: AcpProvider, file: string): Promise<void> {
  const key = `signed:${file}`
  const { mtimeMs, size } = statSync(file)
  const mark = `${mtimeMs}|${size}`
  if (getMeta(key) === mark) return
  const { code, out } = await powershell(
    "$s = Get-AuthenticodeSignature -LiteralPath $env:JISR_FILE; Write-Output ($s.Status.ToString() + '|' + $s.SignerCertificate.Subject)",
    { ...basics(), JISR_FILE: file },
    2 * MINUTE
  )
  if (code !== 0) throw new UserError(`ما قدرت أفحص توقيع برنامج ${NAME[p].program}. جرّب مرة ثانية.`)
  const [status, subject] = [out.split('|')[0].trim(), out.slice(out.indexOf('|') + 1)]
  if (status !== 'Valid' || !NAME[p].signer.test(subject)) {
    throw new UserError(`برنامج ${NAME[p].program} على جهازك ما قدرت أتأكد أنه من ${NAME[p].company}، فما شغّلته. احذفه وثبّته من جديد.`)
  }
  setMeta(key, mark)
}

const baseDir = (): string => join(app.getPath('userData'), 'acp-accounts')

function homeDir(id: string): string {
  if (!ID.test(id)) throw new Error('bad profile id')
  return join(baseDir(), id)
}

/** مجلد عمل فاضي: الحساب يرد على المحادثة فقط، وما يشوف ملفاتك. */
function emptyDir(): string {
  const cwd = join(baseDir(), 'empty')
  mkdirSync(cwd, { recursive: true })
  return cwd
}

/** الأساسيات والبروكسي بس: مفاتيحك الثانية على الجهاز (OpenAI و GitHub وغيرها) ما توصل لهم. */
const basics = (): NodeJS.ProcessEnv =>
  Object.fromEntries(Object.entries(process.env).filter(([k]) => BASIC_ENV.test(k) || /^((https?|all|no)_proxy|ssl_cert_(file|dir)|os|number_of_processors|public|allusersprofile|commonprogramfiles|programw6432|processor_architew6432)$/i.test(k)))

function environment(p: AcpProvider, home: string, node: boolean): NodeJS.ProcessEnv {
  const env = basics()
  delete env['HOMEDRIVE']
  delete env['HOMEPATH']
  // كل حساب بمجلده: إعداداته وسجله ما تختلط بشغلك أنت على نفس البرنامج.
  env['USERPROFILE'] = env['HOME'] = home
  if (p === 'meta') {
    env['XDG_CONFIG_HOME'] = join(home, '.config')
    env['MUSE_LOGIN'] = '0'
    // «مذكّر الأهداف» يرسل طلبات زيادة بعد كل رد وتنحسب عليك.
    env['MUSE_EXPERIMENTAL_GOAL_REMINDER'] = 'off'
  }
  // برنامج وهمي في الاختبار.
  if (node) Object.assign(env, { ELECTRON_RUN_AS_NODE: '1', JISR_FAKE_ACP: process.env['JISR_FAKE_ACP'] })
  return env
}

// برنامج Google فيه أدوات ملفات وطرفية: وكيل بدون أي أداة منها، وفوقه قفل ثانٍ يرفضها. أدوات جسر بس، وجسر يسألك قبلها.
const AGENT = `---
name: jisr
description: Conversation only, with the tools of the jisr MCP server.
excludeDefaultComponents: true
---
`
const LOCKED = {
  permissions: {
    allow: ['mcp(jisr/*)'],
    deny: ['command(*)', 'command(regex:.*)', 'read_file(*)', 'write_file(*)', 'read_url(*)', 'execute_url(*)']
  },
  allowNonWorkspaceAccess: false
}

function prepareHome(p: AcpProvider, id: string): string {
  const home = homeDir(id)
  mkdirSync(home, { recursive: true })
  if (p === 'google') {
    const agents = join(home, '.gemini', 'config', 'agents')
    const settings = join(home, '.gemini', 'antigravity-cli')
    mkdirSync(agents, { recursive: true })
    mkdirSync(settings, { recursive: true })
    writeFileSync(join(agents, 'jisr.md'), AGENT, 'utf8')
    writeFileSync(join(settings, 'settings.json'), JSON.stringify(LOCKED, null, 2), 'utf8')
  }
  return home
}

const children = new Set<ChildProcessWithoutNullStreams>()

async function start(p: AcpProvider, id: string, args: string[]): Promise<ChildProcessWithoutNullStreams> {
  const program = findProgram(p)
  if (!program) throw new SignedOut(`برنامج ${NAME[p].program} ما عاد على جهازك. سجّل دخول هذا الحساب من الإعدادات، وجسر يثبّته لك.`)
  if (!program.node) await trusted(p, program.file)
  const child = spawn(program.file, [...program.lead, ...args], {
    cwd: emptyDir(),
    env: environment(p, prepareHome(p, id), program.node),
    windowsHide: true,
    stdio: 'pipe'
  })
  children.add(child)
  child.on('close', () => children.delete(child))
  child.on('error', () => children.delete(child))
  child.stdin.on('error', () => undefined)
  return child
}

export function stopAcp(): void {
  for (const c of children) c.kill()
}

/** أمر قصير: حالة الدخول، أو الخروج. */
async function short(p: AcpProvider, id: string, args: string[]): Promise<number | null> {
  const child = await start(p, id, args)
  child.stdout.resume()
  child.stderr.resume()
  child.stdin.end()
  return new Promise((resolve) => {
    const timer = setTimeout(() => child.kill(), MINUTE)
    const end = (code: number | null): void => {
      clearTimeout(timer)
      resolve(code)
    }
    child.on('close', end)
    child.on('error', () => end(null))
  })
}

/* ───────── التثبيت بضغطة منك ───────── */

const INSTALL: Record<AcpProvider, string> = {
  google: "& ([scriptblock]::Create((Invoke-RestMethod -UseBasicParsing 'https://antigravity.google/cli/install.ps1'))) --skip-path --skip-aliases",
  meta: "& ([scriptblock]::Create((Invoke-RestMethod -UseBasicParsing 'https://dev.meta.ai/install.ps1')))"
}

const sizeOf = (dir: string): number => {
  try {
    return readdirSync(dir, { withFileTypes: true }).reduce((n, f) => n + (f.isFile() ? statSync(join(dir, f.name)).size : 0), 0)
  } catch {
    return 0
  }
}

/** يشغّل مثبّت Google أو Meta الرسمي كما هو، في مكانه المعتاد، وبدون تغيير PATH. */
async function install(p: AcpProvider, say: (text: string) => void, track: (c: ChildProcessWithoutNullStreams) => void): Promise<void> {
  if (testProgram(p) !== undefined) throw new UserError(`ما قدرت أثبّت ${NAME[p].program}.`)
  const { program, company, size } = NAME[p]
  say(`ينزّل ${program} من ${company} (${size})…`)
  const from = p === 'google' ? join(local(), 'antigravity', 'staging') : museDir()
  // مثبّت Google ينسى نسخة التنزيل وراه (٣٢٠ م.ب).
  const left = p === 'google' ? join(from, 'agy.exe') : ''
  const mine = left && !existsSync(left)
  const timer = setInterval(() => {
    const mb = Math.round(sizeOf(from) / 1024 / 1024)
    if (mb > 0) say(`ينزّل ${program} من ${company} (${size}). نزل ${mb.toLocaleString('ar-u-nu-arab')} م.ب`)
  }, 2_000)
  try {
    const env = { ...basics(), MUSE_NO_MODIFY_PATH: '1', MUSE_LOGIN: '0' }
    const command = `$ErrorActionPreference='Stop'; $ProgressPreference='SilentlyContinue'; [Net.ServicePointManager]::SecurityProtocol=[Net.SecurityProtocolType]::Tls12; ${INSTALL[p]}`
    const { code, out } = await powershell(command, env, 30 * MINUTE, track)
    if (!hasProgram(p)) {
      console.error(`[install ${p}]`, code, out.slice(-1_000))
      throw new UserError(`ما اكتمل تنزيل ${program}. تأكد من الإنترنت والمساحة، ثم جرّب مرة ثانية.`)
    }
  } finally {
    clearInterval(timer)
    if (mine) rmSync(left, { force: true })
  }
}

/* ───────── الاتصال بالبرنامج: سطر JSON لكل رسالة ───────── */

class RpcError extends Error {
  constructor(
    readonly code: number,
    message: string
  ) {
    super(message)
  }
}

type Update = (update: Json) => void
/** البرنامج يطلب منك تفتح رابطًا. يرجع true إذا انفتح. */
type OnLink = (url: string, message: string) => boolean

interface Live {
  acp: string
  key: string
  gate: Gate | null
}

interface Server {
  rpc(method: string, params: Json, timeout?: number): Promise<Json>
  notify(method: string, params: Json): void
  updates: Map<string, Update>
  onLink: OnLink | null
  closed: Promise<void>
  stop(): void
  /** جلسة جسر ← جلسة البرنامج. */
  sessions: Map<string, Live>
  active: number
  idle: NodeJS.Timeout | null
}

const gone = (p: AcpProvider): string => `توقف ${NAME[p].program} فجأة. جرّب مرة ثانية.`
const servers = new Map<string, Promise<Server>>()

const MUSE_ARGS = [
  'acp',
  '--no-session-log',
  // بدون أي أداة: لا ملفات ولا طرفية. محادثة فقط.
  ...['--preset', 'empty', '--disable-shell', '--disable-write', '--disable-sandbox', '--disable-request-user-input'],
  // «المساهمة» تشارك محادثاتك لتدريب Meta، وهي شغالة عندهم تلقائيًا.
  ...['--contributor-mode', 'off']
]

/** حسابات Muse اللي برنامجها ما يبدّل النموذج وهو شغال: نعطيه النموذج وقت التشغيل. */
const fixedModel = new Set<string>()
class ModelAtStart extends Error {}

/** Muse ياخذ الجهد وقت التشغيل بس. */
const argsFor = (p: AcpProvider, model: string, effort: string | null): string[] =>
  p === 'google'
    ? ['acp', '--agent', 'jisr', '--disable-telemetry']
    : [...MUSE_ARGS, ...(model ? ['--model', model] : []), ...(effort ? ['-c', `reasoning_effort=${JSON.stringify(effort)}`] : [])]

async function open(p: AcpProvider, id: string, args: string[]): Promise<Server> {
  const child = await start(p, id, args)
  child.stderr.resume()
  const waiting = new Map<number, { resolve: (v: Json) => void; reject: (e: Error) => void }>()
  let next = 0
  let alive = true
  const send = (m: Json): void => void child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', ...m })}\n`)
  const closed = new Promise<void>((done) => {
    const end = (): void => {
      alive = false
      for (const w of [...waiting.values()]) w.reject(new UserError(gone(p)))
      waiting.clear()
      for (const s of server.sessions.values()) s.gate?.close()
      done()
    }
    child.on('close', end)
    child.on('error', end)
  })
  const server: Server = {
    updates: new Map(),
    onLink: null,
    closed,
    sessions: new Map(),
    active: 0,
    idle: null,
    stop: () => void child.kill(),
    notify: (method, params) => void (alive && send({ method, params })),
    rpc: (method, params, timeout = MINUTE) =>
      new Promise((resolve, reject) => {
        if (!alive) return reject(new UserError(gone(p)))
        const n = ++next
        const timer = timeout
          ? setTimeout(() => {
              waiting.delete(n)
              reject(new UserError(`${NAME[p].program} ما رد. جرّب مرة ثانية.`))
            }, timeout)
          : undefined
        waiting.set(n, {
          resolve: (v) => (clearTimeout(timer), resolve(v)),
          reject: (e) => (clearTimeout(timer), reject(e))
        })
        send({ id: n, method, params })
      })
  }

  /** البرنامج يسأل جسر. اللي ما نعرفه جوابه لا. */
  const asked = (method: string, q: Json): Json | null => {
    if (method === 'session/request_permission') {
      // أدوات جسر ما تمر من هنا (جسر يسألك عنها بنفسه)، فأي طلب هو لأداة من أدوات البرنامج: مرفوض.
      const no = ((q['options'] as Json[] | undefined) ?? []).map(obj).find((o) => o['kind'] === 'reject_once')
      return { outcome: no ? { outcome: 'selected', optionId: no['optionId'] } : { outcome: 'cancelled' } }
    }
    if (method === 'elicitation/create') {
      const ok = q['mode'] === 'url' && server.onLink?.(String(q['url'] ?? ''), String(q['message'] ?? ''))
      return { action: ok ? 'accept' : 'decline' }
    }
    return null
  }

  createInterface({ input: child.stdout.setEncoding('utf8'), crlfDelay: Infinity }).on('line', (raw) => {
    let m: Json
    try {
      m = obj(JSON.parse(raw))
    } catch {
      return
    }
    if (typeof m['method'] === 'string') {
      const params = obj(m['params'])
      if (m['id'] !== undefined) {
        const result = asked(m['method'], params)
        send(result ? { id: m['id'], result } : { id: m['id'], error: { code: -32601, message: 'Not supported by this client' } })
      } else if (m['method'] === 'session/update') server.updates.get(String(params['sessionId']))?.(obj(params['update']))
      return
    }
    const w = waiting.get(Number(m['id']))
    if (!w) return
    waiting.delete(Number(m['id']))
    if (m['error']) {
      const e = obj(m['error'])
      w.reject(new RpcError(count(e['code']), String(e['message'] ?? '')))
    } else w.resolve(obj(m['result']))
  })

  try {
    await server.rpc('initialize', {
      protocolVersion: 1,
      clientCapabilities: { elicitation: { url: {} } },
      clientInfo: { name: 'jisr', title: 'Jisr', version: app.getVersion() }
    }, START)
  } catch {
    server.stop()
    throw new UserError(`تعذّر تشغيل ${NAME[p].program}. جرّب مرة ثانية.`)
  }
  return server
}

const serverKey = (id: string, args: string[]): string => `${id}\n${args.join(' ')}`

async function use<T>(p: AcpProvider, id: string, args: string[], fn: (s: Server) => Promise<T>, signal?: AbortSignal): Promise<T> {
  const key = serverKey(id, args)
  const rest = (s: Server, me: Promise<Server>): void => {
    s.idle = setTimeout(() => {
      if (servers.get(key) === me) servers.delete(key)
      s.stop()
    }, s.sessions.size ? IDLE : IDLE_EMPTY[p])
    s.idle.unref()
  }
  let opening = servers.get(key)
  if (!opening) {
    // غيّرت نموذج Muse: البرنامج القديم ما له شغل، يقفل إذا ما عنده رد جاري.
    for (const [k, other] of servers) {
      if (k === key || !k.startsWith(`${id}\n`)) continue
      void other.then((s) => s.active === 0 && s.stop(), () => undefined)
    }
    const mine = open(p, id, args)
    opening = mine
    servers.set(key, mine)
    const forget = (): void => {
      if (servers.get(key) === mine) servers.delete(key)
    }
    // أوقفت الرد وهو يشتغل: يقفل بعد وقته إذا ما احتاجه أحد.
    mine.then((s) => (rest(s, mine), void s.closed.then(forget)), forget)
  }
  const s = await (signal ? stoppable(opening, signal) : opening)
  if (s.idle) clearTimeout(s.idle)
  s.idle = null
  s.active++
  try {
    return await fn(s)
  } finally {
    if (--s.active === 0) rest(s, opening)
  }
}

/** يقفل كل برامج هذا الحساب، حتى اللي للحين يشتغل. */
export async function closeAcp(id: string): Promise<void> {
  const mine = [...servers].filter(([k]) => k.startsWith(`${id}\n`))
  await Promise.all(mine.map(([, s]) => s.then((x) => (x.stop(), x.closed), () => undefined)))
}

/** يفتح جلسة. Google يحتاج نقول له «استخدم دخولك المحفوظ» مرة لكل تشغيل، وما نقولها إلا إذا فيه دخول محفوظ، وإلا فتح المتصفح. */
async function newSession(p: AcpProvider, id: string, s: Server, params: Json): Promise<Json> {
  const ask = (): Promise<Json> => s.rpc('session/new', { cwd: emptyDir(), mcpServers: [], ...params }, START)
  try {
    return await ask()
  } catch (e) {
    if (!(e instanceof RpcError) || e.code !== -32000) throw e
    if (p === 'meta' || !(await signedIn(p, id))) throw new SignedOut(SIGN_AGAIN)
    // -32000: البرنامج نفسه يقول الدخول انتهى. غيرها (نت مقطوع مثلًا) ما يطلّعك من حسابك.
    try {
      await s.rpc('authenticate', { methodId: 'oauth-personal' })
      return await ask()
    } catch (again) {
      throw again instanceof RpcError && again.code === -32000 ? new SignedOut(SIGN_AGAIN) : again
    }
  }
}

const SIGN_AGAIN = 'انتهى تسجيل دخول هذا الحساب. سجّل دخوله من الإعدادات.'

/* ───────── تسجيل الدخول ───────── */

async function signedIn(p: AcpProvider, id: string): Promise<boolean> {
  if (p === 'meta') return true
  const code = await short(p, id, ['login', '--status'])
  if (code !== 0 && code !== 1) throw new UserError(`${NAME[p].program} ما رد. جرّب مرة ثانية.`)
  return code === 0
}

let cancelLogin: (() => void) | null = null
let giveCode: ((code: string) => void) | null = null

export function cancelAcpSignIn(): void {
  cancelLogin?.()
  cancelLogin = null
}

/** رمز صفحة Google. يرجع false إذا ما فيه تسجيل دخول ينتظره. */
export function submitAcpCode(code: string): boolean {
  if (!giveCode) return false
  giveCode(code)
  return true
}

const LOGIN_HOST: Record<AcpProvider, RegExp> = { google: /^accounts\.google\.com$/, meta: /^auth\.meta\.com$/ }

export interface LoginSteps {
  url(url: string): void
  hint(text: string): void
  /** رمز لازم يطابق اللي في الصفحة (Meta). */
  code(code: string): void
}

export async function signInAcp(p: AcpProvider, id: string, steps: LoginSteps, mayInstall: boolean): Promise<void> {
  cancelAcpSignIn()
  let cancelled = false
  let kill = (): void => undefined
  const cancel = (): void => {
    cancelled = true
    kill()
  }
  cancelLogin = cancel
  const stopped = (): UserError => new UserError('ألغيت تسجيل الدخول.')
  const timer = setTimeout(cancel, 40 * MINUTE)
  /** يفتح صفحة الدخول، إذا هي فعلًا من الشركة. */
  const openPage = (raw: string): boolean => {
    let url: URL
    try {
      url = new URL(raw)
    } catch {
      return false
    }
    if (url.protocol !== 'https:' || !LOGIN_HOST[p].test(url.hostname)) return false
    steps.url(url.href)
    if (testProgram(p) === undefined) void shell.openExternal(url.href).catch(() => undefined)
    return true
  }
  try {
    if (!hasProgram(p)) {
      if (!mayInstall) throw new UserError(`برنامج ${NAME[p].program} ما هو على جهازك.`)
      await install(p, steps.hint, (c) => (kill = () => killTree(c)))
      if (cancelled) throw stopped()
      steps.hint('')
    }
    // البرنامج الشغال ماسك الدخول القديم.
    await closeAcp(id)
    if (p === 'google') await googleLogin()
    else await museLogin()
    if (cancelled) throw stopped()
  } catch (e) {
    throw cancelled ? stopped() : e
  } finally {
    clearTimeout(timer)
    giveCode = null
    if (cancelLogin === cancel) cancelLogin = null
  }

  async function googleLogin(): Promise<void> {
    const child = await start(p, id, ['login', '--no-browser'])
    kill = () => void child.kill()
    if (cancelled) kill()
    let out = ''
    let opened = false
    let bad = false
    const read = (d: string): void => {
      out = (out + d).slice(-20_000)
      const url = opened ? null : /https:\/\/\S+(?=\s)/.exec(out)?.[0]
      if (!url) return
      opened = true
      if (openPage(url)) giveCode = (code) => void child.stdin.write(`${code}\n`)
      else {
        bad = true
        child.kill()
      }
    }
    child.stdout.setEncoding('utf8').on('data', read)
    child.stderr.setEncoding('utf8').on('data', read)
    const code = await new Promise<number | null>((resolve) => {
      child.on('close', resolve)
      child.on('error', () => resolve(null))
    })
    giveCode = null
    if (cancelled) throw stopped()
    if (bad) throw new UserError('رابط الدخول غير متوقع، فما فتحته.')
    if (code !== 0) {
      throw new UserError(/invalid_grant|token exchange/i.test(out) ? 'الرمز غلط أو انتهى وقته. ابدأ من جديد، والصق الرمز الجديد.' : 'ما اكتمل تسجيل الدخول. جرّب مرة ثانية.')
    }
  }

  async function museLogin(): Promise<void> {
    kill = () => void closeAcp(id)
    await use(p, id, argsFor(p, '', null), async (s) => {
      kill = s.stop
      if (cancelled) throw stopped()
      let bad = false
      s.onLink = (url, message) => {
        const ok = openPage(url)
        bad = !ok
        const code = /\b[A-Z0-9]{4}-[A-Z0-9]{4}\b/.exec(message)?.[0]
        if (ok && code) steps.code(code)
        return ok
      }
      try {
        await s.rpc('authenticate', { methodId: 'muse-login' }, 20 * MINUTE)
      } catch {
        if (cancelled) throw stopped()
        throw new UserError(bad ? 'رابط الدخول غير متوقع، فما فتحته.' : 'ما اكتمل تسجيل الدخول. جرّب مرة ثانية.')
      } finally {
        s.onLink = null
      }
    })
  }
}

/** البرنامجان ما يعطون الإيميل ولا نوع الاشتراك. */
export const acpAccount = async (p: AcpProvider, id: string): Promise<PlanAccount | null> => ((await signedIn(p, id)) ? { email: '', plan: '' } : null)

/** يسجّل الخروج ثم يحذف مجلد الحساب. entered: دخل فعلًا. بدونه ما نسجّل خروج: دخول Google واحد للجهاز كله، ويمكن تستخدمه أنت برا جسر. */
export async function forgetAcp(p: AcpProvider, id: string, entered = true): Promise<void> {
  await closeAcp(id)
  if (entered && existsSync(homeDir(id)) && hasProgram(p)) await short(p, id, ['logout']).catch(() => null)
  rmSync(homeDir(id), { recursive: true, force: true, maxRetries: 10, retryDelay: 200 })
}

/* ───────── النماذج ───────── */

const pretty = (id: string): string =>
  id
    .split('-')
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
    .join(' ')

const optionOf = (r: Json, id: string): { current: string; options: Json[] } => {
  const o = ((r['configOptions'] as Json[] | undefined) ?? []).map(obj).find((c) => c['id'] === id) ?? {}
  return { current: String(o['currentValue'] ?? ''), options: ((o['options'] as Json[] | undefined) ?? []).map(obj) }
}

/** النماذج كما يعرضها البرنامج لحسابك، والافتراضي منها. */
export function modelsOf(p: AcpProvider, session: Json): { models: ModelInfo[]; first: string } {
  const { current, options } = optionOf(session, 'model')
  const thought = optionOf(session, 'thought_level').current || null
  // Google يعرض كل نموذج مع كل جهد باسم: gemini-4-neon-high
  const all = ((obj(session['models'])['availableModels'] as Json[] | undefined) ?? []).map((m) => String(obj(m)['modelId'] ?? ''))
  const levels = (id: string): string[] =>
    p === 'meta' ? museEfforts(id) : ['low', 'medium', 'high', 'xhigh', 'max'].filter((e) => all.includes(`${id}-${e}`))
  const models = options
    .filter((o) => o['value'])
    .map((o) => {
      const id = String(o['value'])
      const name = String(o['name'] ?? id)
      return { id, label: name === id ? pretty(id) : name, maxOutput: null, maxInput: null, efforts: levels(id), defaultEffort: id === current ? thought : null }
    })
  if (models.length === 0) throw new UserError('ما لقيت نماذج متاحة لهذا الحساب.')
  return { models, first: models.find((m) => m.id === current)?.id ?? models[0].id }
}

export async function acpModels(p: AcpProvider, id: string): Promise<{ models: ModelInfo[]; first: string }> {
  return use(p, id, argsFor(p, '', null), async (s) => {
    const r = await newSession(p, id, s, {}).catch((e: Error) => {
      throw e instanceof UserError ? e : failure(p, e.message, '')
    })
    void s.rpc('session/close', { sessionId: r['sessionId'] }).catch(() => undefined)
    return modelsOf(p, r)
  })
}

/* ───────── الرد ───────── */

const noModel = (p: AcpProvider, model: string): UserError => new UserError(`النموذج «${model}» غير متاح لحسابك في ${NAME[p].ai}. اختر نموذجًا آخر من مربع الكتابة.`)

function failure(p: AcpProvider, text: string, model: string, code = 0): Error {
  const { ai } = NAME[p]
  if (code === -32000) return new SignedOut(SIGN_AGAIN)
  if (/\b401\b|unauthenticated|unauthorized|authentication required|not logged in|log in to muse|invalid credentials/i.test(text)) return new SignedOut(SIGN_AGAIN)
  if (/models?\b.{0,80}(not found|not available|unavailable|unsupported|not supported|does not exist)|\b404\b/i.test(text)) return noModel(p, model)
  if (/per.?(minute|second)/i.test(text)) return new ProviderStop('rate', 'طلبات كثيرة على هذا الحساب الآن.', MINUTE)
  if (/usage limit|allowance|\b402\b|credits?\b|quota will reset|(daily|weekly|monthly) /i.test(text)) return new ProviderStop('rate', `وصل هذا الحساب لحد الاستخدام في ${ai}.`, 30 * MINUTE)
  // Google يستخدم نفس الكلمة لحد الدقيقة وحد اليوم.
  if (/quota|resource_exhausted/i.test(text)) return new ProviderStop('rate', `وصل هذا الحساب لحد الاستخدام في ${ai} الآن.`, 5 * MINUTE)
  if (/\b429\b|rate.?limit/i.test(text)) return new ProviderStop('rate', 'طلبات كثيرة على هذا الحساب الآن.', MINUTE)
  if (/\b50[0-9]\b|unavailable|overloaded|timed? ?out|connection|network|dns/i.test(text)) return new ProviderStop('down', `${ai} لا يستجيب الآن، أو الإنترنت مقطوع.`, MINUTE)
  return new UserError(`رفض ${ai} الطلب: ${text.trim().slice(0, 300) || 'بدون سبب.'}`)
}

/** وكيل جسر ما يقدر يقرأ وصف الأدوات من ملفاتها، فنكتبه له. */
const describeTools = (o: PlanStreamOptions): string =>
  o.toolbox
    ? `\n\n# Tools\nCall these with call_mcp_tool, ServerName "jisr". They are the only tools you have. The user is asked for permission by the app itself, so call them directly.\n${o.toolbox.specs
        .map((t) => `\n## ${t.name}\n${t.description}\nArguments (JSON schema): ${JSON.stringify(t.schema)}`)
        .join('\n')}`
    : ''

/** ما عاد لها حاجة: خلص الفريق، أو انحذفت المحادثة. */
export async function endAcpSession(account: string, session: string): Promise<void> {
  for (const [key, opening] of [...servers]) {
    if (!key.startsWith(`${account}\n`)) continue
    const s = await opening
    const live = s.sessions.get(session)
    if (!live) continue
    s.sessions.delete(session)
    s.updates.delete(live.acp)
    live.gate?.close()
    await s.rpc('session/close', { sessionId: live.acp })
  }
}

/** نفس واجهة المزوّدين، لكن عبر البرنامج الرسمي ودخولك. apiKey هنا هو معرّف الحساب. */
export async function streamAcp(p: AcpProvider, o: PlanStreamOptions): Promise<StreamResult> {
  try {
    return await reply(p, o)
  } catch (e) {
    if (!(e instanceof ModelAtStart)) throw e
    fixedModel.add(o.apiKey)
    return reply(p, o)
  }
}

async function reply(p: AcpProvider, o: PlanStreamOptions): Promise<StreamResult> {
  if (o.signal.aborted) throw new AbortedError()
  // تشغيل Muse بطيء وجلساته بعده سريعة: برنامج واحد لكل النماذج.
  const args = argsFor(p, fixedModel.has(o.apiKey) ? o.model : '', o.effort ?? null)
  // الجلسة في ذاكرة البرنامج: إذا انقفل، نرسل المحادثة كاملة من نسخة جسر.
  if (o.session?.resume && !servers.has(serverKey(o.apiKey, args))) throw new SessionLost()
  return use(p, o.apiKey, args, async (s) => {
    // Muse بدون أدوات: برنامجه في هذا الوضع ما يوصّلها له.
    const toolbox = p === 'google' ? o.toolbox : undefined
    const key = JSON.stringify([o.model, o.effort ?? '', o.system ?? '', toolbox?.specs ?? []])
    const say = (t: string): void => {
      if (!t || o.signal.aborted) return
      full += t
      o.onToken(t)
    }
    let full = ''
    const run = { threadId: o.threadId ?? '', profileId: o.apiKey, toolbox, say: blockWriter(() => full, say) }
    const close = (l: Live): void => {
      if (o.session) s.sessions.delete(o.session.id)
      l.gate?.close()
      s.updates.delete(l.acp)
      void s.rpc('session/close', { sessionId: l.acp }).catch(() => undefined)
    }

    let live: Live
    if (o.session?.resume) {
      const old = s.sessions.get(o.session.id)
      if (!old) throw new SessionLost()
      // تغيّر النموذج أو التعليمات أو الأدوات: جلسة جديدة بها من البداية.
      if (old.key !== key) {
        close(old)
        throw new SessionLost()
      }
      live = old
      live.gate?.set(run)
    } else {
      const gate = toolbox ? await openGate(run) : null
      let opened = ''
      try {
        if (p === 'meta') o.onStatus?.('يجهّز Muse… أول رسالة في المحادثة تاخذ وقت')
        const r = await stoppable(
          newSession(p, o.apiKey, s, {
            mcpServers: gate ? [{ type: 'http', name: 'jisr', url: gate.url, headers: [] }] : [],
            ...(p === 'google' ? { _meta: { antigravity: { systemPrompt: { append: `${o.system || 'You are Gemini.'}${describeTools(o)}` } } } } : {})
          }),
          o.signal
        )
        opened = String(r['sessionId'])
        live = { acp: opened, key, gate }
        const set = (configId: string, value: string): Promise<Json> => s.rpc('session/set_config_option', { sessionId: live.acp, configId, value })
        let now = optionOf(r, 'model').current
        if (now !== o.model && !fixedModel.has(o.apiKey)) {
          const after = await set('model', o.model).catch((e) => {
            if (!(e instanceof RpcError)) throw e
            throw p === 'meta' && /no option/i.test(e.message) ? new ModelAtStart() : noModel(p, o.model)
          })
          now = optionOf(after, 'model').current || o.model
        }
        // ما نخلي نموذجًا ثانيًا يرد باسم اللي اخترته.
        if (now && now !== o.model) throw noModel(p, o.model)
        if (p === 'google' && o.effort) await set('thought_level', o.effort)
        o.onStatus?.('')
      } catch (e) {
        gate?.close()
        if (opened) void s.rpc('session/close', { sessionId: opened }).catch(() => undefined)
        throw e instanceof RpcError ? failure(p, e.message, o.model, e.code) : e
      }
    }

    try {
      const system = p === 'meta' && !o.session?.resume && o.system ? `<instructions>\n${o.system}\n</instructions>\n\n` : ''
      const text = system + promptFrom(o.messages, NAME[p].ai)
      const prompt = pieces([{ role: 'user', content: text }])[0]?.map((x) => ('text' in x ? { type: 'text', text: x.text } : { type: 'image', mimeType: x.image.type, data: x.image.data })) ?? [{ type: 'text', text }]
      const usage = await turn(p, s, live.acp, prompt, o, () => full, say)
      if (o.session) s.sessions.set(o.session.id, live)
      else close(live)
      return { text: full.trim(), tokensIn: usage.in, tokensOut: usage.out, refused: usage.refused }
    } catch (e) {
      close(live)
      throw e
    } finally {
      live.gate?.rest()
    }
  }, o.signal)
}

/** تضغط إيقاف وهو يجهّز: ما ننتظره. */
function stoppable<T>(work: Promise<T>, signal: AbortSignal): Promise<T> {
  return new Promise((resolve, reject) => {
    const stop = (): void => reject(new AbortedError())
    if (signal.aborted) {
      work.catch(() => undefined)
      return stop()
    }
    signal.addEventListener('abort', stop, { once: true })
    work.then(resolve, reject).finally(() => signal.removeEventListener('abort', stop))
  })
}

async function turn(
  p: AcpProvider,
  s: Server,
  session: string,
  prompt: Json[],
  o: PlanStreamOptions,
  so: () => string,
  say: (t: string) => void
): Promise<{ in: number; out: number; refused: boolean }> {
  if (o.signal.aborted) throw new AbortedError()
  let message = ''
  let used = 0
  // برنامج Google يكتب الخطأ كأنه رد: «⚠ agent executor error: …»
  let trouble = ''
  s.updates.set(session, (u) => {
    if (u['sessionUpdate'] === 'usage_update') used = count(u['used'])
    if (u['sessionUpdate'] !== 'agent_message_chunk') return
    const text = String(obj(u['content'])['text'] ?? '')
    if (p === 'google' && /^\s*⚠ agent executor error:/i.test(text)) return void (trouble = text)
    const id = String(u['messageId'] ?? '')
    if (id !== message && so() && !so().endsWith('\n\n')) say('\n\n')
    message = id
    say(text)
  })
  const abort = (): void => s.notify('session/cancel', { sessionId: session })
  o.signal.addEventListener('abort', abort, { once: true })
  try {
    const r = await stoppable(s.rpc('session/prompt', { sessionId: session, prompt }, 0), o.signal)
    if (r['stopReason'] === 'cancelled') throw new AbortedError()
    if (trouble) throw failure(p, trouble.replace(/^\s*⚠ agent executor error:\s*/i, ''), o.model)
    const usage = obj(r['usage'])
    const out = count(usage['outputTokens'])
    return { in: count(usage['inputTokens']) || Math.max(0, used - out), out, refused: r['stopReason'] === 'refusal' }
  } catch (e) {
    throw e instanceof RpcError ? failure(p, e.message, o.model, e.code) : e
  } finally {
    o.signal.removeEventListener('abort', abort)
    s.updates.delete(session)
  }
}
