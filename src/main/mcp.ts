import { spawn, type ChildProcess } from 'node:child_process'
import { existsSync, statSync } from 'node:fs'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { delimiter, extname, isAbsolute, join } from 'node:path'
import { createInterface } from 'node:readline'
import { UserError } from './errors'
import { killTree } from './tools/terminal'
import type { Schema, ToolImage } from './tools/types'

// بروتوكول MCP من الجهتين: جسر خادم يسأله Claude Code، وجسر عميل يشغّل إضافاتك.

export type Rpc = { id?: unknown; method?: string; params?: Record<string, unknown> }
export interface McpTool {
  name: string
  description: string
  inputSchema: Schema
}
type Json = Record<string, unknown>
const obj = (v: unknown): Json => (v && typeof v === 'object' ? (v as Json) : {})

/* ───────── خادم ───────── */

/** أداة تنتظر موافقتك أو تطوّل: نبيّن للطرف الثاني كل هذه المدة إن الطلب حي، فما ينقطع. */
const BEAT = 15_000

/** يقرأ طلبًا واحدًا ويرد عليه. التحقق من الهوية قبل ما يوصل هنا. */
export function serveMcp(
  req: IncomingMessage,
  res: ServerResponse,
  tools: () => McpTool[],
  call: (name: string, args: Json) => Promise<{ text: string; error: boolean; images?: ToolImage[] } | null>
): void {
  if (req.method !== 'POST') return void res.writeHead(405).end()
  let body = ''
  req.setEncoding('utf8')
  req.on('data', (d: string) => {
    body += d
    if (body.length > 20_000_000) req.destroy()
  })
  req.on('end', () => {
    let m: Rpc
    try {
      m = JSON.parse(body) as Rpc
    } catch {
      return void res.writeHead(400).end()
    }
    if (m.id === undefined) return void res.writeHead(202).end()
    let beat: NodeJS.Timeout | null = null
    const finish = (r: object): void => {
      if (beat) clearInterval(beat)
      if (res.destroyed) return
      const reply = JSON.stringify({ jsonrpc: '2.0', id: m.id, ...r })
      if (res.headersSent) res.end(`event: message\ndata: ${reply}\n\n`)
      else res.writeHead(200, { 'content-type': 'application/json' }).end(reply)
    }
    const fail = (code: number, message: string): void => finish({ error: { code, message } })
    if (m.method === 'initialize') {
      return finish({ result: { protocolVersion: m.params?.['protocolVersion'], capabilities: { tools: {} }, serverInfo: { name: 'jisr', version: '1' } } })
    }
    if (m.method === 'ping') return finish({ result: {} })
    if (m.method === 'tools/list') return finish({ result: { tools: tools() } })
    if (m.method !== 'tools/call') return fail(-32601, 'Method not found')

    const token = obj(m.params?.['_meta'])['progressToken']
    let n = 0
    beat = setInterval(() => {
      if (res.destroyed) return void (beat && clearInterval(beat))
      if (!res.headersSent) res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache' })
      res.write(
        token === undefined
          ? ': waiting\n\n'
          : `event: message\ndata: ${JSON.stringify({ jsonrpc: '2.0', method: 'notifications/progress', params: { progressToken: token, progress: ++n } })}\n\n`
      )
    }, BEAT)
    call(String(m.params?.['name']), obj(m.params?.['arguments'])).then(
      (r) => (r ? finish({ result: { content: [{ type: 'text', text: r.text }, ...(r.images ?? []).map((p) => ({ type: 'image', data: p.data, mimeType: p.type }))], ...(r.error ? { isError: true } : {}) } }) : fail(-32602, 'Unknown tool')),
      () => fail(-32603, 'Internal error')
    )
  })
}

/* ───────── عميل: برنامج إضافة على جهازك ───────── */

export interface ServerSpec {
  command: string
  args: string[]
  env: Record<string, string>
  cwd?: string
}

/** يبحث عن الأمر مثل ويندوز: npx يعني npx.cmd. */
function findCommand(command: string): string {
  if (process.platform !== 'win32') return command
  const exts = (process.env['PATHEXT'] ?? '.EXE;.CMD;.BAT').split(';')
  const names = extname(command) ? [command] : exts.map((e) => command + e.toLowerCase())
  const dirs = isAbsolute(command) ? [''] : (process.env['PATH'] ?? '').split(delimiter).filter(Boolean)
  for (const d of dirs) for (const n of names) if (statSync(d ? join(d, n) : n, { throwIfNoEntry: false })?.isFile()) return d ? join(d, n) : n
  throw new UserError(`ما لقيت البرنامج «${command}» على جهازك.`)
}

