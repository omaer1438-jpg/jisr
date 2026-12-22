import { createHash } from 'node:crypto'
import { readFileSync, realpathSync } from 'node:fs'
import type { PlanTools, Profile } from '../shared/types'
import { count, homeDir, obj, useCodex, type Json, type Server } from './codex'
import { UserError } from './errors'
import { inside } from './features'
import { getMeta, getProfile, setMeta } from './repo'
import { text, visible, type Input, type Schema, type Tool } from './tools/types'

// تطبيقات حساب ChatGPT (مثل Gmail) وإضافاته: Codex الرسمي يجيبها من الحساب وينفذها.
// محادثات جسر معزولة عنها، فتوصلها كأدوات جسر: هو يسألك قبل كل وحدة، ثم يطلب من Codex ينفذها.

const MINUTE = 60_000
const FRESH = 10 * MINUTE
/** أكثر من كذا: أداتان (ابحث، ثم استخدم) بدل ما ينرسل وصفها كلها مع كل رسالة ويصرف من حدك. */
const MANY = 24
const MAX_RESULT = 60_000

interface AppTool {
  name: string
  server: string
  environmentId: unknown
  tool: string
  description: string
  schema: Schema
  /** التطبيق أو الإضافة اللي توقّفها لحالها. */
  owner: string
}
interface Skill {
  name: string
  description: string
  path: string
  owner: string
}
interface Catalog {
  at: number
  thread: string
  apps: { id: string; name: string }[]
  plugins: { id: string; name: string }[]
  tools: AppTool[]
  skills: Skill[]
}

const catalogs = new WeakMap<Server, Promise<Catalog>>()
const list = (v: unknown): Json[] => (Array.isArray(v) ? v.map(obj) : [])

/* ───────── اللي وقّفته أنت ───────── */

const offKey = (id: string): string => `codexOff:${id}`
function off(id: string): string[] {
  try {
    return JSON.parse(getMeta(offKey(id)) ?? '[]') as string[]
  } catch {
    return []
  }
}
export function forgetCodexApps(id: string): void {
  setMeta(offKey(id), '[]')
}

/* ───────── القراءة من Codex ───────── */

/** اسم يقبله ChatGPT، وما يتكرر: gpt_Gmail__send_email. */
function toolName(app: string, tool: string, used: Set<string>): string {
  const clean = (s: string): string => s.replace(/[^A-Za-z0-9]+/g, '_').replace(/^_+|_+$/g, '')
  const a = clean(app) || 'app'
  const t = clean(tool) || 'tool'
  const short = t.toLowerCase().startsWith(`${a.toLowerCase()}_`) ? t.slice(a.length + 1) : t
  let name = `gpt_${a.slice(0, 20)}__${short}`
  if (name.length > 60 || used.has(name)) {
    const mark = createHash('sha256').update(`${app}\n${tool}`).digest('hex').slice(0, 6)
    name = `${name.slice(0, 53)}_${mark}`
  }
  used.add(name)
  return name
}

async function load(s: Server, home: string, sync: boolean): Promise<Catalog> {
  // ينزّل اللي ركّبته في ChatGPT من جديد. إذا تعذّر، نكمل باللي موجود.
  if (sync) await s.rpc('plugin/reconcile', { reason: 'user_refresh' }).catch(() => undefined)
  const apps = list((await s.rpc('app/installed', { forceRefresh: true }))['apps'])
    .filter((a) => a['enabled'] !== false && a['id'])
    .map((a) => ({ id: String(a['id']), name: visible(String(a['runtimeName'] || a['id'])) }))
  const plugins = list((await s.rpc('plugin/installed', {}).catch((): Json => ({})))['marketplaces'])
    .flatMap((m) => list(m['plugins']))
    .filter((p) => p['installed'] === true && p['enabled'] !== false && p['availability'] !== 'DISABLED_BY_ADMIN')
    .map((p) => ({ id: String(p['id']), name: visible(String(obj(p['interface'])['displayName'] || p['name'])) }))
  const skills = list((await s.rpc('skills/list', { forceReload: sync }).catch((): Json => ({})))['data'])
    .flatMap((d) => list(d['skills']))
    // المهارات العامة على جهازك مو من حسابك في ChatGPT، فما نمررها.
    .filter((k) => k['enabled'] !== false && typeof k['pluginId'] === 'string' && plugins.some((p) => p.id === k['pluginId']))
    .map((k) => ({ name: String(k['name']), description: String(k['description'] ?? '').slice(0, 300), path: String(k['path']), owner: String(k['pluginId']) }))
    .filter((k) => within(home, k.path))

  // محادثة فاضية ما ينرسل فيها شي: بس عشان Codex يوصل للتطبيقات.
  const started = await s.rpc('thread/start', { ephemeral: true, environments: [], approvalPolicy: 'never', sandbox: 'read-only' })
  const thread = String(obj(started['thread'])['id'])
  const used = new Set<string>()
  const tools: AppTool[] = []
  let cursor: unknown = null
  do {
    const page = await s.rpc('mcpServerStatus/list', { threadId: thread, detail: 'toolsAndAuthOnly', cursor })
    for (const m of list(page['data'])) {
      const plugin = plugins.find((p) => p.id === m['pluginId'])
      const hosted = m['name'] === 'codex_apps'
      if (!plugin && !hosted) continue
      for (const t of Object.values(obj(m['tools'])).map(obj)) {
        const meta = obj(t['_meta'])
        const app = hosted ? apps.find((a) => a.id === (meta['connector_id'] ?? meta['connectorId'])) : plugin
        if (!app || !t['name']) continue
        tools.push({
          name: toolName(app.name, String(t['name']), used),
          server: String(m['name']),
          environmentId: m['environmentId'] ?? null,
          tool: String(t['name']),
          description: String(t['description'] ?? '').slice(0, 1_500),
          schema: { ...obj(t['inputSchema']), type: 'object' },
          owner: app.id
        })
      }
    }
    cursor = page['nextCursor']
  } while (cursor && tools.length < 2_000)
  tools.sort((a, b) => (a.name < b.name ? -1 : 1))
  return { at: Date.now(), thread, apps, plugins, tools, skills }
}

