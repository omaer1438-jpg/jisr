import { app } from 'electron'
import { spawn, spawnSync, type ChildProcessWithoutNullStreams } from 'node:child_process'
import { existsSync, mkdirSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { delimiter, join } from 'node:path'
import { createInterface } from 'node:readline'
import { toolLabel } from '../shared/rules'
import type { ModelInfo, PlanLimit, PlanUsage } from '../shared/types'
import { openApprovals } from './approvals'
import { blockWriter } from './tools'
import { claudeBlocks, pieces } from './vision'
import { uuid } from './db'
import { ProviderStop, UserError } from './errors'
import { getMeta, setMeta } from './repo'
import { AbortedError } from './providers/errors'
import type { StreamOptions, StreamResult } from './providers/types'

// حسابات الاشتراك (Pro و Max): جسر يشغّل برنامج Claude Code الأصلي كما نشرته Anthropic بدون تعديل،
// وهو الذي يسجّل الدخول ويتصل ويحسب الاستخدام من اشتراكك. لكل حساب مجلد إعدادات مستقل (CLAUDE_CONFIG_DIR).
// جسر لا يقرأ بيانات الدخول ولا ينسخها ولا يرسلها لأي مكان.

const ID = /^[0-9a-f-]{36}$/
const MINUTE = 60_000

const EFFORTS = ['low', 'medium', 'high', 'xhigh', 'max']
const LIMITS = { maxOutput: null, maxInput: 200_000, efforts: EFFORTS }

/** ‎claude-opus-5-6 ← «Opus 5.6» */
function modelName(id: string): string {
  const m = /^claude-([a-z]+)-(\d+)(?:-(\d{1,2}))?(?:-\d{8})?(\[1m\])?$/.exec(id)
  return m ? `${m[1][0].toUpperCase()}${m[1].slice(1)} ${m[2]}${m[3] ? `.${m[3]}` : ''}${m[4] ? ' (1M)' : ''}` : id
}

const named = (id: string, more: Partial<ModelInfo> = {}): ModelInfo => ({ id, label: modelName(id), ...LIMITS, ...more })

/** إصدارات أقدم يقبلها Claude Code بمعرّفها الكامل، وما يعرضها في قائمته. */
const OLDER = ['claude-opus-5-5', 'claude-opus-5', 'claude-opus-4-8', 'claude-opus-4-7', 'claude-opus-4-6', 'claude-sonnet-5-5', 'claude-sonnet-5', 'claude-haiku-4-5', 'claude-fable-5-1', 'claude-fable-5']
const older = (have: ModelInfo[]): ModelInfo[] =>
  OLDER.filter((id) => !have.some((m) => m.label === modelName(id))).map((id) =>
    named(id, { older: true, efforts: id === 'claude-haiku-4-5' ? [] : id === 'claude-opus-4-6' ? EFFORTS.filter((e) => e !== 'xhigh') : EFFORTS })
  )

const CURRENT = ['claude-opus-5-6', 'claude-sonnet-5-6', 'claude-haiku-5-5', 'claude-fable-5-2'].map((id) => named(id))
/** إذا ما قدرنا نسأل البرنامج. */
export const PLAN_MODELS: ModelInfo[] = [...CURRENT, ...older(CURRENT)]

/** أسماء بدون رقم، من نسخ جسر الأولى. */
export const PLAN_ALIAS: Record<string, string> = { opus: 'claude-opus-5-6', sonnet: 'claude-sonnet-5-6', haiku: 'claude-haiku-5-5', fable: 'claude-fable-5-2' }

/** «opus 5.5» أو «Opus5.5» أو المعرّف الكامل. family: إذا كتبت الرقم بس. null: ما ينفهم. */
export function claudeVersion(raw: string, family: string): ModelInfo | null {
  const t = raw.trim().toLowerCase().replace(/[٠-٩]/g, (d) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d))).replace(/٫/g, '.')
  const full = /^claude-[a-z]+-\d+(-\d{1,2})?(-\d{8})?(\[1m\])?$/.exec(t)
  if (full) return named(t, { custom: true })
  const m = /^(?:claude[\s-]*)?(opus|sonnet|haiku|fable)?[\s-]*(\d{1,2})(?:[.\s-](\d{1,2}))?$/.exec(t)
  return m ? named(`claude-${m[1] ?? family}-${m[2]}${m[3] && m[3] !== '0' ? `-${m[3]}` : ''}`, { custom: true }) : null
}

