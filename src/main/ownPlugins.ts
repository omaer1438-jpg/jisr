import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { OwnPlugin } from '../shared/types'
import { UserError } from './errors'
import { pluginsDir } from './features'
import { McpClient, type McpTool, type ServerSpec } from './mcp'
import { getMeta, setMeta } from './repo'
import { text, visible, type Tool } from './tools/types'

// إضافاتك لكل الحسابات: ملفات JSON في ‎~/Jisr/plugins، كل وحدة خادم MCP على جهازك.
// متوقفة لين تشغّلها أنت، وتشتغل وقت الحاجة فقط، وإذا تغيّر أمرها توقف لين توافق عليها من جديد.

const IDLE = 5 * 60_000
const MINUTE = 60_000

interface Found {
  id: string
  spec: ServerSpec
  hash: string
}

/** المحفوظ لكل إضافة شغّلتها: بصمة الأمر، وأدواتها، فما نشغّلها عشان نعرف وش عندها. */
type Saved = Record<string, { hash: string; tools: McpTool[] }>

function saved(): Saved {
  try {
    return JSON.parse(getMeta('ownPlugins') ?? '{}') as Saved
  } catch {
    return {}
  }
}

const strings = (v: unknown): v is string[] => Array.isArray(v) && v.every((x) => typeof x === 'string')

/** كل ملف: {"command": "npx", "args": [...], "env": {...}}، أو نفس صيغة mcpServers المعروفة. */
function scan(): { found: Found[]; broken: string[] } {
  const found: Found[] = []
  const broken: string[] = []
  if (!existsSync(pluginsDir())) return { found, broken }
  for (const file of readdirSync(pluginsDir()).filter((f) => f.endsWith('.json')).sort()) {
    try {
      const j = JSON.parse(readFileSync(join(pluginsDir(), file), 'utf8').replace(/^\uFEFF/, '')) as Record<string, unknown>
      const list = j['mcpServers'] && typeof j['mcpServers'] === 'object' ? Object.entries(j['mcpServers'] as Record<string, unknown>) : [[file.replace(/\.json$/, ''), j] as const]
      for (const [id, raw] of list) {
        const r = (raw ?? {}) as Record<string, unknown>
        const env = (r['env'] ?? {}) as Record<string, unknown>
        if (typeof r['command'] !== 'string' || !r['command'] || (r['args'] !== undefined && !strings(r['args'])) || !Object.values(env).every((v) => typeof v === 'string')) throw new Error('shape')
        if (found.some((f) => f.id === id)) throw new Error('twice')
        const spec: ServerSpec = { command: r['command'], args: (r['args'] as string[] | undefined) ?? [], env: env as Record<string, string>, cwd: text(r['cwd']) || undefined }
        found.push({ id, spec, hash: createHash('sha256').update(JSON.stringify(spec)).digest('hex') })
      }
    } catch {
      broken.push(file)
    }
  }
  return { found, broken }
}

export function listOwn(): { plugins: OwnPlugin[]; broken: string[] } {
  const on = saved()
  const { found, broken } = scan()
  return {
    broken,
    plugins: found.map((f) => ({
      id: f.id,
      command: visible([f.spec.command, ...f.spec.args].join(' ')),
      on: on[f.id]?.hash === f.hash,
      changed: !!on[f.id] && on[f.id].hash !== f.hash,
      tools: on[f.id]?.hash === f.hash ? on[f.id].tools.length : null
    }))
  }
}

const live = new Map<string, { client: Promise<McpClient>; idle: NodeJS.Timeout | null; active: number }>()

/** يشغّل الإضافة إذا ما كانت شغالة، ويقفلها بعد دقايق بدون استخدام. */
async function use<T>(f: Found, fn: (c: McpClient) => Promise<T>): Promise<T> {
  let e = live.get(f.hash)
  if (e && (await e.client.catch(() => null))?.closed !== false) {
    live.delete(f.hash)
    e = undefined
  }
  if (!e) {
    e = live.get(f.hash) ?? { client: McpClient.start(f.spec), idle: null, active: 0 }
    live.set(f.hash, e)
  }
  const entry = e
  if (entry.idle) clearTimeout(entry.idle)
  entry.idle = null
  entry.active++
  try {
    return await fn(await entry.client)
  } catch (err) {
    if (!(await entry.client.catch(() => null))) live.delete(f.hash)
    throw err
  } finally {
    if (--entry.active === 0) {
      entry.idle = setTimeout(() => {
        if (live.get(f.hash) === entry) live.delete(f.hash)
        void entry.client.then((c) => c.stop(), () => undefined)
      }, IDLE)
      entry.idle.unref()
    }
  }
}

export function stopOwn(): void {
  for (const e of live.values()) void e.client.then((c) => c.stop(), () => undefined)
  live.clear()
}

export async function setOwn(id: string, on: boolean): Promise<void> {
  const all = saved()
  if (!on) {
    const old = all[id]
    delete all[id]
    setMeta('ownPlugins', JSON.stringify(all))
    const e = old && live.get(old.hash)
    if (e) {
      live.delete(old.hash)
      void e.client.then((c) => c.stop(), () => undefined)
    }
    return
  }
  const f = scan().found.find((x) => x.id === id)
  if (!f) throw new UserError('الإضافة غير موجودة.')
  const tools = await use(f, (c) => c.tools())
  if (tools.length === 0) throw new UserError('اشتغلت الإضافة، لكن ما عندها أي أداة.')
  setMeta('ownPlugins', JSON.stringify({ ...saved(), [id]: { hash: f.hash, tools } }))
}

export function makePluginsDir(): string {
  mkdirSync(pluginsDir(), { recursive: true })
  return pluginsDir()
}

/** أدوات إضافاتك الشغالة. كل أداة تسألك أول مرة. */
export function ownTools(): Tool[] {
  const on = saved()
  if (Object.keys(on).length === 0) return []
  const out: Tool[] = []
  const names = new Set<string>()
  for (const f of scan().found) {
    if (on[f.id]?.hash !== f.hash) continue
    for (const t of on[f.id].tools) {
      const clean = (s: string): string => s.replace(/[^a-zA-Z0-9-]+/g, '_').replace(/^_+|_+$/g, '')
      let name = `${clean(f.id).slice(0, 20) || 'plugin'}__${clean(t.name)}`.slice(0, 50)
      for (let n = 2; names.has(name); n++) name = `${name.slice(0, 47)}_${n}`
      names.add(name)
      out.push({
        name,
        description: t.description,
        schema: t.inputSchema,
        prepare: (input, ctx) => ({
          consent: 'ask',
          preview: visible(JSON.stringify(input, null, 2)),
          run: () =>
            use(f, async (c) => {
              const r = await c.ask('tools/call', { name: t.name, arguments: input }, 10 * MINUTE, ctx.signal)
              const said = ((r['content'] as { type?: string; text?: string }[] | undefined) ?? []).map((x) => (x.type === 'text' ? String(x.text ?? '') : `[${x.type}]`)).join('\n')
              if (r['isError'] === true) throw new UserError(said.slice(0, 4_000) || 'The plugin reported an error.')
              return said.length > 60_000 ? `${said.slice(0, 60_000)}\n… (truncated)` : said || '(done)'
            })
        })
      })
    }
  }
  return out.slice(0, 100)
}
