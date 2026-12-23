import { app, BrowserWindow, clipboard } from 'electron'
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto'
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { existsSync, readFileSync, statSync } from 'node:fs'
import type { Profile, ThreadSummary } from '../shared/types'
import { INBOX } from '../shared/types'
import { askApproval, forgetAllowed } from './approvals'
import { begin, end, generate, setTitleIfNew, validText } from './chat'
import { providerName } from './context'
import { all } from './db'
import { UserError } from './errors'
import { emit } from './events'
import { features } from './features'
import { createThread, renameThread, search } from './library'
import { ownClaudeConfig, runOwnClaude } from './claudeCode'
import { serveMcp, type McpTool } from './mcp'
import { getThread, insertMessage, listGroups, listMessages, listProfiles, touchThread } from './repo'
import { problem, text, visible, type Input } from './tools/types'
import { hasKey, readKey, saveKey } from './vault'

// الربط مع Claude Code في VS Code: خادم MCP على جهازك فقط، برمز سري. Claude Code يقرأ محادثات جسر،
// ويسأل حساباتك الثانية، ويحفظ نتيجته هنا. الكتابة والسؤال بموافقتك أول مرة.

const TOKEN = '00000000-0000-4000-a000-000000627267'
/** اسم «الحساب» في الموافقات. */
export const BRIDGE = 'bridge'
const PORT = !app.isPackaged && process.env['JISR_TEST_BRIDGE_PORT'] !== undefined ? Number(process.env['JISR_TEST_BRIDGE_PORT']) : 7777

let server: Server | null = null
let error: string | null = null
let secret = ''

export const bridgeState = (): { port: number; error: string | null } => ({ port: server ? ((server.address() as AddressInfo | null)?.port ?? PORT) : PORT, error })

export type LinkState = 'linked' | 'old' | 'none'
/** unknown: الملف ما انقرأ الحين (Claude Code يكتبه). نعامله كأنه مربوط عشان ما نفقد الربط. */
type Seen = LinkState | 'unknown'

async function token(fresh = false): Promise<string> {
  const old = fresh ? null : await readKey(TOKEN)
  if (old) return old
  const made = randomBytes(32).toString('hex')
  await saveKey(TOKEN, made)
  return made
}

const digest = (s: string): Buffer => createHash('sha256').update(s).digest()

/**
 * من يقدر يسأل: برنامج على نفس الجهاز ومعه الرمز. صفحات المتصفح مرفوضة: أي طلب فيه Origin،
 * أو جاي باسم موقع (Host غير عنوان الجهاز).
 */
function allowed(headers: Record<string, string | string[] | undefined>): boolean {
  const { port } = bridgeState()
  if (headers['origin'] || !['127.0.0.1', 'localhost'].some((h) => headers['host'] === `${h}:${port}`)) return false
  return secret !== '' && timingSafeEqual(digest(String(headers['authorization'] ?? '')), digest(`Bearer ${secret}`))
}

/** ما ينفتح أي منفذ قبل ما تنسخ أمر الربط أول مرة (first). */
export async function startBridge(first = false): Promise<void> {
  if (server || !features().bridge || (!first && !hasKey(TOKEN))) return
  const mine = createServer((req, res) => {
    if (req.url !== '/mcp') return void res.writeHead(404).end()
    if (!allowed(req.headers)) return void res.writeHead(401).end()
    const gone = new AbortController()
    res.on('close', () => gone.abort())
    serveMcp(req, res, tools, (name, args) => call(name, args, gone.signal))
  })
  server = mine
  error = null
  try {
    secret = await token()
    await new Promise<void>((resolve, reject) => {
      mine.once('error', reject)
      mine.listen(PORT, '127.0.0.1', () => resolve())
    })
  } catch (e) {
    if (server === mine) server = null
    mine.close()
    error = (e as NodeJS.ErrnoException).code === 'EADDRINUSE' ? `المنفذ ${PORT} يستخدمه برنامج ثانٍ.` : 'ما اشتغل الربط على هذا الجهاز.'
  }
}

export function stopBridge(): void {
  server?.closeAllConnections()
  server?.close()
  server = null
  error = null
}

/** أمر الربط ينتسخ من هنا: الرمز ما يمر على الواجهة. */
const bridgeUrl = (): string => `http://127.0.0.1:${bridgeState().port}/mcp`

let seen: { key: string; state: LinkState } | null = null
/** هل Claude Code عندك فيه ربط جسر، وبالرمز الحالي؟ يقرأ اسم «jisr» بس من إعداداتك. */
function readLink(): Seen {
  const file = ownClaudeConfig()
  if (!existsSync(file)) return 'none'
  for (let i = 0; i < 2; i++) {
    try {
      const key = `${file}|${statSync(file).mtimeMs}|${secret}|${bridgeState().port}`
      if (seen?.key === key) return seen.state
      const s = (JSON.parse(readFileSync(file, 'utf8')) as { mcpServers?: Record<string, { url?: string; headers?: Record<string, string> }> }).mcpServers?.['jisr']
      const state: LinkState = !s ? 'none' : secret && s.url === bridgeUrl() && s.headers?.['Authorization'] === `Bearer ${secret}` ? 'linked' : 'old'
      seen = { key, state }
      return state
    } catch {
      /* ينكتب الحين: نحاول مرة ثانية */
    }
  }
  return 'unknown'
}

