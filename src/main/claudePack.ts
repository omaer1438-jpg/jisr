import { app, dialog, type BrowserWindow } from 'electron'
import { randomUUID } from 'node:crypto'
import { cpSync, createWriteStream, existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { basename, dirname, join, sep } from 'node:path'
import { pipeline } from 'node:stream/promises'
import type { ClaudeFound, ClaudePart } from '../shared/types'
import { frontmatter, markdownIn, readFolder, readJson, serversIn, type FolderFound, type Item, type LocalServer } from './claudeFolder'
import { placeFor, pluginFiles, replaceWith, safeName, writeNotes } from './claudeLibrary'
import { UserError } from './errors'
import { describe, detect, entryStream, importCodeChats, importFile, openZip, readCodeChat, zipEntries } from './importers'
import { listOwn, makePluginsDir } from './ownPlugins'
import { getSettings, setSetting } from './repo'

// «أضف من Claude»: تختار ملف أو مجلد، جسر يقول وش لقى، وبعد موافقتك ينسخه لمكتبتك. الأصل ما يتغير.

const MB = 1024 * 1024
const MAX_ZIP = 2_000 * MB
const MAX_FILES = 60_000
const MAX_ITEM = 200 * MB
/** بيانات دخول ومفاتيح: ما تنفك من ملف مضغوط ولا تنتسخ أبدًا. */
const SECRET = /(^|\/)(\.credentials[^/]*|auth\.json|\.env[^/]*|id_(rsa|ed25519)[^/]*|[^/]+\.(pem|key|p12|pfx))$/i
const EMPTY: FolderFound = { plugins: [], skills: [], commands: [], agents: [], chats: [], memories: [], servers: {}, web: [], instructions: '', closed: [] }

export const claudeHome = (): string => join(homedir(), '.claude')

interface Pending {
  folder: FolderFound | null
  /** ملف تصدير رسمي. */
  file: string | null
  temp: string | null
}
let pending: Pending | null = null

export function cancelClaude(): void {
  if (pending?.temp) rmSync(pending.temp, { recursive: true, force: true })
  pending = null
}

const zipAt = (path: string): ReturnType<typeof openZip> =>
  openZip(path).catch(() => {
    throw new UserError('ما قدرت أفتح هذا الملف. تأكد أنه ملف مضغوط (zip) كامل.')
  })

async function unzip(path: string): Promise<string> {
  const temp = join(app.getPath('temp'), `jisr-claude-${randomUUID()}`)
  const zip = await zipAt(path)
  try {
    // أسماء فيها «..» أو مسار كامل يرفضها yauzl نفسه.
    const entries = (await zipEntries(zip)).filter((e) => !e.fileName.endsWith('/') && !SECRET.test(e.fileName) && !/(^|\/)(node_modules|\.git)\//.test(e.fileName))
    if (entries.length > MAX_FILES || entries.reduce((n, e) => n + e.uncompressedSize, 0) > MAX_ZIP) throw new UserError('الملف كبير جدًا. فكّه بنفسك، واختر المجلد.')
    let total = 0
    for (const e of entries) {
      // رابط داخل الملف المضغوط: نتجاوزه.
      if (((e.externalFileAttributes >>> 16) & 0o170000) === 0o120000) continue
      const to = join(temp, ...e.fileName.split('/').map((s) => s.replace(/[<>:"|?*]/g, '-')))
      if (!to.startsWith(temp + sep)) continue
      mkdirSync(dirname(to), { recursive: true })
      const from = await entryStream(zip, e)
      from.on('data', (c: Buffer) => {
        if ((total += c.length) > MAX_ZIP) from.destroy(new UserError('الملف كبير جدًا.'))
      })
      await pipeline(from, createWriteStream(to))
    }
    return temp
  } catch (e) {
    rmSync(temp, { recursive: true, force: true })
    throw e instanceof UserError ? e : new UserError('الملف المضغوط فيه مشكلة، وما انفتح كامل.')
  } finally {
    zip.close()
  }
}

/** ملف مضغوط فيه مجلد واحد: هو المقصود. */
function only(dir: string): string {
  const list = existsSync(dir) ? readdirSync(dir, { withFileTypes: true }).filter((e) => e.name !== '__MACOSX') : []
  return list.length === 1 && list[0].isDirectory() && !/^(\.claude|\.claude-plugin|skills|commands|agents|projects|plugins)$/.test(list[0].name) ? join(dir, list[0].name) : dir
}

function single(path: string): FolderFound {
  if (/\.json$/i.test(path)) {
    const { local, web } = serversIn(readJson(path))
    return { ...EMPTY, servers: local, web }
  }
  if (/\.jsonl$/i.test(path)) return { ...EMPTY, chats: [path] }
  if (basename(path) === 'SKILL.md') return readFolder(dirname(path))
  if (!/\.md$/i.test(path)) return EMPTY
  const md = readFileSync(path, 'utf8')
  if (basename(path) === 'CLAUDE.md') return { ...EMPTY, instructions: md.trim() }
  const { meta } = frontmatter(md)
  const item: Item = { name: meta['name'] || basename(path).replace(/\.md$/i, ''), path, version: '', at: statSync(path).mtimeMs }
  return meta['name'] && meta['description'] && (meta['tools'] || meta['model']) ? { ...EMPTY, agents: [item] } : { ...EMPTY, commands: [item] }
}

const nothing = (f: FolderFound): boolean =>
  [f.plugins, f.skills, f.commands, f.agents, f.chats, f.memories, Object.keys(f.servers), f.web, f.closed].every((l) => l.length === 0) && !f.instructions

export async function scanClaude(from: 'here' | 'file' | 'folder', win: BrowserWindow): Promise<ClaudeFound | null> {
  if (from === 'here') return readClaude(claudeHome())
  const res = await dialog.showOpenDialog(win, {
    title: from === 'file' ? 'اختر ملف Claude' : 'اختر مجلد Claude، أو مجلد إضافة أو سكيل أو مشروع',
    properties: [from === 'file' ? 'openFile' : 'openDirectory', 'showHiddenFiles'],
    ...(from === 'file' ? { filters: [{ name: 'ملفات Claude', extensions: ['zip', 'skill', 'plugin', 'md', 'json', 'jsonl'] }] } : { defaultPath: homedir() })
  })
  return res.canceled || !res.filePaths[0] ? null : readClaude(res.filePaths[0])
}

/** يقرأ فقط. ما ينضاف شيء قبل addClaude. */
async function readClaude(path: string): Promise<ClaudeFound> {
  cancelClaude()
  if (!existsSync(path)) throw new UserError('ما لقيت هذا المسار.')
  let file: string | null = null
  let temp: string | null = null
  let f: FolderFound = EMPTY
  if (statSync(path).isDirectory()) f = readFolder(path)
  else if (/\.(zip|skill|plugin)$/i.test(path)) {
    const zip = await zipAt(path)
    const names = await zipEntries(zip)
      .then((l) => l.map((e) => e.fileName))
      .finally(() => zip.close())
    if (names.some((n) => /^([^/]+\/)?(conversations|projects)(-\d+)?\.json$/i.test(n))) file = path
    else f = readFolder(only((temp = await unzip(path))))
  } else if (/\.json$/i.test(path) && (await detect(path).catch(() => null))) file = path
  else f = single(path)

  // إضافة كلها hooks: ما فيها شيء يشتغل هنا، فما نعدّها.
  const hooksOnly = f.plugins.filter((p) => pluginFiles(p.path).length === 0 && Object.keys(pluginServers(p.path).local).length === 0)
  const hooks = f.plugins.some((p) => existsSync(join(p.path, 'hooks')))
  f = { ...f, plugins: f.plugins.filter((p) => !hooksOnly.includes(p)) }
  pending = { folder: file ? null : f, file, temp }
  if (!file && nothing(f) && !hooksOnly.length) {
    cancelClaude()
    throw new UserError('ما لقيت فيه شيء من Claude: لا إضافات، ولا سكيلز، ولا مشاريع. جرّب مجلد ‎.claude نفسه.')
  }
  const own = f.plugins.map((p) => pluginServers(p.path))
  const web = new Set([...f.web, ...own.flatMap((s) => s.web)])
  const left: string[] = []
  if (f.closed.length) left.push(`سكيلز جاهزة من Anthropic ورخصتها ما تسمح بالنسخ: ${f.closed.join('، ')}. تشتغل مع حساب Claude نفسه.`)
  if (web.size) left.push(`موصلات ويب: ${[...web].slice(0, 12).join('، ')}${web.size > 12 ? ' وغيرها' : ''}. هذي مربوطة بحسابك في Claude أو ChatGPT، وتجي منه.`)
  if (hooks || hooksOnly.length) left.push(`الـ hooks داخل الإضافات: برامج تشتغل لحالها داخل Claude Code فقط.${hooksOnly.length ? ` وهذي كلها كذا: ${hooksOnly.map((p) => p.name).join('، ')}.` : ''}`)
  return {
    from: path,
    plugins: f.plugins.map((p) => p.name),
    skills: [...f.skills, ...f.commands, ...f.agents].map((s) => s.name),
    servers: [...new Set([...Object.keys(f.servers), ...own.flatMap((s) => Object.keys(s.local))])],
    chats: f.chats.length,
    memories: f.memories.length,
    instructions: !!f.instructions,
    export: !!file,
    left
  }
}

function pluginServers(dir: string): { local: Record<string, LocalServer>; web: string[] } {
  const inline = readJson(join(dir, '.claude-plugin', 'plugin.json'))['mcpServers']
  const a = serversIn(readJson(join(dir, '.mcp.json')))
  const b = inline && typeof inline === 'object' ? serversIn({ mcpServers: inline }) : { local: {}, web: [] }
  return { local: { ...a.local, ...b.local }, web: [...a.web, ...b.web] }
}

function sizeOf(path: string, left = MAX_ITEM): number {
  const s = lstatSync(path)
  if (!s.isDirectory()) return s.isFile() ? s.size : 0
  let total = 0
  for (const e of readdirSync(path)) {
    total += sizeOf(join(path, e), left - total)
    if (total > left) break
  }
  return total
}

/** نسخ بدون روابط ولا سجل Git ولا ملفات أسرار. */
function copy(from: string, to: string): void {
  if (sizeOf(from) > MAX_ITEM) throw new UserError('أكبر من ٢٠٠ ميجا')
  cpSync(from, to, {
    recursive: true,
    filter: (src) => basename(src) !== '.git' && !lstatSync(src).isSymbolicLink() && !SECRET.test(src.replace(/\\/g, '/'))
  })
}

const fmt = new Intl.NumberFormat('ar-u-nu-arab')

export async function addClaude(parts: ClaudePart[]): Promise<string[]> {
  const p = pending
  if (!p) throw new UserError('اختر الملف من جديد.')
  pending = null
  const want = new Set(parts)
  const lines: string[] = []
  const failed: string[] = []
  const attempt = (name: string, fn: () => void): boolean => {
    try {
      fn()
      return true
    } catch (e) {
      if (!(e instanceof UserError)) console.error(`[claude ${name}]`, e)
      failed.push(`${name}${e instanceof UserError ? ` (${e.message})` : ''}`)
      return false
    }
  }
  try {
    if (p.file) return [describe(await importFile(p.file))]
    const f = p.folder ?? EMPTY
    const servers: Record<string, LocalServer> = { ...f.servers }
    let plugins = 0
    for (const x of want.has('skills') || want.has('servers') ? f.plugins : []) {
      const own = pluginServers(x.path).local
      // خادم الإضافة يشتغل من ملفاتها، فتنتسخ معه.
      if (!want.has('skills') && Object.keys(own).length === 0) continue
      const to = placeFor('plugin', x.name)
      if (!attempt(x.name, () => replaceWith(to, (temp) => copy(x.path, temp)))) continue
      plugins++
      const root = JSON.stringify(to).slice(1, -1)
      for (const [name, s] of Object.entries(own)) servers[name] ??= JSON.parse(JSON.stringify(s).replaceAll('${CLAUDE_PLUGIN_ROOT}', () => root)) as LocalServer
    }
    if (plugins) lines.push(`الإضافات: ${fmt.format(plugins)}، كل وحدة بالسكيلز والأوامر اللي فيها.`)
    if (want.has('skills')) {
      const add = (list: Item[], kind: 'skill' | 'command' | 'agent'): number =>
        list.filter((x) => attempt(x.name, () => replaceWith(placeFor(kind, x.name), (temp) => copy(x.path, temp)))).length
      const n = add(f.skills, 'skill') + add(f.commands, 'command') + add(f.agents, 'agent')
      if (n) lines.push(`سكيلز وأوامر لحالها: ${fmt.format(n)}.`)
    }
    if (want.has('servers') && Object.keys(servers).length > 0) {
      const { added, same } = addServers(servers)
      if (added) lines.push(`خوادم MCP: ${fmt.format(added)}، تلقاها تحت «إضافاتك» متوقفة لين تشغّلها أنت.`)
      if (same) lines.push(`خوادم MCP موجودة عندك من قبل: ${fmt.format(same)}.`)
    }
    if (want.has('memories')) {
      let n = 0
      // مجلدان لنفس المشروع: ذاكرتهما تنجمع، وما تمسح وحدة الثانية.
      const byProject = new Map<string, { name: string; content: string }[]>()
      for (const dir of f.memories) {
        const project = await projectOf(dirname(dir))
        byProject.set(project, [...(byProject.get(project) ?? []), ...markdownIn(dir, 0).map((m) => ({ name: basename(m), content: readFileSync(m, 'utf8') }))])
      }
      for (const [project, docs] of byProject) {
        const about = `What Claude Code remembers from the user's project «${project}»: facts, preferences and decisions. Read it before work related to them.`
        if (attempt(project, () => writeNotes(project, about, docs))) n++
      }
      if (n) lines.push(`ذاكرة المشاريع: ${fmt.format(n)}.`)
    }
    if (want.has('instructions') && f.instructions) {
      const now = getSettings().globalPrompt.trim()
      if (now.includes(f.instructions)) lines.push('تعليمات CLAUDE.md موجودة عندك من قبل.')
      else if (now.length + f.instructions.length > 19_000) failed.push('CLAUDE.md (أطول من حد التعليمات العامة)')
      else {
        setSetting('globalPrompt', `${now}\n\n${f.instructions}`.trim())
        lines.push('تعليمات CLAUDE.md انضافت للتعليمات الخفية العامة.')
      }
    }
    if (want.has('chats') && f.chats.length > 0) {
      const r = await importCodeChats(f.chats)
      const more = r.updated ? `، وتحدّثت ${fmt.format(r.updated)}` : ''
      lines.push(r.added + r.updated === 0 ? 'محادثات Claude Code: لا جديد فيها.' : `محادثات Claude Code: ${fmt.format(r.added)} جديدة${more} (${fmt.format(r.messages)} رسالة)، كل مشروع في مجموعته.`)
    }
    if (failed.length) lines.push(`ما انضاف: ${failed.join('، ')}.`)
    return lines.length ? lines : ['ما اخترت شيئًا ينضاف.']
  } finally {
    if (p.temp) rmSync(p.temp, { recursive: true, force: true })
  }
}

/** اسم مشروع Claude Code مكتوب داخل محادثاته. نكتفي بأصغرها. */
async function projectOf(dir: string): Promise<string> {
  const chats = readdirSync(dir)
    .filter((n) => n.endsWith('.jsonl'))
    .map((n) => join(dir, n))
    .sort((a, b) => statSync(a).size - statSync(b).size)
  for (const c of chats.slice(0, 5)) {
    const r = await readCodeChat(c).catch(() => null)
    if (r?.conv) return r.project
  }
  return basename(dir).split('-').filter(Boolean).pop() ?? 'Claude Code'
}

/** كل خادم في ملف لحاله، بنفس صيغة مجلد الإضافات. الموجود عندك ما يتغير. */
function addServers(servers: Record<string, LocalServer>): { added: number; same: number } {
  const have = new Set(listOwn().plugins.map((x) => x.id))
  let added = 0
  for (const [name, s] of Object.entries(servers)) {
    const file = join(makePluginsDir(), `${safeName(name)}.json`)
    if (have.has(name) || existsSync(file)) continue
    writeFileSync(file, JSON.stringify({ mcpServers: { [name]: s } }, null, 2))
    added++
  }
  return { added, same: Object.keys(servers).length - added }
}