/** انتهى تسجيل دخول الحساب. */
export class SignedOut extends UserError {}

/** جلسة Claude Code المحفوظة اختفت (ينظفها البرنامج بعد ٣٠ يومًا). نبدأ جلسة جديدة بالمحادثة كاملة. */
export class SessionLost extends Error {}

/* ───────── البرنامج والمجلدات ───────── */

type Version = [number, number, number]

function versionOf(text: string): Version {
  const m = /(\d+)\.(\d+)\.(\d+)/.exec(text)
  return m ? [Number(m[1]), Number(m[2]), Number(m[3])] : [0, 0, 0]
}

const newerFirst = (a: Version, b: Version): number => b[0] - a[0] || b[1] - a[1] || b[2] - a[2]

/** نسخة برنامج مثبّت لحاله: نسأله مرة واحدة ونحفظ جوابه (السؤال يوقف الواجهة)، ونعيده إذا تحدّث الملف. */
function askVersion(file: string): Version {
  const key = `claudeVersion:${file}`
  const at = String(statSync(file).mtimeMs)
  const [savedAt, saved] = (getMeta(key) ?? '').split('|')
  if (savedAt === at && saved) return versionOf(saved)
  const v = versionOf(spawnSync(file, ['--version'], { encoding: 'utf8', timeout: 10_000, windowsHide: true }).stdout ?? '')
  // ما رد: نسأله المرة الجاية.
  if (v.some((n) => n > 0)) setMeta(key, `${at}|${v.join('.')}`)
  return v
}

/**
 * أحدث نسخة من Claude Code على الجهاز: مع إضافة VS Code، أو مثبّتة لحالها (قد تكون قديمة ومنسية).
 * يبحث كل مرة: الإضافة تتحدث وتغيّر مجلدها.
 */
function findProgram(): { file: string; lead: string[]; node: boolean } | null {
  const test = app.isPackaged ? undefined : process.env['JISR_TEST_CLAUDE']
  if (test !== undefined) return existsSync(test) ? { file: process.execPath, lead: [test], node: true } : null

  const exe = process.platform === 'win32' ? 'claude.exe' : 'claude'
  const found: { file: string; version: Version }[] = []
  const extensions = join(homedir(), '.vscode', 'extensions')
  if (existsSync(extensions)) {
    for (const d of readdirSync(extensions)) {
      const file = join(extensions, d, 'resources', 'native-binary', exe)
      if (d.startsWith('anthropic.claude-code-') && existsSync(file)) found.push({ file, version: versionOf(d) })
    }
  }
  const path = (process.env['PATH'] ?? '').split(delimiter).filter(Boolean)
  for (const file of new Set([join(homedir(), '.local', 'bin', exe), ...path.map((d) => join(d, exe))])) {
    if (existsSync(file)) found.push({ file, version: askVersion(file) })
  }
  found.sort((a, b) => newerFirst(a.version, b.version))
  return found[0] ? { file: found[0].file, lead: [], node: false } : null
}

const baseDir = (): string => join(app.getPath('userData'), 'claude-accounts')

function configDir(id: string): string {
  if (!ID.test(id)) throw new Error('bad profile id')
  return join(baseDir(), id)
}

const children = new Set<ChildProcessWithoutNullStreams>()

