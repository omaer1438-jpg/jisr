import { existsSync, readdirSync, readFileSync, statSync, type Dirent } from 'node:fs'
import { basename, dirname, join } from 'node:path'

// يقرأ مجلد Claude (‎.claude أو إضافة أو سكيل أو مشروع) ويطلع منه الأشياء المعروفة فقط.
// ما يفتح بيانات الدخول ولا ينسخ شيئًا. النسخ في claudePack.ts.

export interface Item {
  name: string
  path: string
  version: string
  at: number
}

export interface LocalServer {
  command: string
  args?: string[]
  env?: Record<string, string>
  cwd?: string
}

export interface FolderFound {
  plugins: Item[]
  skills: Item[]
  commands: Item[]
  agents: Item[]
  /** ملفات محادثات Claude Code. */
  chats: string[]
  /** ذاكرة Claude Code لكل مشروع: مجلد فيه MEMORY.md. */
  memories: string[]
  servers: Record<string, LocalServer>
  /** موصلات ويب: تجي مع اشتراك Claude أو ChatGPT نفسه. */
  web: string[]
  /** CLAUDE.md */
  instructions: string
  /** سكيلز من Anthropic رخصتها ما تسمح بالنسخ. */
  closed: string[]
}

const MAX_DIRS = 20_000
// نسخ قديمة، ومخازن مؤقتة، وكتالوجات متاجر فيها إضافات ما ركّبتها.
const SKIP = new Set(['node_modules', 'marketplaces', 'backups', 'file-history', 'downloads', 'uploads', 'shell-snapshots', 'telemetry', 'session-env', 'venv', '__pycache__'])

const entries = (dir: string): Dirent[] => {
  try {
    return readdirSync(dir, { withFileTypes: true })
  } catch {
    return []
  }
}
const read = (path: string): string => {
  try {
    return statSync(path).size > 2_000_000 ? '' : readFileSync(path, 'utf8').replace(/^\uFEFF/, '')
  } catch {
    return ''
  }
}
export const readJson = (path: string): Record<string, unknown> => {
  try {
    const j: unknown = JSON.parse(read(path) || '{}')
    return j && typeof j === 'object' && !Array.isArray(j) ? (j as Record<string, unknown>) : {}
  } catch {
    return {}
  }
}

