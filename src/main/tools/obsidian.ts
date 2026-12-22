import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { basename, dirname, join, relative, resolve, sep } from 'node:path'
import { UserError } from '../errors'
import { inside } from '../features'
import { testApiBase } from '../net'
import { addSection, BoardError, COLORS, describe, emptyBoard, type Color, type Note } from '../obsidian/board'
import { text, visible, type Input, type Tool } from './types'

// سبورات Obsidian: كل حساب يقدر يقرأها ويكتب فيها قسمًا جديدًا. ما يمسح ولا يغيّر شيء موجود، ونسخة قبل كل تعديل.

const EXT = '.excalidraw.md'

/** مخزن Obsidian المفتوح على هذا الجهاز. الاختبارات تعطي ملفها، وما تلمس مخزنك. */
export function vaultPath(): string | null {
  const conf = testApiBase ? process.env.JISR_TEST_OBSIDIAN : join(process.env.APPDATA ?? join(homedir(), 'AppData', 'Roaming'), 'obsidian', 'obsidian.json')
  if (!conf || !existsSync(conf)) return null
  try {
    const list = Object.values((JSON.parse(readFileSync(conf, 'utf8')) as { vaults?: Record<string, { path?: string; open?: boolean }> }).vaults ?? {})
    const ok = list.filter((v) => typeof v.path === 'string' && existsSync(v.path))
    const pick = ok.find((v) => v.open) ?? ok[0]
    return pick ? realpathSync.native(pick.path as string) : null
  } catch {
    return null
  }
}

const backupDir = (): string => join(homedir(), 'Jisr', 'board-backups')

function vault(): string {
  const v = vaultPath()
  if (!v) throw new UserError('Obsidian is not set up on this computer.')
  return v
}