function start(id: string, args: string[]): ChildProcessWithoutNullStreams {
  const program = findProgram()
  if (!program) {
    throw new UserError('ما لقيت Claude Code على جهازك. ثبّت إضافة Claude Code في VS Code، ثم جرّب مرة ثانية.')
  }
  // مجلد عمل فاضي: الحساب يرد على المحادثة فقط، وما يشوف ملفاتك.
  const cwd = join(baseDir(), 'empty')
  mkdirSync(cwd, { recursive: true })
  mkdirSync(configDir(id), { recursive: true })

  const env: NodeJS.ProcessEnv = {}
  for (const [k, v] of Object.entries(process.env)) {
    // أي مفتاح أو إعداد آخر في البيئة قد يحوّل الحساب عن اشتراكه.
    if (!/^(claude|anthropic|electron_)/i.test(k) && !/(_KEY|APIKEY|TOKEN|SECRET|PASSWORD|PASSWD|CREDENTIAL)/i.test(k)) env[k] = v
  }
  env['CLAUDE_CONFIG_DIR'] = configDir(id)
  env['DISABLE_AUTOUPDATER'] = '1'
  // اخترت إصدارًا بعينه: إذا مو متاح لك يقول، وما يبدّله بغيره من وراك.
  env['CLAUDE_CODE_DISABLE_MODEL_ACCESS_FALLBACK'] = '1'
  // صفحة عربية كاملة من ملف تعدي الحد التلقائي لنتيجة الأداة، فتنقص عليه.
  env['MAX_MCP_OUTPUT_TOKENS'] = '80000'
  if (program.node) env['ELECTRON_RUN_AS_NODE'] = '1'

  const child = spawn(program.file, [...program.lead, ...args], { cwd, env, windowsHide: true, stdio: 'pipe' })
  children.add(child)
  child.on('close', () => children.delete(child))
  child.on('error', () => children.delete(child))
  // البرنامج قد ينتهي قبل أن يقرأ كل المدخلات.
  child.stdin.on('error', () => undefined)
  return child
}

/** ملف إعداداتك أنت في Claude Code (مو حسابات جسر). */
export const ownClaudeConfig = (): string => join(process.env['CLAUDE_CONFIG_DIR'] || homedir(), '.claude.json')

/** يشغّل Claude Code بإعداداتك أنت، لأمر قصير مثل «mcp add». بضغطة زر منك بس. */
export async function runOwnClaude(args: string[], timeout = 30_000): Promise<{ code: number | null; out: string }> {
  const program = findProgram()
  if (!program) throw new UserError('ما لقيت Claude Code على جهازك. ثبّت إضافة Claude Code في VS Code، أو انسخ الأمر والصقه بنفسك.')
  const env: NodeJS.ProcessEnv = {}
  for (const [k, v] of Object.entries(process.env)) if (!/^electron_/i.test(k)) env[k] = v
  env['DISABLE_AUTOUPDATER'] = '1'
  if (program.node) env['ELECTRON_RUN_AS_NODE'] = '1'
  const child = spawn(program.file, [...program.lead, ...args], { cwd: homedir(), env, windowsHide: true, stdio: 'pipe' })
  children.add(child)
  return new Promise((resolve, reject) => {
    let out = ''
    const timer = setTimeout(() => child.kill(), timeout)
    child.stdout.setEncoding('utf8').on('data', (d: string) => (out += d))
    child.stderr.setEncoding('utf8').on('data', (d: string) => (out += d))
    child.stdin.end()
    child.on('error', (e) => {
      clearTimeout(timer)
      children.delete(child)
      // خطأ التشغيل فيه الأوامر كاملة (ومعها الرمز السري): نرجع رمز الخطأ بس.
      reject(new UserError(`ما اشتغل Claude Code (${(e as NodeJS.ErrnoException).code ?? 'error'}). انسخ الأمر والصقه بنفسك.`))
    })
    child.on('close', (code) => {
      clearTimeout(timer)
      children.delete(child)
      resolve({ code, out: out.replace(/Bearer \S+/g, 'Bearer ***') })
    })
  })
}

export function stopClaudeCode(): void {
  for (const c of children) c.kill()
}

/** تشغيل قصير يرجع كل المخرجات. */
export async function runClaude(id: string, args: string[], input = '', timeout = MINUTE): Promise<string> {
  const child = start(id, args)
  return new Promise((resolve, reject) => {
    let out = ''
    const timer = setTimeout(() => child.kill(), timeout)
    child.stdout.setEncoding('utf8').on('data', (d: string) => (out += d))
    child.stderr.resume()
    child.on('error', (e) => {
      clearTimeout(timer)
      reject(e)
    })
    child.on('close', () => {
      clearTimeout(timer)
      resolve(out)
    })
    child.stdin.end(input)
  })
}