export const linkState = (): LinkState => {
  const s = readLink()
  return s === 'unknown' ? (seen?.state ?? 'none') : s
}

/** يضيف جسر لـ Claude Code عندك بأمره الرسمي (claude mcp add)، بدل ما تنسخ وتلصق. */
export async function linkClaudeCode(): Promise<void> {
  await startBridge(true)
  if (!server) throw new UserError(error ?? 'شغّل الربط أولًا.')
  // ربط قديم بنفس الاسم يمنع الإضافة: يتشال أول.
  if (readLink() !== 'none') await runOwnClaude(['mcp', 'remove', '--scope', 'user', 'jisr']).catch(() => undefined)
  const r = await runOwnClaude(['mcp', 'add', '--transport', 'http', '--scope', 'user', 'jisr', bridgeUrl(), '--header', `Authorization: Bearer ${secret}`])
  seen = null
  if (linkState() !== 'linked') {
    console.error('[bridge] claude mcp add:', r.code, r.out.slice(0, 300))
    throw new UserError('ما قدرت أربطه بنفسي. انسخ الأمر والصقه في طرفية VS Code.')
  }
}

export async function copyBridgeCommand(): Promise<void> {
  await startBridge(true)
  if (!server) throw new UserError(error ?? 'شغّل الربط أولًا.')
  clipboard.writeText(`claude mcp add --transport http --scope user jisr http://127.0.0.1:${bridgeState().port}/mcp --header "Authorization: Bearer ${secret}"`)
}

/** رمز جديد: أي ربط قديم يوقف، والموافقات الدائمة تنلغي. */
export async function renewBridge(): Promise<void> {
  const wasLinked = readLink() !== 'none'
  secret = await token(true)
  await startBridge()
  forgetAllowed(BRIDGE)
  // كان مربوط: نربطه بالرمز الجديد بنفسنا، عشان ما يوقف.
  if (wasLinked) await linkClaudeCode().catch(() => undefined)
}

/* ───────── الأدوات ───────── */

/**
 * اللي يقدر Claude Code يسألهم: ChatGPT، والحسابات بمفتاح. اشتراكات Claude الثانية لا،
 * لأن Claude Code نفسه على اشتراك Claude، وسؤال اشتراك ثانٍ التفاف على حده.
 * و Gemini و Muse بتسجيل الدخول لا: شروطهم تمنع استخدام الدخول كبوابة لبرنامج ثانٍ.
 */
const answerers = (): Profile[] => listProfiles().filter((p) => p.hasKey && !(p.kind === 'plan' && p.provider !== 'openai'))
const label = (p: Profile): string => `${providerName[p.provider]}: ${p.name}`

const str = (description: string): object => ({ type: 'string', description })

function tools(): McpTool[] {
  const who = answerers().map(label)
  return [
    {
      name: 'jisr_list_threads',
      description: 'List the conversations the user keeps in Jisr (their shared Claude and ChatGPT chats), newest first. Use query to search inside them.',
      inputSchema: { type: 'object', properties: { query: str('Words to search for in titles and messages.'), group: str('Only this group name.') } }
    },
    {
      name: 'jisr_read_thread',
      description: 'Read a Jisr conversation, so you can continue from where it stopped. Long conversations return the latest part; use before to read earlier messages.',
      inputSchema: { type: 'object', properties: { thread_id: str('From jisr_list_threads.'), before: { type: 'integer', description: 'Only messages numbered below this.' } }, required: ['thread_id'] }
    },
    {
      name: 'jisr_ask',
      description: `Ask one of the user's other AI accounts in Jisr and get its answer, for example a second opinion or a code review. Accounts: ${who.join(', ') || 'none yet'}. The question and answer are saved as a Jisr conversation.`,
      inputSchema: {
        type: 'object',
        properties: { account: { type: 'string', enum: who }, question: str('Everything it needs to know: it cannot see your files or this session.'), thread_id: str('Continue this Jisr conversation instead of a new one.') },
        required: ['account', 'question']
      }
    },
    {
      name: 'jisr_post',
      description: 'Save a result or a summary of your work into a Jisr conversation, so the user can continue it there with any account.',
      inputSchema: { type: 'object', properties: { text: str('Markdown.'), thread_id: str('Existing conversation. Without it a new one is created.'), title: str('Title for a new conversation.') }, required: ['text'] }
    }
  ]
}

const line = (t: Pick<ThreadSummary, 'id' | 'title'>, group: string, extra = ''): string => `${t.id}  ${t.title}  [${group}]${extra}`

function thread(id: string): ThreadSummary {
  const t = getThread(id)
  if (!t) throw new UserError('Conversation not found. Use jisr_list_threads for the ids.')
  return t
}