/** مسار السبورة داخل المخزن. ما يطلع برا، وما يدخل إعدادات Obsidian. */
function boardPath(raw: string): { root: string; path: string; name: string } {
  const root = vault()
  let rel = raw.trim().replace(/\\/g, '/').replace(/^\/+/, '')
  if (!rel || /[\u0000-\u001F<>:"|?*]/.test(rel)) throw new UserError('Invalid board name.')
  rel = rel.replace(/\.md$/i, '').replace(/\.excalidraw$/i, '') + EXT
  if (/[\u200B-\u200F\u202A-\u202E\u2060-\u2069\uFEFF~]/.test(rel)) throw new UserError('Invalid board name.')
  const path = resolve(root, rel)
  const r = relative(root, path)
  if (!inside(root, path) || r.split(sep).some((p) => p.startsWith('.'))) throw new UserError('That board is outside the vault.')
  stillInside(root, path)
  return { root, path, name: r.split(sep).join('/').slice(0, -EXT.length) }
}

/**
 * المسار الحقيقي (بعد أي اختصار أو مجلد مربوط) لازم يكون داخل المخزن وبرا المجلدات المخفية.
 * للملف الجديد نفحص أقرب مجلد موجود فوقه. ينعاد قبل الكتابة نفسها.
 */
function stillInside(root: string, path: string): void {
  let probe = path
  while (!existsSync(probe)) {
    const up = dirname(probe)
    if (up === probe) break
    probe = up
  }
  const real = realpathSync.native(probe)
  const r = relative(root, real)
  if (!inside(root, real) || r.split(sep).some((p) => p.startsWith('.'))) throw new UserError('That board is outside the vault.')
}

function listBoards(root: string): { name: string; size: number; at: number }[] {
  const out: { name: string; size: number; at: number }[] = []
  const walk = (dir: string, depth: number): void => {
    if (depth > 6 || out.length >= 300) return
    for (const d of readdirSync(dir, { withFileTypes: true })) {
      if (d.name.startsWith('.')) continue
      const p = join(dir, d.name)
      if (d.isDirectory()) walk(p, depth + 1)
      else if (d.name.endsWith(EXT)) {
        const s = statSync(p)
        out.push({ name: relative(root, p).split(sep).join('/').slice(0, -EXT.length), size: s.size, at: s.mtimeMs })
      }
    }
  }
  walk(root, 0)
  return out.sort((a, b) => b.at - a.at)
}

const boardField = { type: 'string', description: "The board's path inside the vault without .excalidraw.md, as board_list shows it, e.g. 'مشاريع/جسر/سبورة جسر'." }

function notesOf(i: Input): Note[] {
  const raw = i['notes'] as unknown[]
  if (raw.length === 0 || raw.length > 40) throw new UserError('Give 1 to 40 notes.')
  return raw.map((n, k) => {
    if (!n || typeof n !== 'object' || Array.isArray(n)) throw new UserError(`Note ${k} must be an object.`)
    const o = n as Record<string, unknown>
    const note: Note = { text: text(o['text']).slice(0, 1200), title: text(o['title']).slice(0, 120) || undefined }
    const c = text(o['color'])
    if (c) {
      if (!(c in COLORS)) throw new UserError(`Note ${k}: color must be one of ${Object.keys(COLORS).join(', ')}.`)
      note.color = c as Color
    }
    if (!note.text.trim() && !note.title?.trim()) throw new UserError(`Note ${k} is empty.`)
    return note
  })
}

function linksOf(i: Input, count: number): [number, number][] {
  const raw = (i['links'] as unknown[] | undefined) ?? []
  return raw.slice(0, 80).map((l, k) => {
    if (!Array.isArray(l) || l.length !== 2 || !l.every((n) => Number.isInteger(n) && n >= 0 && n < count)) throw new UserError(`Link ${k} must be [from, to], note numbers starting at 0.`)
    return [l[0], l[1]] as [number, number]
  })
}

function backup(path: string): void {
  const dir = backupDir()
  mkdirSync(dir, { recursive: true })
  const stamp = new Date().toISOString().replace(/[:.]/g, '-')
  copyFileSync(path, join(dir, `${stamp} ${basename(path)}`))
  // نخلي آخر 50 نسخة بس.
  const all = readdirSync(dir).sort()
  for (const old of all.slice(0, Math.max(0, all.length - 50))) {
    try {
      rmSync(join(dir, old), { force: true })
    } catch {
      /* نسخة قديمة مقفولة: نتركها للمرة الجاية */
    }
  }
}

export const boardTools: Tool[] = [
  {
    name: 'board_list',
    description: "List the user's Obsidian whiteboards (Excalidraw boards in their vault), newest first. Use it before writing to a board, when the user mentions the board (السبورة) in Obsidian.",
    schema: { type: 'object', properties: {} },
    prepare: () => ({
      run: async () => {
        const root = vault()
        const list = listBoards(root)
        if (list.length === 0) return 'No boards yet. board_add with a new name creates one.'
        return list.map((b) => `${b.name}  (${Math.round(b.size / 1024)} KB, ${new Date(b.at).toISOString().slice(0, 16).replace('T', ' ')})`).join('\n')
      }
    })
  },
  {
    name: 'board_read',
    description: 'Read the text written on one Obsidian board, with its element count and size.',
    schema: { type: 'object', properties: { board: boardField }, required: ['board'] },
    detail: (i) => text(i['board']),
    prepare: (i) => {
      const { path, name } = boardPath(text(i['board']))
      if (!existsSync(path)) throw new UserError('No board with that name. Use board_list.')
      return {
        consent: 'ask',
        preview: `يقرأ سبورة «${visible(name)}»`,
        run: async () => {
          try {
            return describe(readFileSync(path, 'utf8'))
          } catch (e) {
            if (e instanceof BoardError) throw new UserError(e.message)
            throw e
          }
        }
      }
    }
  },
  {
    name: 'board_add',
    description:
      "Add a section of note cards to an Obsidian board, below what is already there, laid out right to left. Creates the board if it does not exist. It never changes or deletes anything already on the board. Write in the user's language, short notes, one idea per card. The user approves it first.",
    schema: {
      type: 'object',
      properties: {
        board: boardField,
        heading: { type: 'string', description: 'A title for this section.' },
        notes: {
          type: 'array',
          description: 'The cards, in reading order.',
          items: {
            type: 'object',
            properties: {
              title: { type: 'string' },
              text: { type: 'string' },
              color: { type: 'string', enum: Object.keys(COLORS) }
            },
            required: ['text']
          }
        },
        links: { type: 'array', description: 'Optional arrows between cards: [from, to], card numbers starting at 0.', items: { type: 'array', items: { type: 'integer' } } }
      },
      required: ['board', 'notes']
    },
    detail: (i) => text(i['board']),
    prepare: (i) => {
      const { root, path, name } = boardPath(text(i['board']))
      const notes = notesOf(i)
      const links = linksOf(i, notes.length)
      const heading = text(i['heading']).slice(0, 200)
      const before = existsSync(path) ? readFileSync(path, 'utf8') : null
      let next: string
      try {
        next = addSection(before ?? emptyBoard(), { heading, notes, links }).md
      } catch (e) {
        if (e instanceof BoardError) throw new UserError(e.message)
        throw e
      }
      const lines = notes.map((n, k) => `${k + 1}. ${n.title ? `${n.title}: ` : ''}${n.text}`).join('\n')
      return {
        consent: 'ask',
        preview: visible(`${before === null ? 'سبورة جديدة' : 'يضيف تحت اللي في'} «${name}»\n${heading ? `العنوان: ${heading}\n` : ''}\n${lines}`),
        run: async () => {
          // ممكن Muse أو أنت عدّلتوا السبورة وأنت تقرأ الطلب: ما نكتب فوق شغل غيرنا.
          stillInside(root, path)
          const now = existsSync(path) ? readFileSync(path, 'utf8') : null
          if (now !== before) throw new UserError('The board changed since this was prepared (someone else edited it). Read it again and retry.')
          if (now !== null) backup(path)
          else mkdirSync(dirname(path), { recursive: true })
          writeFileSync(path, next, 'utf8')
          return `Added ${notes.length} cards to «${name}». The user can open it in Obsidian.`
        }
      }
    }
  }
]
