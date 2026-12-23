import { existsSync, mkdirSync, realpathSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import type { ThreadWork, WorkLevel } from '../shared/types'
import { archivesOf } from './archives'
import { UserError } from './errors'
import { checkFolder, features, folders, inside } from './features'
import { getMeta, getProfile, getThread, setMeta } from './repo'
import { all, get, run } from './db'

// مجلد شغل لكل محادثة: الحسابات تبني فيه برنامجك على طول، بدون ربط ولا إعداد.
// ينشئه جسر أول ما يحتاجه حساب، داخل ‎~/Jisr/projects، وتقدر تختار مجلد مشروعك بداله.

interface Saved {
  folder?: string
  level?: WorkLevel
  off?: boolean
  next?: string | null
}
const LEVELS: WorkLevel[] = ['ask', 'edits', 'full']
const key = (threadId: string): string => `work:${threadId}`
export const projectsDir = (): string => join(homedir(), 'Jisr', 'projects')

function saved(threadId: string): Saved {
  try {
    return (JSON.parse(getMeta(key(threadId)) ?? '{}') as Saved) ?? {}
  } catch {
    return {}
  }
}

/** تغيّر المجلد أو الصلاحية: الجلسات المحفوظة تبدأ من جديد بالتعليمات الجديدة. */
function save(threadId: string, patch: Saved, fresh = true): void {
  if (!getThread(threadId)) throw new UserError('المحادثة غير موجودة.')
  setMeta(key(threadId), JSON.stringify({ ...saved(threadId), ...patch }))
  if (fresh) run('DELETE FROM plan_sessions WHERE thread_id = :threadId', { threadId })
}

export function forgetWork(threadId: string): void {
  run('DELETE FROM settings WHERE key = :key', { key: `meta:${key(threadId)}` })
}

/** الافتراضي للمحادثات الجديدة: اللي بدأت بعد ما اخترته بس، فما تتغير صلاحية محادثة قديمة من وراك. */
export function usualLevel(threadId?: string): WorkLevel {
  try {
    const { level, since } = JSON.parse(getMeta('workLevel') ?? '{}') as { level?: WorkLevel; since?: number }
    const born = threadId ? (get<{ created_at: number }>('SELECT created_at FROM threads WHERE id = :threadId', { threadId })?.created_at ?? 0) : Infinity
    if (level && LEVELS.includes(level) && since && born >= since) return level
  } catch {
    // قيمة قديمة أو تالفة: الافتراضي.
  }
  return 'edits'
}
/** المجلدات المحجوزة لمحادثات ثانية، حتى لو ما انعملت على القرص للحين. */
const reserved = (): Set<string> => {
  const out = new Set<string>()
  for (const r of all<{ value: string }>("SELECT value FROM settings WHERE key LIKE 'meta:work:%'", {})) {
    const folder = /"folder":("(?:[^"\\]|\\.)*")/.exec(r.value)?.[1]
    if (folder) out.add((JSON.parse(folder) as string).toLowerCase())
  }
  return out
}

/** اسم إنجليزي للمجلد: أدوات بناء كثيرة تتعثر في مسار عربي. */
function nameFor(threadId: string): string {
  const from = [archivesOf(threadId)[0]?.name.replace(/\.zip$/i, '') ?? '', (getThread(threadId)?.title ?? '').replace(/@\S+/g, ' ')]
  for (const s of from) {
    const words = clean(s)
    if (/[a-z]{3}/i.test(words)) return words
  }
  const d = new Date()
  const two = (n: number): string => String(n).padStart(2, '0')
  return `project-${two(d.getMonth() + 1)}${two(d.getDate())}-${two(d.getHours())}${two(d.getMinutes())}`
}
const clean = (s: string): string =>
  (s.match(/[A-Za-z0-9]+/g) ?? [])
    .join('-')
    .slice(0, 40)
    .replace(/^-+|-+$/g, '')

function free(name: string): string {
  // أسماء محجوزة في ويندوز.
  const base = /^(con|prn|aux|nul|com\d|lpt\d)$/i.test(name) ? `${name}-1` : name
  const taken = reserved()
  for (let n = 1; ; n++) {
    const path = join(projectsDir(), n === 1 ? base : `${base}-${n}`)
    if (!existsSync(path) && !taken.has(path.toLowerCase())) return path
  }
}

export function workOf(threadId: string): ThreadWork {
  const s = saved(threadId)
  const on = features()
  const next = s.next && getProfile(s.next) ? s.next : null
  const ready = !!s.folder && existsSync(s.folder)
  const mine = !s.folder || inside(projectsDir(), s.folder)
  return {
    folder: s.folder ?? null,
    ready,
    level: s.level ?? usualLevel(threadId),
    off: !!s.off || !(on.files || on.terminal),
    next,
    lost: !ready && !mine,
    shared: !ready && mine && folders().length > 0
  }
}