function within(home: string, path: string): boolean {
  try {
    return inside(realpathSync.native(home), realpathSync.native(path))
  } catch {
    return false
  }
}

async function catalog(s: Server, id: string, sync = false): Promise<Catalog> {
  const old = catalogs.get(s)
  if (old && !sync) {
    const c = await old.catch(() => null)
    if (c && Date.now() - c.at < FRESH) return c
  }
  // غيرنا بدأ القراءة وقت انتظارنا: ناخذ نتيجته.
  const now = catalogs.get(s)
  if (now && now !== old) return now
  const next = load(s, homeDir(id), sync)
  catalogs.set(s, next)
  next.catch(() => catalogs.get(s) === next && catalogs.delete(s))
  void old?.then((c) => s.rpc('thread/unsubscribe', { threadId: c.thread })).catch(() => undefined)
  return next
}

/* ───────── شاشة الإضافات ───────── */

function gptPlan(id: string): Profile {
  const p = getProfile(id)
  if (p?.kind !== 'plan' || p.provider !== 'openai') throw new UserError('الحساب غير موجود.')
  return p
}

/** تطبيقات الحساب وإضافاته بعد ما تتزامن. */
export async function codexTools(id: string): Promise<PlanTools> {
  const p = gptPlan(id)
  if (!p.tools) return { plugins: [], servers: [] }
  if (!p.hasKey) throw new UserError('انتهى تسجيل دخول هذا الحساب. سجّل دخوله من الإعدادات.')
  let c: Catalog
  try {
    c = await useCodex(id, (s) => catalog(s, id, true))
  } catch (e) {
    if (e instanceof UserError) throw e
    throw new UserError('ما قدرت أجيب إضافات ChatGPT. تأكد من الإنترنت، وحدّث إضافة ChatGPT في VS Code، ثم جرّب مرة ثانية.')
  }
  const stopped = off(id)
  return {
    servers: c.apps.map((a) => ({ id: a.id, name: a.name, status: 'connected', enabled: !stopped.includes(a.id) })),
    plugins: c.plugins.map((x) => ({ ...x, enabled: !stopped.includes(x.id) }))
  }
}

export function setCodexApp(id: string, app: string, on: boolean): void {
  gptPlan(id)
  if (!app || app.length > 300) throw new UserError('اسم الإضافة غير صحيح.')
  const rest = off(id).filter((x) => x !== app)
  setMeta(offKey(id), JSON.stringify(on ? rest : [...rest, app]))
}

/* ───────── أدوات في المحادثة ───────── */