// الأساسيات فقط، مثل مكتبة MCP الرسمية: مفاتيح جهازك الثانية ما توصل للإضافة.
export const BASIC_ENV = /^(PATH|PATHEXT|HOME|HOMEDRIVE|HOMEPATH|USERPROFILE|USERNAME|USER|LOGNAME|SHELL|TERM|LANG|APPDATA|LOCALAPPDATA|PROGRAMDATA|PROGRAMFILES|PROGRAMFILES\(X86\)|SYSTEMDRIVE|SYSTEMROOT|WINDIR|COMSPEC|TEMP|TMP|PROCESSOR_ARCHITECTURE)$/i

export class McpClient {
  private next = 0
  private waiting = new Map<number, { resolve: (v: Json) => void; reject: (e: Error) => void }>()
  private log = ''
  private constructor(private child: ChildProcess) {}
  closed = false

  static async start(spec: ServerSpec): Promise<McpClient> {
    const file = findCommand(spec.command)
    const batch = /\.(cmd|bat)$/i.test(file)
    const quote = (s: string): string => `"${s.replace(/"/g, '""')}"`
    const env = { ...Object.fromEntries(Object.entries(process.env).filter(([k]) => BASIC_ENV.test(k))), ...spec.env }
    const cwd = spec.cwd && existsSync(spec.cwd) ? spec.cwd : undefined
    const child = batch
      ? spawn([file, ...spec.args].map(quote).join(' '), { shell: true, env, cwd, windowsHide: true, stdio: 'pipe' })
      : spawn(file, spec.args, { env, cwd, windowsHide: true, stdio: 'pipe' })
    const me = new McpClient(child)
    child.stdin!.on('error', () => undefined)
    child.stderr!.setEncoding('utf8').on('data', (d: string) => (me.log = (me.log + d).slice(-500)))
    const end = (): void => {
      me.closed = true
      for (const w of [...me.waiting.values()]) w.reject(new UserError(`توقفت الإضافة. ${me.log.trim().slice(-200)}`.trim()))
      me.waiting.clear()
    }
    child.on('close', end)
    child.on('error', end)
    createInterface({ input: child.stdout!.setEncoding('utf8'), crlfDelay: Infinity }).on('line', (raw) => me.receive(raw))
    try {
      await me.ask('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'jisr', version: '1' } }, 60_000)
    } catch (e) {
      me.stop()
      throw e
    }
    me.write({ method: 'notifications/initialized' })
    return me
  }

  private write(m: Json): void {
    if (!this.closed) this.child.stdin!.write(`${JSON.stringify({ jsonrpc: '2.0', ...m })}\n`)
  }

  private receive(raw: string): void {
    let m: Json
    try {
      m = obj(JSON.parse(raw))
    } catch {
      return
    }
    if (typeof m['method'] === 'string') {
      // الإضافة تطلب شيئًا من جسر: نرد على السلام فقط.
      if (m['id'] !== undefined) this.write(m['method'] === 'ping' ? { id: m['id'], result: {} } : { id: m['id'], error: { code: -32601, message: 'Not supported' } })
      return
    }
    const w = this.waiting.get(Number(m['id']))
    if (!w) return
    if (m['error']) w.reject(new UserError(String(obj(m['error'])['message'] ?? 'error').slice(0, 500)))
    else w.resolve(obj(m['result']))
  }

  ask(method: string, params: Json, ms: number, signal?: AbortSignal): Promise<Json> {
    return new Promise((resolve, reject) => {
      if (this.closed) return reject(new UserError('توقفت الإضافة.'))
      const id = ++this.next
      const end = (): void => {
        clearTimeout(timer)
        signal?.removeEventListener('abort', abort)
        this.waiting.delete(id)
      }
      const abort = (): void => {
        this.write({ method: 'notifications/cancelled', params: { requestId: id } })
        end()
        reject(new UserError('Stopped.'))
      }
      const timer = setTimeout(() => {
        this.write({ method: 'notifications/cancelled', params: { requestId: id } })
        end()
        reject(new UserError('الإضافة ما ردت.'))
      }, ms)
      signal?.addEventListener('abort', abort, { once: true })
      this.waiting.set(id, { resolve: (v) => (end(), resolve(v)), reject: (e) => (end(), reject(e)) })
      this.write({ id, method, params })
    })
  }

  async tools(): Promise<McpTool[]> {
    const out: McpTool[] = []
    let cursor: unknown
    do {
      const r = await this.ask('tools/list', cursor ? { cursor } : {}, 30_000)
      for (const t of (r['tools'] as unknown[] | undefined) ?? []) {
        const x = obj(t)
        if (typeof x['name'] !== 'string') continue
        const schema = obj(x['inputSchema'])
        out.push({ name: x['name'], description: String(x['description'] ?? '').slice(0, 2_000), inputSchema: schema['type'] === 'object' ? (schema as Schema) : { type: 'object' } })
      }
      cursor = r['nextCursor']
    } while (cursor && out.length < 200)
    return out
  }

  stop(): void {
    this.closed = true
    killTree(this.child)
  }
}