/**
 * النماذج المتاحة لهذا الحساب بأرقامها، من البرنامج نفسه: سؤال تهيئة بس، بدون أي رسالة تنحسب.
 * usual: نموذج الحساب التلقائي. aliases: الاسم بدون رقم ← رقمه الحالي.
 */
export async function claudeModels(id: string): Promise<{ models: ModelInfo[]; usual: string; aliases: Record<string, string> }> {
  const ask = `${JSON.stringify({ type: 'control_request', request_id: 'models', request: { subtype: 'initialize' } })}\n`
  const out = await runClaude(id, ['-p', '--input-format', 'stream-json', '--output-format', 'stream-json', '--verbose', '--tools', '', '--strict-mcp-config', '--disable-slash-commands', '--no-session-persistence'], ask, 25_000)
  let list: Line[] = []
  for (const raw of out.split('\n')) {
    try {
      const m = obj(JSON.parse(raw))
      if (m['type'] === 'control_response') list = (obj(obj(m['response'])['response'])['models'] ?? []) as Line[]
    } catch {
      // سطر مو JSON.
    }
  }
  const models: ModelInfo[] = []
  const aliases: Record<string, string> = {}
  let usual = ''
  for (const m of Array.isArray(list) ? list.map(obj) : []) {
    const value = String(m['value'] ?? '')
    const model = String(m['resolvedModel'] ?? value)
    if (!/^claude-/.test(model)) continue
    if (value === 'default') usual = model
    else aliases[value] = model
    if (models.some((x) => x.id === model)) continue
    const efforts = Array.isArray(m['supportedEffortLevels']) ? m['supportedEffortLevels'].map(String) : m['supportsEffort'] === false ? [] : EFFORTS
    models.push(named(model, { efforts, ...(/usage credits/i.test(String(m['description'])) ? { note: 'يحتاج رصيد استخدام' } : {}) }))
  }
  if (models.length === 0) throw new UserError('ما قدرت أجيب قائمة النماذج من Claude Code.')
  // الأحدث من كل عائلة فوق، وما قبله تحت «إصدارات أقدم».
  const version = (m: ModelInfo): number => {
    const v = /-(\d+)(?:-(\d{1,2}))?(?:-\d{8})?(?:\[1m\])?$/.exec(m.id)
    return v ? Number(v[1]) * 100 + Number(v[2] ?? 0) : 0
  }
  const family = (m: ModelInfo): string => m.id.split('-')[1]
  for (const m of models) if (models.some((x) => family(x) === family(m) && version(x) > version(m))) m.older = true
  return { models: [...models, ...older(models)], usual: usual || models[0].id, aliases }
}

/* ───────── تسجيل الدخول ───────── */

export interface PlanAccount {
  email: string
  plan: string
}

/** الحساب المسجّل في هذا المجلد، أو null. */
export async function planAccount(id: string): Promise<PlanAccount | null> {
  let s: Record<string, unknown>
  try {
    s = JSON.parse(await runClaude(id, ['auth', 'status'])) as Record<string, unknown>
  } catch {
    return null
  }
  if (s['loggedIn'] !== true || s['authMethod'] !== 'claude.ai') return null
  return { email: String(s['email'] ?? ''), plan: String(s['subscriptionType'] ?? '') }
}

let login: ChildProcessWithoutNullStreams | null = null
const cancelled = new WeakSet<object>()

/** يفتح صفحة الدخول الرسمية في المتصفح وينتظر حتى تنتهي. */
export async function signIn(id: string, onUrl: (url: string) => void, onHint: (text: string) => void): Promise<void> {
  // تسجيل دخول سابق تُرك مفتوحًا: يُلغى ويبدأ الجديد.
  cancelSignIn()
  const child = start(id, ['auth', 'login', '--claudeai'])
  login = child
  let out = ''
  let told = false
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => child.kill(), 10 * MINUTE)
    const finish = (error: UserError | null): void => {
      clearTimeout(timer)
      if (login === child) login = null
      if (error) reject(error)
      else resolve()
    }
    child.stdout.setEncoding('utf8').on('data', (d: string) => {
      out += d
      const url = /https:\/\/\S+(?=\s)/.exec(out)?.[0]
      if (url && !told) {
        told = true
        onUrl(url)
      }
    })
    child.stderr.setEncoding('utf8').on('data', (d: string) => {
      if (/full code|invalid code/i.test(d)) onHint('الرمز ناقص. انسخه كاملًا، ومعه علامة # في وسطه.')
    })
    child.on('error', () => finish(new UserError('تعذّر تشغيل Claude Code.')))
    child.on('close', (code) => {
      if (code === 0) finish(null)
      else finish(new UserError(cancelled.has(child) ? 'ألغيت تسجيل الدخول.' : 'ما اكتمل تسجيل الدخول. جرّب مرة ثانية.'))
    })
  })
}

