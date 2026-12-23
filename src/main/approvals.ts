import { randomBytes } from 'node:crypto'
import { createServer, type Server } from 'node:http'
import { rmSync, writeFileSync } from 'node:fs'
import type { AddressInfo } from 'node:net'
import type { Approval, ApprovalAnswer } from '../shared/types'
import { uuid } from './db'
import { UserError } from './errors'
import { emit } from './events'
import { serveMcp, type McpTool } from './mcp'
import { getMeta, setMeta } from './repo'
import { setLevel, workOf } from './work'
import type { ToolAnswer, Toolbox } from './tools'

// موافقتك قبل أي أداة: Claude Code يسأل جسر عبر خادم MCP صغير على هذا الجهاز فقط (127.0.0.1)،
// برابط عشوائي لكل رد ينتهي معه. بدون جواب: الرفض.

/** أقل من مهلة Claude Code (٥ دقائق بدون رد). */
const WAIT = 4 * 60_000
/** أطول أداة: موافقة، ثم أمر عشر دقائق. */
const CALL = 16 * 60_000

interface Run {
  threadId: string
  profileId: string
  /** Claude Code يسأل عن أدواته (الموصلات والمتجر). */
  approve: boolean
  toolbox?: Toolbox
  /** يكتب في الرد الجاري. */
  say: (block: string) => void
  end: AbortController
}
interface Pending {
  approval: Approval
  settle: (allow: boolean) => void
  /** لسه يغطيه السماح الكامل؟ المجلد ممكن تغيّر وهو ينتظر. */
  covered?: () => boolean
}

const runs = new Map<string, Run>()
const pending = new Map<string, Pending>()
let server: Promise<Server> | null = null

const publish = (): void => emit({ type: 'approvals', list: [...pending.values()].map((p) => p.approval) })
export const listApprovals = (): Approval[] => [...pending.values()].map((p) => p.approval)

const allowKey = (profileId: string): string => `allowTools:${profileId}`
function allowed(profileId: string): string[] {
  try {
    return JSON.parse(getMeta(allowKey(profileId)) ?? '[]') as string[]
  } catch {
    return []
  }
}

export function forgetAllowed(profileId: string): void {
  setMeta(allowKey(profileId), '[]')
}

/** يسألك ويرجع جوابك. بدون جواب، أو إذا وقف الرد: الرفض. */
export function askApproval(q: Omit<Approval, 'id'>, signal?: AbortSignal, covered?: () => boolean): Promise<boolean> {
  if (!q.once && allowed(q.profileId).includes(q.tool)) return Promise.resolve(true)
  if (signal?.aborted) return Promise.resolve(false)
  return new Promise((resolve) => {
    const id = uuid()
    const refuse = (): void => settle(false)
    const timer = setTimeout(refuse, WAIT)
    const settle = (allow: boolean): void => {
      clearTimeout(timer)
      signal?.removeEventListener('abort', refuse)
      if (!pending.delete(id)) return
      publish()
      resolve(allow)
    }
    signal?.addEventListener('abort', refuse, { once: true })
    const input = q.input.length > 20_000 ? `${q.input.slice(0, 20_000)}…\n\n(النص أطول من كذا: ${q.input.length} حرف، وباقيه ما يظهر هنا)` : q.input
    pending.set(id, { settle, covered, approval: { ...q, id, input } })
    publish()
  })
}

export function answerApproval(id: string, answer: ApprovalAnswer): void {
  const p = pending.get(id)
  if (!p) throw new UserError('انتهى وقت هذا الطلب.')
  if (answer === 'always' && !p.approval.once) {
    const { profileId, tool } = p.approval
    setMeta(allowKey(profileId), JSON.stringify([...new Set([...allowed(profileId), tool])]))
  }
  if (answer === 'full') {
    if (!p.approval.canFull || !p.covered?.()) throw new UserError('ما يصير السماح الكامل لهذا الطلب.')
    const { threadId } = p.approval
    setLevel(threadId, 'full', false)
    emit({ type: 'work', threadId, work: workOf(threadId) })
    // طلبات ثانية من نفس المحادثة تنتظر نفس الجواب.
    for (const [other, x] of [...pending]) if (other !== id && x.approval.threadId === threadId && x.approval.canFull && x.covered?.()) x.settle(true)
  }
  p.settle(answer !== 'deny')
}