/** رأس الملف بين ‎---‎: يكفينا الاسم والوصف وكم مفتاح بسيط. */
export function frontmatter(md: string): { meta: Record<string, string>; body: string } {
  const m = /^\uFEFF?---\r?\n([\s\S]*?)\r?\n---[^\S\n]*(?:\r?\n|$)/.exec(md)
  if (!m) return { meta: {}, body: md }
  const meta: Record<string, string> = {}
  let key = ''
  for (const line of m[1].split(/\r?\n/)) {
    const pair = /^([\w-]+):\s*(.*)$/.exec(line)
    if (pair) {
      key = pair[1].toLowerCase()
      meta[key] = /^[>|][+-]?$/.test(pair[2]) ? '' : pair[2].trim()
    } else if (key && /^\s+\S/.test(line)) meta[key] = `${meta[key]} ${line.trim()}`.trim()
  }
  for (const k of Object.keys(meta)) meta[k] = meta[k].replace(/^(["'])([\s\S]*)\1$/, '$2').replace(/\\"/g, '"')
  return { meta, body: md.slice(m[0].length) }
}

const newer = (a: Item, b: Item): boolean => a.version.localeCompare(b.version, 'en', { numeric: true }) > 0 || (a.version === b.version && a.at > b.at)

/** نفس الشيء من أكثر من حساب أو نسخة: تبقى الأحدث. */
function keep(list: Item[], item: Item): void {
  const i = list.findIndex((x) => x.name === item.name)
  if (i < 0) list.push(item)
  else if (newer(item, list[i])) list[i] = item
}

function mtime(path: string): number {
  try {
    return statSync(path).mtimeMs
  } catch {
    return 0
  }
}

export function markdownIn(dir: string, depth = 3): string[] {
  return entries(dir).flatMap((e) =>
    e.isFile() && /\.md$/i.test(e.name) && !/^readme\.md$/i.test(e.name) ? [join(dir, e.name)] : e.isDirectory() && depth > 0 && !e.name.startsWith('.') ? markdownIn(join(dir, e.name), depth - 1) : []
  )
}

/** خوادم MCP من ملف: التي تشتغل على الجهاز لحالها، وأسماء التي على الويب. */
export function serversIn(config: Record<string, unknown>): { local: Record<string, LocalServer>; web: string[] } {
  const raw = config['mcpServers'] && typeof config['mcpServers'] === 'object' ? (config['mcpServers'] as Record<string, unknown>) : config
  const local: Record<string, LocalServer> = {}
  const web: string[] = []
  for (const [name, v] of Object.entries(raw)) {
    const s = (v && typeof v === 'object' ? v : {}) as Record<string, unknown>
    if (typeof s['command'] === 'string' && s['command']) {
      local[name] = {
        command: s['command'],
        ...(Array.isArray(s['args']) ? { args: s['args'].map(String) } : {}),
        ...(s['env'] && typeof s['env'] === 'object' ? { env: Object.fromEntries(Object.entries(s['env']).map(([k, x]) => [k, String(x)])) } : {}),
        ...(typeof s['cwd'] === 'string' ? { cwd: s['cwd'] } : {})
      }
    } else if (typeof s['url'] === 'string') web.push(name)
  }
  return { local, web }
}

const OPEN = /Apache License|MIT License|Permission is hereby granted|BSD \d-Clause/i

/** سكيلز Anthropic الجاهزة: تنتسخ فقط إذا معها رخصة مفتوحة. */
function closedSkill(dir: string, names: string[], official: Set<string>): boolean {
  const file = names.find((n) => /^licen[cs]e/i.test(n))
  const license = file ? read(join(dir, file)).slice(0, 4_000) : ''
  return /Anthropic, PBC\. All rights reserved/i.test(license) || (official.has(basename(dir)) && !OPEN.test(license))
}

export function readFolder(root: string): FolderFound {
  const out: FolderFound = { plugins: [], skills: [], commands: [], agents: [], chats: [], memories: [], servers: {}, web: [], instructions: '', closed: [] }
  let seen = 0
  const addServers = (file: string): void => {
    const { local, web } = serversIn(readJson(file))
    Object.assign(out.servers, local)
    out.web.push(...web)
  }
  const files = (dir: string, list: Item[]): void => {
    for (const path of markdownIn(dir)) keep(list, { name: basename(path).replace(/\.md$/i, ''), path, version: '', at: mtime(path) })
  }

  const walk = (dir: string, depth: number, official: Set<string>): void => {
    if (++seen > MAX_DIRS) return
    const list = entries(dir)
    const names = list.filter((e) => e.isFile()).map((e) => e.name)
    const manifest = join(dir, '.claude-plugin', 'plugin.json')
    if (existsSync(manifest)) {
      const j = readJson(manifest)
      return keep(out.plugins, { name: String(j['name'] || basename(dir)), path: dir, version: String(j['version'] ?? ''), at: mtime(manifest) })
    }
    if (names.includes('SKILL.md')) {
      const name = frontmatter(read(join(dir, 'SKILL.md'))).meta['name'] || basename(dir)
      if (closedSkill(dir, names, official)) return void (out.closed.includes(name) || out.closed.push(name))
      return keep(out.skills, { name, path: dir, version: '', at: mtime(join(dir, 'SKILL.md')) })
    }
    const top = dir === root || basename(dir) === '.claude'
    if (names.includes('.mcp.json')) addServers(join(dir, '.mcp.json'))
    if (top) {
      for (const f of ['CLAUDE.md', 'CLAUDE.local.md']) if (names.includes(f)) out.instructions = `${out.instructions}\n\n${read(join(dir, f))}`.trim()
      if (names.includes('.claude.json')) addServers(join(dir, '.claude.json'))
    }
    // قائمة السكيلز المتزامنة تقول أيها من Anthropic نفسها.
    const listed = names.includes('manifest.json') ? (readJson(join(dir, 'manifest.json'))['skills'] as { name?: string; source?: string }[] | undefined) : undefined
    const from = Array.isArray(listed) ? new Set(listed.filter((s) => String(s?.source).startsWith('anthropic')).map((s) => String(s.name))) : official
    if (depth === 0) return
    for (const e of list) {
      // الروابط لا نتبعها، والمجلدات المخفية نسخ مؤقتة إلا ‎.claude.
      if (!e.isDirectory() || SKIP.has(e.name) || (e.name === 'data' && basename(dir) === 'plugins') || (e.name.startsWith('.') && e.name !== '.claude')) continue
      const path = join(dir, e.name)
      if (top && e.name === 'commands') files(path, out.commands)
      else if (top && e.name === 'agents') files(path, out.agents)
      else if (top && e.name === 'projects') projects(path)
      else walk(path, depth - 1, from)
    }
  }
  const projects = (dir: string): void => {
    for (const p of entries(dir).filter((e) => e.isDirectory())) {
      const at = join(dir, p.name)
      out.chats.push(...entries(at).filter((e) => e.isFile() && e.name.endsWith('.jsonl')).map((e) => join(at, e.name)))
      if (markdownIn(join(at, 'memory'), 0).length > 0) out.memories.push(join(at, 'memory'))
    }
  }
  walk(root, 7, new Set())
  // إعدادات Claude Code الشخصية جنب المجلد. نأخذ منها خوادم MCP فقط.
  if (basename(root) === '.claude' && existsSync(join(dirname(root), '.claude.json'))) addServers(join(dirname(root), '.claude.json'))
  out.web = [...new Set(out.web)]
  return out
}