export function submitLoginCode(code: string): void {
  if (!login) throw new UserError('ما فيه تسجيل دخول مفتوح.')
  login.stdin.write(`${code}\n`)
}

export function cancelSignIn(): void {
  if (!login) return
  cancelled.add(login)
  login.kill()
  login = null
}

/** يسجّل الخروج عند Anthropic ثم يحذف مجلد الحساب. */
export async function forgetAccount(id: string): Promise<void> {
  if (existsSync(configDir(id))) await runClaude(id, ['auth', 'logout'], '', 20_000).catch(() => undefined)
  rmSync(configDir(id), { recursive: true, force: true, maxRetries: 5, retryDelay: 200 })
}

/* ───────── الرد ───────── */

type Line = Record<string, unknown>
const obj = (v: unknown): Line => (v && typeof v === 'object' ? (v as Line) : {})
const count = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) ? v : 0)

function failure(result: Line, category: string, resetsAt: number, model: string): Error {
  const status = count(result['api_error_status'])
  const text = String(result['result'] ?? (Array.isArray(result['errors']) ? result['errors'].join(' ') : ''))
  if (category === 'authentication_failed' || category === 'oauth_org_not_allowed' || status === 401) {
    return new SignedOut('انتهى تسجيل دخول هذا الحساب. سجّل دخوله من الإعدادات.')
  }
  if (category === 'rate_limit' || category === 'billing_error' || status === 429 || status === 402) {
    const wait = resetsAt ? Math.max(MINUTE, resetsAt * 1000 - Date.now()) : 30 * MINUTE
    return new ProviderStop('rate', 'وصل هذا الاشتراك لحد الاستخدام.', wait)
  }
  if (category === 'model_not_found' || status === 404) {
    return new UserError(`النموذج «${model}» غير متاح لهذا الاشتراك. اختر نموذجًا آخر من مربع الكتابة.`)
  }
  if (category === 'overloaded' || category === 'server_error' || status >= 500 || /connection|network|ENOTFOUND|ECONN/i.test(text)) {
    return new ProviderStop('down', 'Claude لا يستجيب الآن، أو الإنترنت مقطوع.', MINUTE)
  }
  return new UserError(`رفض Claude الطلب: ${text.slice(0, 300) || 'بدون سبب.'}`)
}

/** الرسائل كنص واحد: ما سبق، ثم الرسالة التي عليها الرد. */
export function promptFrom(messages: StreamOptions['messages'], self = 'Claude'): string {
  const last = messages[messages.length - 1]?.content ?? ''
  const before = messages.slice(0, -1).filter((m) => m.content !== '[بداية المحادثة]')
  if (before.length === 0) return last
  const past = before
    .map((m) => {
      if (m.role === 'user') return `[المستخدم]\n${m.content}`
      return /^\[(Claude|ChatGPT|Gemini|Muse)\]\n/.test(m.content) ? m.content : `[${self}]\n${m.content}`
    })
    .join('\n\n')
  return `<conversation>\n${past}\n</conversation>\n\nهذه المحادثة حتى الآن. كمّلها بالرد على آخر رسالة من المستخدم:\n\n${last}`
}

export interface PlanStreamOptions extends StreamOptions {
  /** جلسة محفوظة: جديدة بهذا المعرّف، أو إكمال لها. بدونها الطلب مستقل ولا يُحفظ عند Claude Code. */
  session?: { id: string; resume: boolean }
  threadId?: string
  /** الإضافات والموصلات مسموحة، وكل أداة تمر على موافقتك في هذه المحادثة. */
  tools?: boolean
  /** الرسالة تبدأ بأمر جسر سريع، وليست أمرًا من إضافة. */
  literal?: boolean
  /** يقول لك وش يسوي قبل ما يبدأ يكتب. فاضي: خلص. */
  onStatus?: (text: string) => void
}

