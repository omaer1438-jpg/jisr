import type { PlanTools, Profile, StorePlugin } from '../shared/types'
import { runClaude } from './claudeCode'
import { UserError } from './errors'
import { getProfile } from './repo'

// إضافات حسابات الاشتراك: متجر Claude Code الرسمي، وموصلات حسابك في claude.ai. كلها يديرها Claude Code نفسه.

const STORE = 'anthropics/claude-plugins-official'
const PLUGIN = /^\w[\w.-]{0,100}@\w[\w.-]{0,100}$/
const MINUTE = 60_000

function planProfile(id: string): Profile {
  const p = getProfile(id)
  if (p?.kind !== 'plan' || p.provider !== 'anthropic') throw new UserError('الإضافات لاشتراكات Claude فقط.')
  if (p.own) throw new UserError('هذا الحساب مربوط بدخول VS Code، وإضافاته تبقى هناك.')
  return p
}

type Json = Record<string, unknown>

/** آخر سطر JSON في المخرجات (الأوامر تطبع رسائل قبله). */
function lastJson(out: string): Json | null {
  for (const line of out.trim().split('\n').reverse()) {
    try {
      const v = JSON.parse(line) as unknown
      if (v && typeof v === 'object') return v as Json
    } catch {
      // سطر نصي عادي.
    }
  }
  return null
}

async function change(id: string, args: string[]): Promise<void> {
  const r = lastJson(await runClaude(id, [...args, '--json'], '', 5 * MINUTE))
  if (r?.['outcome'] === 'ok') return
  const why = String(r?.['message'] ?? '').slice(0, 250)
  throw new UserError(`ما تم. ${why || 'تأكد من الإنترنت وجرّب مرة ثانية.'}`)
}

export async function planTools(id: string): Promise<PlanTools> {
  planProfile(id)
  const [list, probe] = await Promise.all([
    runClaude(id, ['plugin', 'list', '--json']),
    // أمر محلي لا يرسل رسالة لـ Claude؛ أول سطر فيه يعرض الموصلات وحالتها.
    runClaude(id, ['-p', '--output-format', 'stream-json', '--verbose', '--tools', '', '--no-session-persistence'], '/usage')
  ])
  let plugins: Json[] = []
  try {
    plugins = JSON.parse(list) as Json[]
  } catch {
    throw new UserError('تعذّرت قراءة الإضافات.')
  }
  let servers: Json[] = []
  for (const line of probe.split('\n')) {
    if (!line.includes('"subtype":"init"')) continue
    try {
      servers = ((JSON.parse(line) as Json)['mcp_servers'] as Json[]) ?? []
    } catch {
      servers = []
    }
    break
  }
  return {
    plugins: plugins
      .filter((p) => !String(p['id']).endsWith('@builtin'))
      .map((p) => ({ id: String(p['id']), name: String(p['id']).split('@')[0], enabled: p['enabled'] !== false })),
    servers: servers.map((s) => ({ name: String(s['name']), status: String(s['status']) }))
  }
}

let store: StorePlugin[] | null = null

/** بحث في المتجر الرسمي. أول مرة تنزّل القائمة من GitHub. */
export async function searchStore(id: string, query: string): Promise<StorePlugin[]> {
  planProfile(id)
  if (!store) {
    await addStore(id)
    let found: Json[]
    try {
      found = ((JSON.parse(await runClaude(id, ['plugin', 'list', '--json', '--available'], '', 2 * MINUTE)) as Json)['available'] as Json[]) ?? []
    } catch {
      throw new UserError('تعذّرت قراءة متجر الإضافات. تأكد من الإنترنت.')
    }
    const list = found
      .map((p) => ({
        id: String(p['pluginId']),
        name: String(p['name']),
        description: String(p['description'] ?? ''),
        installs: Number(p['installCount'] ?? 0) || 0
      }))
      .filter((p) => PLUGIN.test(p.id))
      .sort((a, b) => b.installs - a.installs)
    if (list.length === 0) throw new UserError('تعذّرت قراءة متجر الإضافات. تأكد من الإنترنت.')
    store = list
  }
  const words = query.toLowerCase().split(/\s+/).filter(Boolean)
  const score = (p: StorePlugin): number => (words.every((w) => p.name.toLowerCase().includes(w)) ? 0 : 1)
  return store
    .filter((p) => words.every((w) => `${p.name} ${p.description}`.toLowerCase().includes(w)))
    .sort((a, b) => score(a) - score(b))
    .slice(0, 30)
}

const withStore = new Set<string>()
async function addStore(id: string): Promise<void> {
  if (withStore.has(id)) return
  await change(id, ['plugin', 'marketplace', 'add', STORE])
  withStore.add(id)
}

export async function installPlugin(id: string, plugin: string): Promise<void> {
  planProfile(id)
  if (!PLUGIN.test(plugin)) throw new UserError('اسم الإضافة غير صحيح.')
  await addStore(id)
  await change(id, ['plugin', 'install', plugin])
}

export async function setPlugin(id: string, plugin: string, action: 'enable' | 'disable' | 'uninstall'): Promise<void> {
  planProfile(id)
  if (!PLUGIN.test(plugin)) throw new UserError('اسم الإضافة غير صحيح.')
  await change(id, ['plugin', action, plugin])
}

/** موصل يحتاج تسجيل دخول: يفتح صفحته في المتصفح وينتظر. */
export async function connectServer(id: string, name: string): Promise<void> {
  const { servers } = await planTools(id)
  if (!servers.some((s) => s.name === name)) throw new UserError('الموصل غير موجود.')
  await runClaude(id, ['mcp', 'login', name], '', 5 * MINUTE)
}