const APPROVE: McpTool = {
  name: 'approve',
  description: 'Asks the user to approve a tool call.',
  inputSchema: { type: 'object', properties: { tool_name: { type: 'string' }, input: { type: 'object' } }, required: ['tool_name', 'input'] }
}

async function call(run: Run, name: string, args: Record<string, unknown>): Promise<ToolAnswer | null> {
  if (run.approve && name === APPROVE.name) {
    const ok = await askApproval(
      { threadId: run.threadId, profileId: run.profileId, tool: String(args['tool_name'] ?? ''), input: JSON.stringify(args['input'] ?? {}, null, 2) },
      run.end.signal
    )
    return { text: JSON.stringify(ok ? { behavior: 'allow' } : { behavior: 'deny', message: 'The user declined this tool call.' }), error: false }
  }
  return run.toolbox && run.toolbox.specs.some((t) => t.name === name) ? run.toolbox.call(name, args, run.say) : null
}

function listen(): Promise<Server> {
  server ??= new Promise((resolve, reject) => {
    const s = createServer((req, res) => {
      const token = /^\/mcp\/([0-9a-f]{48})$/.exec(req.url ?? '')?.[1] ?? ''
      const run = runs.get(token)
      // صفحة ويب في المتصفح لا تقدر تسأل: الرابط سري، وأي طلب فيه Origin مرفوض.
      if (!run || req.headers.origin) return void res.writeHead(403).end()
      const tools = (): McpTool[] => [
        ...(run.approve ? [APPROVE] : []),
        ...(run.toolbox?.specs.map((t) => ({ name: t.name, description: t.description, inputSchema: t.schema })) ?? [])
      ]
      serveMcp(req, res, tools, (name, args) => call(run, name, args))
    })
    s.on('error', reject)
    s.listen(0, '127.0.0.1', () => resolve(s))
  })
  return server
}

export interface Gate {
  url: string
  /** رد جديد في نفس الجلسة: أدواته ومكان الكتابة. */
  set(run: GateRun): void
  /** خلص الرد: الرابط باقي للجلسة، وأي طلب بدون رد جاري ينرفض. */
  rest(): void
  close(): void
}
type GateRun = Omit<Run, 'end' | 'approve'>

/** رابط لجلسة كاملة (برنامج يتذكر المحادثة ويبقى شغالًا)، بدل رابط لكل رد. */
export async function openGate(first: GateRun): Promise<Gate> {
  const { port } = (await listen()).address() as AddressInfo
  const token = randomBytes(24).toString('hex')
  const run: Run = { ...first, approve: false, end: new AbortController() }
  runs.set(token, run)
  return {
    url: `http://127.0.0.1:${port}/mcp/${token}`,
    set: (now) => void Object.assign(run, now),
    rest: () => {
      const specs = run.toolbox?.specs ?? []
      run.toolbox = { specs, call: async () => ({ text: 'This reply has ended.', error: true }) }
    },
    close: () => {
      runs.delete(token)
      run.end.abort()
    }
  }
}

/** يكتب ملف الربط لرد واحد: الموافقات، وأدوات جسر. close: ينهي الرابط ويرفض أي سؤال معلّق. */
export async function openApprovals(run: Omit<Run, 'end'>, file: string): Promise<{ tool: string; close: () => void }> {
  const { port } = (await listen()).address() as AddressInfo
  const token = randomBytes(24).toString('hex')
  const end = new AbortController()
  runs.set(token, { ...run, end })
  const config = { mcpServers: { jisr: { type: 'http', url: `http://127.0.0.1:${port}/mcp/${token}`, timeout: CALL } } }
  writeFileSync(file, JSON.stringify(config), { encoding: 'utf8', mode: 0o600 })
  return {
    tool: `mcp__jisr__${APPROVE.name}`,
    close: () => {
      runs.delete(token)
      rmSync(file, { force: true })
      end.abort()
    }
  }
}