async function consent(tool: string, input: string, signal: AbortSignal): Promise<void> {
  BrowserWindow.getAllWindows()[0]?.flashFrame(true)
  if (!(await askApproval({ threadId: '', profileId: BRIDGE, tool: `mcp__jisr__${tool}`, input: visible(input) }, signal))) {
    throw new UserError('The user did not approve this in the Jisr window.')
  }
}

async function call(name: string, args: Input, signal: AbortSignal): Promise<{ text: string; error: boolean } | null> {
  const tool = tools().find((t) => t.name === name)
  if (!tool) return null
  const wrong = problem(tool.inputSchema, args)
  if (wrong) return { text: wrong, error: true }
  try {
    return { text: await run(name, args, signal), error: false }
  } catch (e) {
    if (!(e instanceof UserError)) console.error(`[bridge ${name}]`, e)
    return { text: e instanceof UserError ? e.message : 'Jisr could not do this.', error: true }
  }
}

async function run(name: string, args: Input, signal: AbortSignal): Promise<string> {
  const groups = listGroups()
  const groupName = (id: string): string => groups.find((g) => g.id === id)?.name ?? ''
  if (name === 'jisr_list_threads') {
    const only = text(args['group']) ? groups.find((g) => g.name === text(args['group'])) : null
    if (only === undefined) throw new UserError(`No such group. Groups: ${groups.map((g) => g.name).join(', ')}`)
    if (text(args['query']).trim()) {
      const hits = search(text(args['query']).slice(0, 200)).filter((h) => !only || h.groupId === only.id)
      return hits.map((h) => line({ id: h.threadId, title: h.title }, groupName(h.groupId), h.snippet ? `\n    ${h.snippet}` : '')).join('\n') || 'Nothing found.'
    }
    const rows = all<{ id: string; title: string; group_id: string }>(
      `SELECT id, title, group_id FROM threads ${only ? 'WHERE group_id = :id' : ''} ORDER BY updated_at DESC LIMIT 50`,
      only ? { id: only.id } : {}
    )
    return rows.map((t) => line(t, groupName(t.group_id))).join('\n') || 'No conversations yet.'
  }
  if (name === 'jisr_read_thread') {
    const t = thread(text(args['thread_id']))
    const before = Number(args['before'] ?? Infinity)
    const list = listMessages(t.id).filter((m) => m.seq < before && m.status !== 'streaming' && m.content.trim())
    const out: string[] = []
    let size = 0
    while (list.length && size < 60_000) {
      const m = list.pop()!
      const who = m.role === 'user' ? 'User' : m.role === 'note' ? 'Note' : m.provider ? providerName[m.provider] : 'Assistant'
      const body = m.content.length > 30_000 ? `${m.content.slice(0, 30_000)}…` : m.content
      out.unshift(`#${m.seq} ${who}:\n${body}`)
      size += body.length
    }
    return `${t.title}\n\n${out.join('\n\n') || '(empty)'}${list.length ? `\n\n(${list.length} earlier messages: call again with before=${list[list.length - 1].seq + 1})` : ''}`
  }
  if (name === 'jisr_post') {
    const body = validText(args['text']).content
    const old = text(args['thread_id']) ? thread(text(args['thread_id'])) : null
    await consent(name, `${old ? `في محادثة «${old.title}»` : 'في محادثة جديدة'}:\n\n${body}`, signal)
    const t = old ?? createThread(INBOX)
    if (!old) {
      if (text(args['title']).trim()) renameThread(t.id, text(args['title']).slice(0, 120))
      else setTitleIfNew(t.id, body)
    }
    emit({ type: 'message', message: insertMessage({ threadId: t.id, role: 'assistant', content: body, provider: 'anthropic', source: 'relay' }) })
    touchThread(t.id)
    emit({ type: 'threads' })
    return `Saved in conversation ${t.id}.`
  }
  // jisr_ask
  const profile = answerers().find((p) => label(p) === args['account'])
  if (!profile) throw new UserError('This account is not available.')
  const question = validText(args['question']).content
  const old = text(args['thread_id']) ? thread(text(args['thread_id'])) : null
  await consent(name, `إلى ${label(profile)}${old ? `، في محادثة «${old.title}»` : ''}:\n\n${question}`, signal)
  const t = old ?? createThread(INBOX)
  const work = begin(t.id)
  const stop = (): void => {
    work.cancelled = true
    for (const c of work.controllers) c.abort()
  }
  signal.addEventListener('abort', stop, { once: true })
  try {
    const user = insertMessage({ threadId: t.id, role: 'user', content: question, profileId: profile.id, source: 'relay' })
    setTitleIfNew(t.id, question)
    touchThread(t.id)
    emit({ type: 'message', message: user })
    emit({ type: 'threads' })
    const r = await generate({ threadId: t.id, profile, work, outside: true })
    if (!r.ok) throw new UserError(r.message.error ?? 'The account stopped before answering.')
    return `${r.message.content}\n\n(conversation ${t.id})`
  } finally {
    signal.removeEventListener('abort', stop)
    emit({ type: 'threads' })
    end(t.id)
  }
}
