import { app } from 'electron'
import { existsSync, realpathSync } from 'node:fs'
import { copyFile, mkdir, open, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { basename, dirname, isAbsolute, join, normalize, relative, resolve, sep } from 'node:path'
import { UserError } from '../errors'
import { folders, inside, offLimits } from '../features'
import { text, visible, type Input, type Tool } from './types'

// ملفاتك: داخل المجلدات اللي سمحت بها فقط. القراءة بدون سؤال، والكتابة بعد موافقتك وأنت تشوف الفرق.

const WIN = process.platform === 'win32'
const SKIP = new Set(['node_modules', '.git', 'dist', 'out', 'build', '.next', '.venv', 'venv', '__pycache__', '.gradle', '.idea'])
const MAX_FILE = 5_000_000
const MAX_OUT = 60_000

/** ملفات فيها أسرار غالبًا: قراءتها تحتاج موافقتك كل مرة، والبحث يتخطاها. */
export const secret = (path: string): boolean =>
  /(^|[\\/])(\.env(\.(?!example|sample|template)[^\\/]*)?|\.npmrc|\.netrc|\.pypirc|\.git-credentials|id_(rsa|dsa|ecdsa|ed25519)|credentials(\.json)?|secrets?\.(json|ya?ml|toml)|[^\\/]+\.(pem|key|pfx|p12|jks|keystore|kdbx))$/i.test(path)

/** يحوّل مسار النموذج لمسار حقيقي داخل مجلد مسموح، أو يرفض. الروابط تُتبع قبل الحكم. */
export function locate(raw: string): string {
  const p = raw.trim()
  const roots = folders()
  if (roots.length === 0) throw new UserError('No folder is allowed yet. The user can add one in Jisr settings.')
  // eslint-disable-next-line no-control-regex
  if (/[\u0000-\u001F]/.test(p)) throw new UserError('Invalid path.')
  // مسارات الشبكة والأجهزة، والأسماء الملتفة على ويندوز (ملف:مخفي، أو نقطة ومسافة في الآخر).
  if (WIN && (/^[\\/]{2}/.test(p) || p.replace(/^[a-z]:/i, '').includes(':') || p.split(/[\\/]/).some((s) => /[^.][. ]+$/.test(s)))) {
    throw new UserError('Invalid path.')
  }
  let path: string
  if (isAbsolute(p)) path = normalize(p)
  else {
    const options = roots.map((r) => resolve(r, p))
    // «اسم المجلد/ملف»: النموذج يشوف المجلد باسمه.
    const [first, ...rest] = p.split(/[\\/]/)
    for (const r of roots) if (basename(r).toLowerCase() === first.toLowerCase()) options.push(resolve(r, ...rest))
    path = options.find((o) => existsSync(o)) ?? options[0]
  }
  let head = path
  const tail: string[] = []
  while (!existsSync(head) && dirname(head) !== head) {
    tail.unshift(basename(head))
    head = dirname(head)
  }
  const real = join(realpathSync.native(head), ...tail)
  if (!roots.some((r) => inside(realpathSync.native(r), real)) || offLimits(real)) {
    throw new UserError('This path is outside the folders the user allowed.')
  }
  return real
}

/** اسم الملف كما يظهر: «المجلد/الباقي». */
export function shown(path: string): string {
  const root = folders().find((r) => inside(realpathSync.native(r), path))
  return root ? [basename(root), relative(realpathSync.native(root), path)].filter(Boolean).join('/').split(sep).join('/') : path
}

async function load(path: string): Promise<{ body: string; exact: boolean }> {
  const s = await stat(path).catch(() => null)
  if (!s) throw new UserError('File not found.')
  if (!s.isFile()) throw new UserError('This is not a file. Use list_files for folders.')
  if (s.size > MAX_FILE) throw new UserError('This file is larger than 5 MB.')
  const buf = await readFile(path)
  if (buf.includes(0)) throw new UserError('This is a binary file.')
  try {
    return { body: new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(buf), exact: true }
  } catch {
    return { body: buf.toString('latin1'), exact: false }
  }
}

/** الفرق كما تراه قبل الموافقة: ما قبله وبعده سطرين، والمحذوف بـ - والمضاف بـ +. */
export function diff(before: string, after: string): string {
  const a = before.split(/\r?\n/)
  const b = after.split(/\r?\n/)
  let top = 0
  while (top < a.length && top < b.length && a[top] === b[top]) top++
  let end = 0
  while (end < a.length - top && end < b.length - top && a[a.length - 1 - end] === b[b.length - 1 - end]) end++
  const around = (from: number, to: number): string[] => a.slice(Math.max(0, from), to).map((l) => `  ${l}`)
  return [
    `@@ السطر ${top + 1} @@`,
    ...around(top - 2, top),
    ...a.slice(top, a.length - end).map((l) => `- ${l}`),
    ...b.slice(top, b.length - end).map((l) => `+ ${l}`),
    ...around(a.length - end, a.length - end + 2)
  ].join('\n')
}

const backups = (): string => join(app.getPath('userData'), 'file-backups')

/** نسخة من الملف قبل ما يتغير، وتبقى آخر ٢٠٠ نسخة. */
export async function backup(path: string): Promise<void> {
  await mkdir(backups(), { recursive: true })
  await copyFile(path, join(backups(), `${Date.now()}-${String(count++ % 1000).padStart(3, '0')}-${basename(path)}`))
  const old = (await readdir(backups(), { withFileTypes: true })).filter((f) => f.isFile()).map((f) => f.name).sort().slice(0, -200)
  for (const f of old) await rm(join(backups(), f), { force: true })
}
let count = 0

/** استبدال مجلد كامل: نسخه في مجلد لحالها بنفس ترتيبها، فما تطرد نسخ تعديلاتك. تبقى آخر خمس مرات. */
export async function backupSet(root: string): Promise<(path: string) => Promise<void>> {
  const sets = join(backups(), 'sets')
  const here = join(sets, String(Date.now()))
  await mkdir(here, { recursive: true })
  for (const f of (await readdir(sets)).sort().slice(0, -5)) await rm(join(sets, f), { recursive: true, force: true })
  return async (path) => {
    const to = join(here, relative(root, path))
    await mkdir(dirname(to), { recursive: true })
    await copyFile(path, to)
  }
}

export function writable(raw: string): string {
  const path = locate(raw)
  if (path.split(sep).some((s) => s.toLowerCase() === '.git')) throw new UserError('Files inside .git cannot be edited. Use git commands instead.')
  return path
}

async function save(path: string, body: string, was: string | null): Promise<void> {
  // تغيّر الملف وأنت تقرأ الموافقة؟ ما نكتب فوقه.
  if (writable(path) !== path) throw new UserError('The path changed. Try again.')
  if (was === null) {
    await mkdir(dirname(path), { recursive: true })
    const f = await open(path, 'wx').catch(() => {
      throw new UserError('The file was created by something else meanwhile. Read it first.')
    })
    await f.writeFile(body, 'utf8')
    await f.close()
    return
  }
  if ((await load(path)).body !== was) throw new UserError('The file changed meanwhile. Read it again.')
  await backup(path)
  await writeFile(path, body, 'utf8')
}

async function* walk(root: string, depth: number, signal: AbortSignal): AsyncGenerator<{ path: string; dir: boolean }> {
  const items = await readdir(root, { withFileTypes: true }).catch(() => [])
  items.sort((x, y) => Number(x.isDirectory()) - Number(y.isDirectory()) || x.name.localeCompare(y.name))
  for (const d of items) {
    if (signal.aborted) return
    const path = join(root, d.name)
    // الروابط ما ندخلها: ممكن تطلع برا المجلد المسموح.
    if (d.isSymbolicLink() || offLimits(path)) continue
    yield { path, dir: d.isDirectory() }
    if (d.isDirectory() && depth > 1 && !SKIP.has(d.name)) yield* walk(path, depth - 1, signal)
  }
}

const str = (description: string): object => ({ type: 'string', description })
const int = (description: string): object => ({ type: 'integer', description })
const detail = (i: Input): string => text(i['path'])

export const fileTools: Tool[] = [
  {
    name: 'list_files',
    description: 'List files in a folder the user allowed. Without a path, lists the allowed folders themselves. Start here before reading files.',
    schema: { type: 'object', properties: { path: str('Folder path.'), depth: int('How many levels to list, 1 to 5. Default 2.') } },
    detail,
    prepare: (i, ctx) => ({
      run: async () => {
        if (!text(i['path'])) return `Allowed folders:\n${folders().join('\n')}`
        const root = locate(text(i['path']))
        if (!(await stat(root).catch(() => null))?.isDirectory()) throw new UserError('Folder not found.')
        const out: string[] = []
        for await (const f of walk(root, Math.min(5, Math.max(1, Number(i['depth'] ?? 2))), ctx.signal)) {
          out.push(`${relative(root, f.path).split(sep).join('/')}${f.dir ? '/' : ''}`)
          if (out.length >= 600) return `${root}\n${out.join('\n')}\n… (more files not shown; list a subfolder)`
        }
        return `${root}\n${out.join('\n') || '(empty)'}`
      }
    })
  },
  {
    name: 'read_file',
    description: 'Read a text file inside the allowed folders. Returns the exact text, without line numbers.',
    schema: {
      type: 'object',
      properties: { path: str('File path.'), from_line: int('First line to read, starting at 1.'), lines: int('How many lines to read.') },
      required: ['path']
    },
    detail,
    prepare: (i) => {
      const path = locate(text(i['path']))
      return {
        consent: secret(path) ? 'each' : undefined,
        preview: `${shown(path)}\n\nهذا الملف غالبًا فيه أسرار (كلمات مرور أو مفاتيح)، ومحتواه بيروح للحساب.`,
        run: async () => {
          const { body, exact } = await load(locate(path))
          const all = body.split('\n')
          const from = Math.max(1, Number(i['from_line'] ?? 1))
          const part = all.slice(from - 1, i['lines'] ? from - 1 + Math.max(1, Number(i['lines'])) : undefined).join('\n')
          const cut = part.length > MAX_OUT ? `${part.slice(0, MAX_OUT)}\n… (truncated; use from_line and lines)` : part
          const warn = exact ? '' : ' — not UTF-8, some characters may look wrong'
          return `${shown(path)} (${all.length} lines, from line ${from})${warn}\n\n${cut}`
        }
      }
    }
  },
  {
    name: 'search_files',
    description: 'Find text in files inside the allowed folders (case-insensitive, plain text, not a regular expression).',
    schema: { type: 'object', properties: { query: str('Text to find.'), path: str('Folder to search. Default: all allowed folders.') }, required: ['query'] },
    detail: (i) => text(i['query']),
    prepare: (i, ctx) => ({
      run: async () => {
        const q = text(i['query']).toLowerCase()
        if (!q.trim()) throw new UserError('Empty query.')
        const roots = text(i['path']) ? [locate(text(i['path']))] : folders().map((f) => realpathSync.native(f))
        const hits: string[] = []
        let seen = 0
        for (const root of roots) {
          for await (const f of walk(root, 12, ctx.signal)) {
            if (f.dir || secret(f.path)) continue
            if (++seen > 15_000 || hits.length >= 200) return `${hits.join('\n')}\n… (stopped here; narrow the search)`
            const s = await stat(f.path).catch(() => null)
            if (!s || s.size > 1_000_000) continue
            const buf = await readFile(f.path).catch(() => null)
            if (!buf || buf.includes(0)) continue
            buf
              .toString('utf8')
              .split(/\r?\n/)
              .forEach((l, n) => {
                if (hits.length < 200 && l.toLowerCase().includes(q)) hits.push(`${shown(f.path)}:${n + 1}: ${l.trim().slice(0, 240)}`)
              })
          }
        }
        return hits.join('\n') || 'No matches.'
      }
    })
  },
  {
    name: 'write_file',
    description: 'Create a file, or replace a whole file, inside the allowed folders. The user may have to approve it. For small changes to an existing file use edit_file.',
    schema: { type: 'object', properties: { path: str('File path.'), content: str('The full new content.') }, required: ['path', 'content'] },
    detail,
    prepare: async (i) => {
      const path = writable(text(i['path']))
      const body = text(i['content'])
      if (body.length > MAX_FILE) throw new UserError('Content is too large.')
      const old = existsSync(path) ? await load(path) : null
      if (old && !old.exact) throw new UserError('This file is not UTF-8, so it cannot be edited safely.')
      return {
        consent: 'ask',
        grant: { kind: 'edit', at: path },
        preview: `${path}\n${old ? 'يستبدل ملفًا موجودًا' : 'ملف جديد'}\n\n${visible(old ? diff(old.body, body) : body)}`,
        run: async () => {
          await save(path, body, old?.body ?? null)
          return `Saved ${shown(path)}.`
        }
      }
    }
  },
  {
    name: 'edit_file',
    description: 'Replace one exact piece of text in an existing file inside the allowed folders. old_text must match the file exactly and appear once. The user may have to approve it.',
    schema: {
      type: 'object',
      properties: { path: str('File path.'), old_text: str('Exact text to replace. Include enough lines to make it unique.'), new_text: str('The replacement.') },
      required: ['path', 'old_text', 'new_text']
    },
    detail,
    prepare: async (i) => {
      const path = writable(text(i['path']))
      const { body, exact } = await load(path)
      if (!exact) throw new UserError('This file is not UTF-8, so it cannot be edited safely.')
      let from = text(i['old_text'])
      let to = text(i['new_text'])
      if (!from) throw new UserError('old_text is empty.')
      // ملفات ويندوز نهايات أسطرها مختلفة، والنموذج يكتب العادية.
      if (body.includes('\r\n') && !from.includes('\r\n')) {
        from = from.replace(/\n/g, '\r\n')
        to = to.replace(/\r?\n/g, '\r\n')
      }
      const at = body.indexOf(from)
      if (at < 0) throw new UserError('old_text was not found in the file. Read the file again and copy the text exactly.')
      if (body.indexOf(from, at + 1) >= 0) throw new UserError('old_text appears more than once. Include more surrounding lines.')
      const next = body.slice(0, at) + to + body.slice(at + from.length)
      return {
        consent: 'ask',
        grant: { kind: 'edit', at: path },
        preview: `${path}\n\n${visible(diff(body, next))}`,
        run: async () => {
          await save(path, next, body)
          return `Edited ${shown(path)}.`
        }
      }
    }
  }
]