/** مجلد هذه المحادثة قبل ما يبدأ الرد. ما ينعمل على القرص إلا إذا استخدمه حساب. */
export function planWork(threadId: string): { folder: string; level: WorkLevel } | null {
  const w = getThread(threadId) ? workOf(threadId) : null
  if (!w || w.off) return null
  // lost: مجلد اخترته أنت وانحذف، ما ننشئ مكانه فاضيًا. shared: سمحت بمجلد من الإعدادات، يشتغل فيه.
  if (w.lost || w.shared) return null
  const folder = w.folder ?? free(nameFor(threadId))
  if (!w.folder) save(threadId, { folder, level: w.level }, false)
  return { folder, level: w.level }
}

/** يرجع true إذا أنشأه الآن. */
export function makeFolder(path: string): boolean {
  if (existsSync(path)) return false
  mkdirSync(path, { recursive: true })
  return true
}

/** هل المسار داخل مجلد شغل هذه المحادثة؟ */
export function inWork(threadId: string, path: string): boolean {
  const { folder, off } = workOf(threadId)
  return !off && !!folder && existsSync(folder) && inside(realpathSync.native(folder), path)
}

export function useFolder(threadId: string, path: string): void {
  save(threadId, { folder: checkFolder(path), off: false })
}
export function newFolder(threadId: string, name: string): void {
  const words = clean(name)
  if (!words) throw new UserError('اكتب اسمًا إنجليزيًا للمجلد، مثل my-app.')
  const folder = free(words)
  makeFolder(folder)
  save(threadId, { folder, off: false })
}
/** لهذه المحادثة بس. usual: طلبت إنه يصير لكل محادثة جديدة بعد الآن. */
export function setLevel(threadId: string, level: WorkLevel, usual = false): void {
  if (!LEVELS.includes(level)) throw new UserError('قيمة غير صالحة.')
  save(threadId, { level })
  if (usual) setMeta('workLevel', JSON.stringify({ level, since: Date.now() }))
}
export const setWorkOff = (threadId: string, off: boolean): void => save(threadId, { off })
export function setNext(threadId: string, profileId: string | null): void {
  if (profileId && !getProfile(profileId)) throw new UserError('الحساب غير موجود.')
  save(threadId, { next: profileId }, false)
}

const HOW: Record<WorkLevel, string> = {
  ask: 'The user approves each file change and each command.',
  edits: 'File changes in this folder are already approved. The user approves commands.',
  full: 'The user has already approved file changes and commands in this folder, so never ask for permission. Only a few dangerous commands still show a prompt.'
}

/** تعليمات البناء: بدونها الحسابات تقول «ما أقدر» وترسلك لبرنامج ثانٍ. */
export function workNote(threadId: string, tools: string[], chatOnly: boolean): string {
  if (chatOnly) return 'In Jisr this account can only chat: it has no tools for files or commands. If the user asks you to build or run something, say in one line that another account in this conversation (Claude, ChatGPT or Gemini) can do it here with an @mention.'
  if (!tools.includes('write_file')) return ''
  const w = planWork(threadId)
  const where = w ? `its own project folder on the user's Windows PC: ${w.folder} (created on first use)` : `these folders of the user's Windows PC: ${folders().join(', ')}`
  const has = (n: string): boolean => tools.includes(n)
  return (
    `This conversation has ${where}. You work in it for real through Jisr's tools: ` +
    `${['list_files', 'read_file', 'search_files', 'write_file', 'edit_file', 'run_command', 'git_info', 'zip_extract'].filter(has).join(', ')}. ${HOW[w?.level ?? 'ask']} ` +
    `For ordinary questions just answer. But when the user asks to build, change, fix or finish a program, do the work there now, in this reply:` +
    `${has('zip_extract') ? ' unpack the attached zip there with zip_extract,' : ''} create the files, ${has('run_command') ? 'install what the project needs, build it, run it and its tests, fix what fails, and repeat until it works. ' : 'and check them. '}` +
    `Do not stop at a plan, do not only paste code into the chat, do not send the user to another program, and never say that you cannot create files${has('run_command') ? ' or run commands' : ''} here. Pick sensible defaults instead of asking; ask only if you are truly blocked. ` +
    `Several accounts can work in this same folder, sometimes at the same time, so change only the files your part needs and read a file again before you edit it. Read JISR-PROGRESS.md first if it exists, and keep it short and current (done, left, how to build and test) so another account can continue if you stop. ` +
    `Finish with a few plain lines for the user: what works now, where the program is and how to open it, and honestly what you did not finish or test.`
  )
}