/** نفس واجهة المزوّدين، لكن عبر Claude Code والاشتراك. apiKey هنا هو معرّف الحساب. */
export async function streamPlan(o: PlanStreamOptions): Promise<StreamResult> {
  if (o.signal.aborted) throw new AbortedError()
  mkdirSync(baseDir(), { recursive: true })
  const systemFile = join(baseDir(), `system-${uuid()}.txt`)
  writeFileSync(systemFile, o.system || 'You are Claude.', 'utf8')
  const session = o.session ? [o.session.resume ? '--resume' : '--session-id', o.session.id] : ['--no-session-persistence']
  const gateFile = join(baseDir(), `gate-${uuid()}.json`)
  const reply = { say: (_: string): void => undefined }
  const gate =
    o.tools || o.toolbox
      ? await openApprovals({ threadId: o.threadId ?? '', profileId: o.apiKey, approve: !!o.tools, toolbox: o.toolbox, say: (b) => reply.say(b) }, gateFile)
      : null
  // أدوات جسر مسموحة هنا، لأن جسر نفسه يسألك قبل ما ينفذها.
  const own = o.toolbox?.specs.map((t) => `mcp__jisr__${t.name}`) ?? []
  // بدون إضافات: محادثة (وأدوات جسر إن وُجدت). ومعها: البحث في الويب والإضافات والموصلات. أدوات الملفات والطرفية حقت Claude Code نفسه مقفولة دائمًا.
  const abilities = [
    ...(o.tools && gate
      ? ['--tools', 'WebSearch,WebFetch,Skill,ToolSearch', '--allowedTools', ['WebSearch', ...own].join(','), '--permission-prompt-tool', gate.tool]
      : ['--tools', '', '--strict-mcp-config', '--disable-slash-commands', '--permission-prompts', 'none', ...(own.length ? ['--allowedTools', own.join(',')] : [])]),
    ...(gate ? ['--mcp-config', gateFile] : [])
  ]
  let prompt = promptFrom(o.messages)
  // «/أمر» من أوامر جسر: علامة اتجاه غير مرئية تمنع Claude Code من تفسيره كأمر إضافة.
  if (o.literal && prompt.startsWith('/')) prompt = `\u200F${prompt}`
  // فيه صور: الرسالة تروح بصيغة JSON عشان تشيل الصور معها. بدونها نص عادي مثل أول.
  const seen = pieces([{ role: 'user', content: prompt }])[0]
  if (seen) prompt = `${JSON.stringify({ type: 'user', message: { role: 'user', content: claudeBlocks(seen) }, parent_tool_use_id: null })}\n`
  try {
    const child = start(o.apiKey, [
      '-p',
      ...(seen ? ['--input-format', 'stream-json'] : []),
      ...['--output-format', 'stream-json', '--verbose', '--include-partial-messages'],
      ...['--model', o.model],
      ...(o.effort ? ['--effort', o.effort] : []),
      ...['--system-prompt-file', systemFile, '--system-prompt-snapshot', 'off'],
      ...abilities,
      ...session
    ])
    return await read(child, o, reply, prompt)
  } finally {
    gate?.close()
    rmSync(systemFile, { force: true })
  }
}