function asTool(id: string, t: AppTool): Tool {
  return {
    name: t.name,
    description: t.description,
    schema: t.schema,
    prepare: (input) => ({
      consent: 'ask',
      preview: visible(JSON.stringify(input, null, 2)),
      run: () =>
        useCodex(id, async (s) => {
          const c = await catalog(s, id)
          let r: Json
          try {
            r = await s.rpc(
              'mcpServer/tool/call',
              { threadId: c.thread, server: t.server, ...(t.environmentId ? { environmentId: t.environmentId } : {}), tool: t.tool, arguments: input },
              5 * MINUTE
            )
          } catch (e) {
            throw e instanceof UserError ? e : new UserError(`The app failed: ${(e as Error).message.slice(0, 500)}`)
          }
          const said = list(r['content'])
            .map((x) => (x['type'] === 'text' ? String(x['text'] ?? '') : `[${String(x['type'] ?? 'content')}]`))
            .join('\n')
          const out = said.trim() || (r['structuredContent'] ? JSON.stringify(r['structuredContent']) : 'Done.')
          const cut = out.length > MAX_RESULT ? `${out.slice(0, MAX_RESULT)}\n[cut: ${count(out.length)} characters in total]` : out
          if (r['isError'] === true) throw new UserError(cut)
          return cut
        })
    })
  }
}

function skillTool(home: string, skills: Skill[]): Tool {
  return {
    name: 'read_skill',
    description: `Read the instructions of a skill from the user's ChatGPT plugins. Read the matching one before such a task. Skills:\n${skills.map((k) => `- ${k.name}: ${k.description}`).join('\n')}`,
    schema: { type: 'object', properties: { name: { type: 'string', enum: skills.map((k) => k.name) } }, required: ['name'] },
    detail: (i) => text(i['name']),
    prepare: (i) => ({
      run: async () => {
        const k = skills.find((x) => x.name === i['name'])
        if (!k || !within(home, k.path)) throw new UserError('Unknown skill.')
        return readFileSync(k.path, 'utf8').slice(0, MAX_RESULT)
      }
    })
  }
}

/** أدوات كثيرة: يبحث عن اللي يحتاجها ثم يستخدمها بالاسم. والموافقة على الأداة الحقيقية نفسها. */
function onDemand(tools: Tool[], names: string[]): Tool[] {
  return [
    {
      name: 'find_app_tools',
      description: `Find tools of the user's connected apps: ${names.join(', ')}. Returns names, descriptions and input schemas to use with use_app_tool.`,
      schema: { type: 'object', properties: { query: { type: 'string', description: 'An app name or what you need to do, in English.' } }, required: ['query'] },
      detail: (i) => text(i['query']),
      prepare: (i) => ({
        run: async () => {
          const words = text(i['query']).toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean)
          const score = (t: Tool): number =>
            words.reduce((n, w) => n + (t.name.toLowerCase().includes(w) ? 3 : 0) + (t.description.toLowerCase().includes(w) ? 1 : 0), 0)
          const best = tools
            .map((t) => ({ t, n: score(t) }))
            .filter((x) => x.n > 0)
            .sort((a, b) => b.n - a.n)
            .slice(0, 10)
          if (best.length === 0) return `No matches. All tools:\n${tools.map((t) => t.name).join('\n')}`
          return JSON.stringify(best.map(({ t }) => ({ name: t.name, description: t.description, input_schema: t.schema })))
        }
      })
    },
    {
      name: 'use_app_tool',
      description: 'Use a tool returned by find_app_tools.',
      schema: { type: 'object', properties: { name: { type: 'string' }, input: { type: 'object' } }, required: ['name', 'input'] },
      route: (i) => {
        const tool = tools.find((t) => t.name === i['name'])
        return tool ? { tool, input: obj(i['input']) as Input } : null
      },
      prepare: () => ({ run: async () => 'Unknown tool. Use find_app_tools first.' })
    }
  ]
}

/** أدوات تطبيقات الحساب لهذا الرد. إذا تعذّرت: الرد يمشي بدونها. */
export async function codexAppTools(p: Profile): Promise<Tool[]> {
  if (p.kind !== 'plan' || p.provider !== 'openai' || !p.tools || !p.hasKey) return []
  let timer: NodeJS.Timeout | undefined
  const slow = new Promise<null>((r) => (timer = setTimeout(() => r(null), 25_000)))
  const c = await Promise.race([useCodex(p.id, (s) => catalog(s, p.id)).catch(() => null), slow]).finally(() => clearTimeout(timer))
  if (!c) return []
  const stopped = off(p.id)
  const mine = c.tools.filter((t) => !stopped.includes(t.owner))
  const tools = mine.map((t) => asTool(p.id, t))
  const skills = c.skills.filter((k) => !stopped.includes(k.owner)).slice(0, 60)
  const names = [...c.apps, ...c.plugins].filter((a) => mine.some((t) => t.owner === a.id)).map((a) => a.name)
  return [...(tools.length > MANY ? onDemand(tools, names) : tools), ...(skills.length ? [skillTool(homeDir(p.id), skills)] : [])]
}
