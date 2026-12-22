import { existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { basename, dirname, extname, join, relative, resolve } from 'node:path'
import type { Pack } from '../shared/types'
import { frontmatter, markdownIn, readJson } from './claudeFolder'
import { UserError } from './errors'
import { claudeDir, inside } from './features'
import { getMeta, setMeta } from './repo'
import { text, type Tool } from './tools/types'

// مكتبتك من Claude في ‎~/Jisr/claude: إضافات وسكيلز وأوامر ووكلاء وملاحظات مشاريع، بنفس ترتيب مجلد Claude.
// كلها تعليمات مكتوبة يقرأها أي حساب وقت الحاجة. ما يشتغل منها برنامج إلا عن طريق الطرفية وبموافقتك.

interface Skill {
  /** كما تكتبه بعد «/» */
  name: string
  description: string
  file: string
  /** الملفات اللي يقدر يقرأها معه. */
  dir: string | null
  /** مجلد الإضافة كاملة، إذا كان من إضافة. */
  root: string
  hidden: boolean
}

type Kind = Pack['kind']
// اللي سويته أنت أول: إذا تشابه اسمه مع شيء من إضافة، الاسم القصير لك.
const FOLDERS: [Kind, string][] = [
  ['skill', 'skills'],
  ['command', 'commands'],
  ['agent', 'agents'],
  ['plugin', 'plugins'],
  ['notes', 'notes']
]
const FOLDER = Object.fromEntries(FOLDERS) as Record<Kind, string>
const MAX_TEXT = 60_000
/** حد لطول قائمة السكيلز، لأنها تنرسل مع كل رسالة. */
const LIST_BUDGET = 9_000

/** اسم ملف سليم في ويندوز، بدون أي مسار. */
export function safeName(raw: string): string {
  const s = raw.replace(/[^\p{L}\p{N}._ -]+/gu, '-').replace(/^[.\s-]+|[.\s-]+$/g, '').slice(0, 60).trim()
  return !s || /^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i.test(s) ? `_${s}` : s
}

const isFile = (kind: Kind): boolean => kind === 'command' || kind === 'agent'
export const placeFor = (kind: Kind, name: string): string => join(claudeDir(), FOLDER[kind], safeName(name) + (isFile(kind) ? '.md' : ''))

const stopped = (): string[] => {
  try {
    return JSON.parse(getMeta('claudeOff') ?? '[]') as string[]
  } catch {
    return []
  }
}

/** كل SKILL.md داخل إضافة، في أي مكان منها. */
function skillFiles(dir: string, depth: number): string[] {
  if (existsSync(join(dir, 'SKILL.md'))) return [join(dir, 'SKILL.md')]
  if (depth === 0) return []
  return readdirSync(dir, { withFileTypes: true })
    .filter((e) => e.isDirectory() && !e.name.startsWith('.') && e.name !== 'node_modules')
    .flatMap((e) => skillFiles(join(dir, e.name), depth - 1))
}

/** كل تعليمات الإضافة: سكيلزها وأوامرها ووكلاؤها. */
export const pluginFiles = (dir: string): string[] => [...skillFiles(dir, 5), ...['commands', 'agents'].flatMap((d) => markdownIn(join(dir, d)))]

interface Library {
  at: number
  packs: { pack: Pack; path: string }[]
  skills: Skill[]
}
let cache: Library | null = null
export const forgetLibrary = (): void => void (cache = null)

function library(): Library {
  if (cache && Date.now() - cache.at < 30_000) return cache
  const packs: Library['packs'] = []
  const skills: Skill[] = []
  const off = new Set(stopped())
  const taken = new Set<string>()
  for (const [kind, folder] of FOLDERS) {
    const base = join(claudeDir(), folder)
    if (!existsSync(base)) continue
    for (const e of readdirSync(base, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
      if (e.name.startsWith('.') || (isFile(kind) ? !e.isFile() || extname(e.name) !== '.md' : !e.isDirectory())) continue
      const path = join(base, e.name)
      const id = `${kind}:${e.name}`
      const title = kind === 'plugin' ? String(readJson(join(path, '.claude-plugin', 'plugin.json'))['name'] || e.name) : basename(e.name, '.md')
      const pack: Pack = { id, name: title, kind, skills: [], on: !off.has(id) }
      const files = isFile(kind) ? [path] : kind === 'plugin' ? pluginFiles(path) : skillFiles(path, 0)
      for (const file of files) {
        let md = ''
        try {
          md = readFileSync(file, 'utf8')
        } catch {
          continue
        }
        const { meta, body } = frontmatter(md)
        const own = basename(file) === 'SKILL.md'
        const short = (meta['name'] || (own ? basename(dirname(file)) : basename(file, '.md'))).replace(/[\s/]+/g, '-').slice(0, 60)
        // نفس الاسم في مكانين: الثاني يطلع باسم إضافته قبله.
        const name = taken.has(short) ? `${safeName(title).replace(/\s+/g, '-')}:${short}` : short
        if (taken.has(name)) continue
        taken.add(name)
        pack.skills.push(name)
        if (!pack.on) continue
        skills.push({
          name,
          description: (meta['description'] || body.trim().split('\n')[0].replace(/^#+\s*/, '')).slice(0, 1_000),
          file,
          dir: own ? dirname(file) : kind === 'plugin' ? path : null,
          root: kind === 'plugin' ? path : own ? dirname(file) : base,
          hidden: meta['disable-model-invocation'] === 'true'
        })
      }
      packs.push({ pack, path })
    }
  }
  cache = { at: Date.now(), packs, skills }
  return cache
}

export const listPacks = (): Pack[] => library().packs.map((p) => p.pack)

export function setPack(id: string, on: boolean): void {
  if (!library().packs.some((p) => p.pack.id === id)) throw new UserError('ما عاد هذا موجود.')
  setMeta('claudeOff', JSON.stringify([...stopped().filter((x) => x !== id), ...(on ? [] : [id])]))
  forgetLibrary()
}

export function removePack(id: string): void {
  const p = library().packs.find((x) => x.pack.id === id)
  if (!p) return
  remove(p.path)
  setMeta('claudeOff', JSON.stringify(stopped().filter((x) => x !== id)))
  forgetLibrary()
}

/** حذف يتحمل Windows: مضاد الفيروسات أو الفهرسة يمسك المجلد لحظات. */
const remove = (path: string): void => rmSync(path, { recursive: true, force: true, maxRetries: 8, retryDelay: 120 })

function renameRetry(from: string, to: string): void {
  for (let i = 0; ; i++) {
    try {
      renameSync(from, to)
      return
    } catch (e) {
      const code = (e as NodeJS.ErrnoException).code
      if (i >= 8 || (code !== 'EPERM' && code !== 'EBUSY' && code !== 'EACCES')) throw e
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 120)
    }
  }
}

/** يبدّل القديم بالجديد دفعة وحدة: إذا فشل النسخ يبقى القديم كما هو. */
export function replaceWith(target: string, write: (temp: string) => void): void {
  const temp = join(dirname(target), `.new-${process.pid}-${basename(target)}`)
  mkdirSync(dirname(target), { recursive: true })
  remove(temp)
  try {
    write(temp)
    remove(target)
    renameRetry(temp, target)
  } finally {
    remove(temp)
    forgetLibrary()
  }
}

/** ملاحظات مشروع: فهرس، وملفاته جنبه. */
export function writeNotes(project: string, description: string, docs: { name: string; content: string }[]): void {
  replaceWith(placeFor('notes', project), (temp) => {
    mkdirSync(temp, { recursive: true })
    const names = new Set<string>(['skill.md'])
    const index: string[] = []
    let first = ''
    for (const d of docs) {
      if (d.name === 'MEMORY.md') {
        first = `${first}\n\n${d.content}`
        continue
      }
      const ext = extname(d.name)
      const stem = safeName(d.name.slice(0, d.name.length - ext.length))
      const dot = /^\.[a-z0-9]{1,8}$/i.test(ext) ? ext : '.md'
      let name = `${stem}${dot}`
      for (let n = 2; names.has(name.toLowerCase()); n++) name = `${stem}-${n}${dot}`
      names.add(name.toLowerCase())
      writeFileSync(join(temp, name), d.content)
      index.push(`- ${name}`)
    }
    const title = `notes-${safeName(project).replace(/\s+/g, '-')}`
    const about = description.replace(/\s+/g, ' ')
    writeFileSync(join(temp, 'SKILL.md'), `---\nname: ${title}\ndescription: ${about}\n---\n${first ? `${first.trim()}\n\n` : ''}Files:\n${index.join('\n')}\n`)
  })
}

function filesOf(dir: string): string[] {
  const out: string[] = []
  const walk = (d: string, depth: number): void => {
    for (const e of readdirSync(d, { withFileTypes: true })) {
      if (out.length >= 80 || e.name.startsWith('.') || e.name === 'node_modules') continue
      if (e.isDirectory() && depth > 0) walk(join(d, e.name), depth - 1)
      else if (e.isFile() && e.name !== 'SKILL.md') out.push(relative(dir, join(d, e.name)).replace(/\\/g, '/'))
    }
  }
  walk(dir, 4)
  return out
}

function open(s: Skill, args?: string): string {
  let body = frontmatter(readFileSync(s.file, 'utf8')).body.trim().replaceAll('${CLAUDE_PLUGIN_ROOT}', s.root).replaceAll('${CLAUDE_SKILL_DIR}', s.dir ?? s.root)
  if (args !== undefined) body = body.replaceAll('$ARGUMENTS', () => args || '(nothing)')
  if (body.length > MAX_TEXT) body = `${body.slice(0, MAX_TEXT)}\n[cut]`
  const files = s.dir && basename(s.file) === 'SKILL.md' ? filesOf(s.dir) : []
  return [
    body,
    files.length ? `Files that come with it, in ${s.dir} (read one with use_skill and "file"):\n${files.join('\n')}` : '',
    'This was written for Claude Code. If it names a tool you do not have, use the closest one you do have, or tell the user what you could not do.'
  ]
    .filter(Boolean)
    .join('\n\n')
}

/** «/اسم السكيل …»: تعليماته تدخل هذا الرد مباشرة. */
export function skillPrompt(name: string, args: string): string | undefined {
  const s = library().skills.find((x) => x.name.toLowerCase() === name.toLowerCase())
  if (!s) return undefined
  try {
    return `The user asked for «/${s.name}». Follow these instructions:\n\n${open(s, args)}`
  } catch {
    return undefined
  }
}

/** أداة وحدة لكل السكيلز: الأسماء في وصفها، والنص ينقرأ وقت الحاجة. */
export function skillTools(): Tool[] {
  const skills = library().skills.filter((s) => !s.hidden)
  if (skills.length === 0) return []
  const each = Math.min(220, Math.floor(LIST_BUDGET / skills.length) - 30)
  const line = (s: Skill): string => {
    const d = s.description.replace(/\s+/g, ' ')
    return each < 20 || !d ? `- ${s.name}` : `- ${s.name}: ${d.length > each ? `${d.slice(0, each)}…` : d}`
  }
  return [
    {
      name: 'use_skill',
      description: `The user's own library of skills, commands, agents and project notes from Claude. When one matches the task, read it first and follow it. "file" reads a file that comes with it.\n${skills.map(line).join('\n')}`,
      schema: {
        type: 'object',
        properties: { name: { type: 'string' }, file: { type: 'string', description: 'Optional: a file path listed by the skill.' } },
        required: ['name']
      },
      detail: (i) => [text(i['name']), text(i['file'])].filter(Boolean).join(' / '),
      prepare: (i) => ({
        run: async () => {
          const s = library().skills.find((x) => x.name === i['name'])
          if (!s) throw new UserError('No skill with that name. Use a name from the list.')
          const file = text(i['file'])
          if (!file) return open(s)
          const path = s.dir ? resolve(s.dir, file) : ''
          if (!s.dir || !inside(s.dir, path) || !existsSync(path) || !inside(realpathSync.native(s.dir), realpathSync.native(path))) throw new UserError('This skill has no such file.')
          if (!statSync(path).isFile() || statSync(path).size > 5_000_000) throw new UserError('That is not a readable text file.')
          const raw = readFileSync(path)
          if (raw.includes(0)) throw new UserError(`That is not a text file. It is at ${path}.`)
          const t = raw.toString('utf8')
          return t.length > MAX_TEXT ? `${t.slice(0, MAX_TEXT)}\n[cut: ${t.length} characters in total]` : t
        }
      })
    }
  ]
}