function read(child: ChildProcessWithoutNullStreams, o: PlanStreamOptions, reply: { say: (block: string) => void }, prompt: string): Promise<StreamResult> {
  return new Promise((resolve, reject) => {
    const stop = (): void => void child.kill()
    o.signal.addEventListener('abort', stop, { once: true })

    let result: Line | null = null
    let category = ''
    let resetsAt = 0
    let errors = ''
    // مع الأدوات يأتي الرد على دفعات بينها استخدام أدوات، و result فيه آخر دفعة فقط.
    let full = ''
    const say = (t: string): void => {
      full += t
      o.onToken(t)
    }
    reply.say = blockWriter(() => full, say)
    child.stderr.setEncoding('utf8').on('data', (d: string) => (errors = (errors + d).slice(-2_000)))

    const lines = createInterface({ input: child.stdout.setEncoding('utf8'), crlfDelay: Infinity })
    lines.on('line', (raw) => {
      let e: Line
      try {
        e = obj(JSON.parse(raw))
      } catch {
        return
      }
      if (e['type'] === 'stream_event' && !e['parent_tool_use_id']) {
        if (o.signal.aborted) return
        const event = obj(e['event'])
        const delta = obj(event['delta'])
        const block = event['type'] === 'content_block_start' ? obj(event['content_block']) : {}
        if (delta['type'] === 'text_delta') say(String(delta['text'] ?? ''))
        else if (block['type'] === 'text' && full && !full.endsWith('\n\n')) say('\n\n')
        else if (String(block['type']).endsWith('tool_use') && block['name'] !== 'ToolSearch' && !String(block['name']).startsWith('mcp__jisr__')) {
          say(`${full ? '\n\n' : ''}*استخدم ${toolLabel(String(block['name']))}*\n\n`)
        }
      } else if (e['type'] === 'assistant' && e['error']) {
        category = String(e['error'])
      } else if (e['type'] === 'rate_limit_event') {
        const info = obj(e['rate_limit_info'])
        if (info['status'] === 'rejected') resetsAt = count(info['resetsAt'])
      } else if (e['type'] === 'result') {
        result = e
      }
    })

    child.on('error', () => reject(new UserError('تعذّر تشغيل Claude Code.')))
    const exited = new Promise<void>((r) => child.on('close', () => r()))
    const drained = new Promise<void>((r) => lines.on('close', () => r()))
    void Promise.all([exited, drained]).then(() => {
      o.signal.removeEventListener('abort', stop)
      if (o.signal.aborted) return reject(new AbortedError())
      if (/unknown option/i.test(errors)) {
        return reject(new UserError('نسخة Claude Code على جهازك قديمة. حدّث إضافة Claude Code في VS Code، ثم جرّب مرة ثانية.'))
      }
      if (!result) return reject(new UserError(`توقف Claude Code بدون رد. ${errors.trim().slice(0, 200)}`.trim()))
      if (result['startup_failure_reason'] === 'resume_target_not_found') return reject(new SessionLost())
      if (result['is_error'] === true || result['subtype'] !== 'success') {
        return reject(failure(result, category, resetsAt, o.model))
      }
      const u = obj(result['usage'])
      resolve({
        text: (o.tools || o.toolbox) && full.trim() ? full.trim() : String(result['result'] ?? ''),
        tokensIn: count(u['input_tokens']) + count(u['cache_creation_input_tokens']) + count(u['cache_read_input_tokens']),
        tokensOut: count(u['output_tokens']),
        refused: result['stop_reason'] === 'refusal'
      })
    })
    child.stdin.end(prompt)
  })
}

/* ───────── الاستخدام ───────── */

function limitOf(row: Line | undefined): PlanLimit | null {
  if (!row) return null
  const at = Date.parse(String(row['resets_at'] ?? ''))
  return { percent: Math.min(100, Math.max(0, count(row['percent']))), resetsAt: Number.isNaN(at) ? null : at }
}

/** تقرير ‎/usage الرسمي: نسبة نافذة الخمس ساعات والأسبوع. أمر محلي لا يرسل رسالة لـ Claude. */
export async function planUsage(id: string): Promise<PlanUsage | null> {
  const out = await runClaude(
    id,
    ['-p', '--output-format', 'stream-json', '--verbose', '--tools', '', '--strict-mcp-config', '--no-session-persistence'],
    '/usage'
  )
  for (const raw of out.split('\n')) {
    let e: Line
    try {
      e = obj(JSON.parse(raw))
    } catch {
      continue
    }
    const limits = obj(obj(e['usage_report'])['rate_limits'])['limits']
    if (!Array.isArray(limits)) continue
    const rows = limits.map(obj)
    return {
      session: limitOf(rows.find((r) => r['kind'] === 'session')),
      week: limitOf(rows.find((r) => r['kind'] === 'weekly_all')),
      at: Date.now()
    }
  }
  return null
}
