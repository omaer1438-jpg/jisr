import { app } from 'electron'
import { createReadStream, watch, type FSWatcher } from 'node:fs'
import { createWriteStream } from 'node:fs'
import { readdir, rm, stat } from 'node:fs/promises'
import { createInterface } from 'node:readline'
import { homedir, tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import type { Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { text } from 'node:stream/consumers'
import * as yauzl from 'yauzl'
import type { ImportResult } from '../../shared/types'
import { all, database, get, now, run, transaction, uuid } from '../db'
import { UserError } from '../errors'
import { emit, toast } from '../events'
import { cutIds, getMeta, insertGroup, setMeta } from '../repo'
import { writeNotes } from '../claudeLibrary'
import { forEachArrayItem } from './jsonStream'
import { claudeProject, CodeChat, fromChatGPT, fromClaude, type ImportedConversation, type ImportedProject } from './formats'

// استيراد التصدير الرسمي من Claude و ChatGPT (ملف ZIP فيه conversations.json)،
// ومراقبة مجلد التنزيلات لاستيراد أي تصدير جديد تلقائيًا.

export type ExportKind = 'claude' | 'chatgpt'

const CONVERSATIONS = /(^|\/)conversations(-\d+)?\.json$/i
const PROJECTS = /(^|\/)projects(-\d+|\/[^/]+)?\.json$/i
const MEMORIES = /(^|\/)memories\.json$/i
const GROUP_NAME: Record<ExportKind, string> = { claude: 'مستوردة من Claude', chatgpt: 'مستوردة من ChatGPT' }
const LABEL: Record<ExportKind, string> = { claude: 'Claude', chatgpt: 'ChatGPT' }

export function downloadsDir(): string {
  const forced = !app.isPackaged ? process.env['JISR_TEST_DOWNLOADS'] : undefined
  return forced || app.getPath('downloads')
}

/* ───────── قراءة الملفات ───────── */

export function openZip(path: string): Promise<yauzl.ZipFile> {
  return new Promise((resolve, reject) => {
    yauzl.open(path, { lazyEntries: true, autoClose: false }, (err, zip) => (err || !zip ? reject(err ?? new Error('zip')) : resolve(zip)))
  })
}

export function zipEntries(zip: yauzl.ZipFile): Promise<yauzl.Entry[]> {
  return new Promise((resolve, reject) => {
    const out: yauzl.Entry[] = []
    zip.on('entry', (e: yauzl.Entry) => {
      out.push(e)
      zip.readEntry()
    })
    zip.once('end', () => resolve(out))
    zip.once('error', reject)
    zip.readEntry()
  })
}

export function entryStream(zip: yauzl.ZipFile, entry: yauzl.Entry): Promise<Readable> {
  return new Promise((resolve, reject) => {
    zip.openReadStream(entry, (err, stream) => (err || !stream ? reject(err ?? new Error('entry')) : resolve(stream)))
  })
}

/** أول جزء من الملف يكفي لمعرفة مصدره. */
async function sniff(stream: Readable): Promise<ExportKind | null> {
  stream.setEncoding('utf8')
  let head = ''
  for await (const chunk of stream as AsyncIterable<string>) {
    head += chunk
    if (head.length > 512_000) break
  }
  stream.destroy()
  if (!/^﻿?\s*\[/.test(head)) return null
  if (head.includes('"chat_messages"')) return 'claude'
  if (head.includes('"mapping"')) return 'chatgpt'
  return null
}

interface Source {
  name: string
  size: number
  open: () => Promise<Readable>
}

/** ملفات المحادثات داخل الملف (ZIP أو JSON مباشر). */
async function sourcesOf(path: string): Promise<{ sources: Source[]; projects: Source[]; memories: Source[]; close: () => void }> {
  if (/\.json$/i.test(path)) {
    return { sources: [{ name: basename(path), size: 0, open: async () => createReadStream(path) }], projects: [], memories: [], close: () => {} }
  }
  const zip = await openZip(path).catch(() => {
    throw new UserError('الملف المضغوط خربان أو مو كامل.')
  })
  try {
    const entries = await zipEntries(zip)
    const pick = (re: RegExp): Source[] => entries.filter((e) => re.test(e.fileName)).map((e) => ({ name: e.fileName, size: e.uncompressedSize, open: () => entryStream(zip, e) }))
    return {
      sources: pick(CONVERSATIONS),
      projects: pick(PROJECTS),
      memories: pick(MEMORIES),
      close: () => zip.close()
    }
  } catch (e) {
    zip.close()
    throw e
  }
}

/** هل الملف تصدير رسمي؟ ومن أي مزوّد؟ */
export async function detect(path: string): Promise<ExportKind | null> {
  const { sources, close } = await sourcesOf(path)
  try {
    for (const s of sources) {
      const kind = await sniff(await s.open())
      if (kind) return kind
    }
    return null
  } finally {
    close()
  }
}

/* ───────── الحفظ في قاعدة البيانات ───────── */

function importGroup(kind: ExportKind): string {
  const saved = getMeta(`importGroup:${kind}`)
  if (saved && get('SELECT id FROM groups WHERE id = :id', { id: saved })) return saved
  const g = insertGroup(GROUP_NAME[kind])
  setMeta(`importGroup:${kind}`, g.id)
  return g.id
}

function save(conv: ImportedConversation, kind: ExportKind | 'claude-code', groupId: string): { added: number; updated: number; messages: number } {
  if (conv.messages.length === 0) return { added: 0, updated: 0, messages: 0 }
  const provider = kind === 'chatgpt' ? 'openai' : 'anthropic'
  return transaction(() => {
    const existing = get<{ id: string }>('SELECT id FROM threads WHERE origin = :origin AND external_id = :externalId', {
      origin: kind,
      externalId: conv.externalId
    })
    let threadId: string
    let list = conv.messages
    let seq = 0
    if (existing) {
      threadId = existing.id
      const known = new Set(
        all<{ external_id: string | null }>('SELECT external_id FROM messages WHERE thread_id = :threadId', { threadId }).map((r) => r.external_id)
      )
      for (const id of cutIds(threadId)) known.add(id)
      list = conv.messages.filter((m) => !known.has(m.externalId))
      // آخر رد في Claude Code ممكن طال بعد آخر استيراد.
      if (kind === 'claude-code') {
        for (const m of conv.messages) {
          run(`UPDATE messages SET content = :content WHERE thread_id = :threadId AND external_id = :externalId AND source = 'import' AND length(content) < length(:content)`, { threadId, externalId: m.externalId, content: m.content })
        }
      }
      if (list.length === 0) return { added: 0, updated: 0, messages: 0 }
      seq = get<{ m: number | null }>('SELECT MAX(seq) m FROM messages WHERE thread_id = :threadId', { threadId })?.m ?? 0
      run('UPDATE threads SET updated_at = MAX(updated_at, :updatedAt) WHERE id = :id', { id: threadId, updatedAt: conv.updatedAt })
    } else {
      threadId = uuid()
      run(
        `INSERT INTO threads(id, group_id, title, origin, external_id, created_at, updated_at)
         VALUES(:id, :groupId, :title, :origin, :externalId, :createdAt, :updatedAt)`,
        { id: threadId, groupId, title: conv.title, origin: kind, externalId: conv.externalId, createdAt: conv.createdAt, updatedAt: conv.updatedAt }
      )
    }
    const insert = database().prepare(
      `INSERT INTO messages(id, thread_id, seq, role, provider, model, content, source, status, external_id, created_at)
       VALUES(:id, :threadId, :seq, :role, :provider, :model, :content, 'import', 'done', :externalId, :createdAt)`
    )
    for (const m of list) {
      seq++
      insert.run({
        id: uuid(),
        threadId,
        seq,
        role: m.role,
        provider: m.role === 'assistant' ? provider : null,
        model: m.model,
        content: m.content,
        externalId: m.externalId,
        createdAt: m.createdAt
      })
    }
    return existing ? { added: 0, updated: 1, messages: list.length } : { added: 1, updated: 0, messages: list.length }
  })
}

/* ───────── الاستيراد ───────── */

let queue: Promise<unknown> = Promise.resolve()

/** يستورد ملف تصدير. الاستيرادات تمشي واحدًا بعد الآخر. */
export function importFile(path: string): Promise<ImportResult[]> {
  const job = queue.then(() => doImport(path))
  queue = job.catch(() => undefined)
  return job
}

async function doImport(path: string): Promise<ImportResult[]> {
  const { sources, projects, memories, close } = await sourcesOf(path)
  const results = new Map<ExportKind, ImportResult>()
  try {
    const groups = await importProjects(projects, memories)
    if (groups.size > 0) results.set('claude', { file: basename(path), kind: 'claude', added: 0, updated: 0, messages: 0, projects: groups.size })
    if (sources.length === 0 && groups.size === 0) throw new UserError('ما لقيت conversations.json في هذا الملف. تأكد أنه ملف التصدير الرسمي.')
    for (const s of sources) {
      const kind = await sniff(await s.open())
      if (!kind) continue
      const groupId = importGroup(kind)
      const result = results.get(kind) ?? { file: basename(path), kind, added: 0, updated: 0, messages: 0 }
      results.set(kind, result)
      let n = 0
      await forEachArrayItem(await s.open(), (item) => {
        const conv = kind === 'claude' ? fromClaude(item) : fromChatGPT(item)
        if (!conv) return
        const r = save(conv, kind, groups.get(conv.projectId ?? '') ?? groupId)
        result.added += r.added
        result.updated += r.updated
        result.messages += r.messages
        if (++n % 200 === 0) emit({ type: 'threads' })
      })
    }
  } finally {
    close()
  }
  if (results.size === 0) throw new UserError('هذا الملف ليس تصدير محادثات من Claude أو ChatGPT.')
  await remember(path, [...results.values()])
  emit({ type: 'threads' })
  return [...results.values()]
}

/** مشاريع claude.ai: كل مشروع مجموعة بتعليماته، وملفاته ملاحظات تقرأها كل حساباتك. */
async function importProjects(files: Source[], memories: Source[]): Promise<Map<string, string>> {
  const groups = new Map<string, string>()
  const json = async (s: Source): Promise<unknown> => {
    if (s.size > 200_000_000) return null
    try {
      return JSON.parse((await text(await s.open())).replace(/^\uFEFF/, ''))
    } catch {
      return null
    }
  }
  const list: ImportedProject[] = []
  for (const s of files) {
    const j = await json(s)
    for (const item of Array.isArray(j) ? j : [j]) {
      const p = claudeProject(item)
      if (p) list.push(p)
    }
  }
  for (const p of list) {
    const id = projectGroup(`project:${p.id}`, p.name)
    groups.set(p.id, id)
    if (p.prompt) run("UPDATE groups SET prompt = :prompt WHERE id = :id AND prompt = ''", { id, prompt: p.prompt.slice(0, 20_000) })
    if (p.docs.length > 0) writeNotes(p.name, `Files of the user's Claude project «${p.name}». Read the ones you need before work on it.`, p.docs)
  }
  for (const s of memories) {
    const j = await json(s)
    const docs: { name: string; content: string }[] = []
    for (const m of (Array.isArray(j) ? j : [j]) as Record<string, unknown>[]) {
      if (typeof m?.['conversations_memory'] === 'string' && m['conversations_memory'].trim()) docs.push({ name: 'memory.md', content: m['conversations_memory'] })
      for (const [id, value] of Object.entries((m?.['project_memories'] as Record<string, unknown> | undefined) ?? {})) {
        if (typeof value === 'string' && value.trim()) docs.push({ name: `${list.find((p) => p.id === id)?.name ?? id}.md`, content: value })
      }
    }
    if (docs.length > 0) writeNotes('claude-memory', 'What Claude remembers about the user from claude.ai: facts, preferences and current work.', docs)
  }
  return groups
}

function projectGroup(key: string, name: string, folder?: string): string {
  const saved = getMeta(`importGroup:${key}`)
  let id = saved && get('SELECT id FROM groups WHERE id = :id', { id: saved }) ? saved : null
  if (!id) {
    id = get<{ id: string }>("SELECT id FROM groups WHERE name = :name AND id != 'inbox'", { name })?.id ?? insertGroup(name).id
    setMeta(`importGroup:${key}`, id)
  }
  // مجلد المشروع: يتسجل مرة، والسماح بقراءته بضغطة من المستخدم.
  if (folder) run('UPDATE groups SET folder_path = :folder WHERE id = :id AND folder_path IS NULL', { id, folder })
  return id
}

/** اسم مشروع Claude Code من مجلده. الشغل خارج مجلد مشروع يتجمع في مجموعة وحدة. */
export function codeProject(cwd: string): string {
  const path = cwd.replace(/[\\/]+$/, '')
  const low = path.toLowerCase()
  if (!path || low === homedir().toLowerCase() || low.startsWith(tmpdir().toLowerCase()) || /[\\/]appdata[\\/]/i.test(path)) return 'Claude Code'
  return path.split(/[\\/]/).pop()!.slice(0, 60)
}

/** مجلد المشروع مكتوب داخل ملف المحادثة، مو في اسمه. */
export const readCodeChat = (path: string): Promise<CodeRead> => readCodeStream(createReadStream(path), basename(path, '.jsonl'))

interface CodeRead {
  conv: ImportedConversation | null
  project: string
  folder: string
}

async function readCodeStream(input: Readable, id: string): Promise<CodeRead> {
  const chat = new CodeChat()
  input.setEncoding('utf8')
  const lines = createInterface({ input, crlfDelay: Infinity })
  for await (const l of lines) chat.line(l)
  const project = codeProject(chat.cwd)
  return { conv: chat.done(id), project, folder: project === 'Claude Code' ? '' : chat.cwd.replace(/[\\/]+$/, '') }
}

interface CodeTotal {
  added: number
  updated: number
  messages: number
  groups: number
}

/** محادثات Claude Code، كل مشروع في مجموعته. */
export const importCodeChats = (paths: string[]): Promise<CodeTotal> =>
  importCode(async (save) => {
    for (const path of paths) await save(await readCodeChat(path).catch(() => null))
  })

function importCode(each: (save: (r: CodeRead | null) => void) => Promise<unknown>): Promise<CodeTotal> {
  const job = queue.then(async () => {
    const total = { added: 0, updated: 0, messages: 0, groups: 0 }
    const groups = new Set<string>()
    await each((read) => {
      if (!read?.conv) return
      const { conv, project, folder } = read
      const groupId = projectGroup(`code:${project.toLowerCase()}`, project, folder)
      groups.add(groupId)
      const r = save(conv, 'claude-code', groupId)
      total.added += r.added
      total.updated += r.updated
      total.messages += r.messages
      emit({ type: 'threads' })
    })
    total.groups = groups.size
    return total
  })
  queue = job.catch(() => undefined)
  return job
}

/** محادثة Claude Code باسم رقمها. محادثات الوكلاء الفرعيين ما تنحسب، و transcript.jsonl نسخة ثانية من نفسها. */
const SESSION = /(^|\/)([0-9a-f]{8}-[0-9a-f-]{27})\.jsonl$/i
const MAX_NESTED = 1024 * 1024 * 1024

/** ملف مضغوط داخل المضغوط: أول ملف فيه محادثة؟ اسمه في أول بايتاته، فما نفك شيئًا. */
async function nestedSession(zip: yauzl.ZipFile, e: yauzl.Entry): Promise<boolean> {
  if (e.uncompressedSize > MAX_NESTED) return false
  const stream = await entryStream(zip, e)
  let head = Buffer.alloc(0)
  for await (const c of stream as AsyncIterable<Buffer>) {
    head = Buffer.concat([head, c])
    if (head.length > 600) break
  }
  stream.destroy()
  return head.length > 30 && head.readUInt32LE(0) === 0x04034b50 && /\.jsonl$/i.test(head.toString('utf8', 30, 30 + head.readUInt16LE(26)))
}

async function sessionsOf(zip: yauzl.ZipFile): Promise<{ direct: yauzl.Entry[]; nested: yauzl.Entry[] }> {
  const entries = (await zipEntries(zip)).filter((e) => !(e.generalPurposeBitFlag & 1))
  const direct = entries.filter((e) => SESSION.test(e.fileName) && !/(^|\/)subagents\//i.test(e.fileName))
  const nested: yauzl.Entry[] = []
  for (const e of entries.filter((x) => /\.zip$/i.test(x.fileName)).slice(0, 100)) if (await nestedSession(zip, e).catch(() => false)) nested.push(e)
  return { direct, nested }
}

/** كم محادثة Claude Code مصدّرة داخل الملف المضغوط، ومنها اللي داخل ملفات مضغوطة ثانية فيه. */
export async function codeChatsIn(path: string): Promise<number> {
  const zip = await openZip(path)
  try {
    const { direct, nested } = await sessionsOf(zip)
    return direct.length + nested.length
  } finally {
    zip.close()
  }
}

async function eachSession(path: string, save: (r: CodeRead | null) => void, deep = true): Promise<void> {
  const zip = await openZip(path)
  try {
    const { direct, nested } = await sessionsOf(zip)
    for (const e of direct) save(await readCodeStream(await entryStream(zip, e), SESSION.exec(e.fileName)![2]).catch(() => null))
    for (const e of deep ? nested : []) {
      const temp = join(app.getPath('temp'), `jisr-${uuid()}.zip`)
      try {
        await pipeline(await entryStream(zip, e), createWriteStream(temp))
        await eachSession(temp, save, false)
      } finally {
        await rm(temp, { force: true, maxRetries: 3 }).catch(() => undefined)
      }
    }
  } finally {
    zip.close()
  }
}

/** يستورد أي ملف فيه محادثات: التصدير الرسمي، أو محادثات Claude Code المصدّرة. يرجع وش صار. */
export async function importAny(path: string): Promise<{ results: ImportResult[]; text: string }> {
  if (/\.zip$/i.test(path) && !(await detect(path).catch(() => null)) && (await codeChatsIn(path).catch(() => 0)) > 0) {
    const t = await importCode((save) => eachSession(path, save))
    const n = new Intl.NumberFormat('ar-u-nu-arab')
    const text =
      t.added + t.updated === 0
        ? 'محادثات Claude Code هذي مستوردة من قبل، ولا جديد فيها.'
        : `${t.added ? `استوردت ${n.format(t.added)} من محادثات Claude Code` : 'ما فيه محادثات جديدة'}${t.updated ? `، وحدّثت ${n.format(t.updated)}` : ''} (${n.format(t.messages)} رسالة).`
    return { results: [], text }
  }
  const results = await importFile(path)
  return { results, text: describe(results) }
}

async function fileKey(path: string): Promise<string> {
  const s = await stat(path)
  return `${basename(path)}|${s.size}|${Math.round(s.mtimeMs)}`
}

async function remember(path: string, results: ImportResult[]): Promise<void> {
  const key = await fileKey(path)
  run(
    `INSERT INTO imports(file_key, path, kind, threads, messages, imported_at) VALUES(:key, :path, :kind, :threads, :messages, :t)
     ON CONFLICT(file_key) DO UPDATE SET imported_at = excluded.imported_at`,
    {
      key,
      path,
      kind: results.map((r) => r.kind).join(',') || null,
      threads: results.reduce((n, r) => n + r.added + r.updated, 0),
      messages: results.reduce((n, r) => n + r.messages, 0),
      t: now()
    }
  )
}

export function describe(results: ImportResult[]): string {
  const fmt = new Intl.NumberFormat('ar-u-nu-arab')
  return results
    .map((r) => {
      const projects = r.projects ? ` ومعها ${fmt.format(r.projects)} من مشاريعك، كل مشروع مجموعة بتعليماته.` : ''
      if (r.added + r.updated === 0 && projects) return `ما فيه محادثات جديدة من ${LABEL[r.kind]}.${projects}`
      if (r.added + r.updated === 0) return `محادثات ${LABEL[r.kind]} مستوردة من قبل، ولا جديد فيها.`
      const parts = [`استوردت ${fmt.format(r.added)} محادثة من ${LABEL[r.kind]}`]
      if (r.updated) parts.push(`وحدّثت ${fmt.format(r.updated)}`)
      return `${parts.join(' ')} (${fmt.format(r.messages)} رسالة).${projects}`
    })
    .join(' ')
}

/* ───────── مجلد التنزيلات ───────── */

const isCandidate = (name: string): boolean => /\.zip$/i.test(name) || CONVERSATIONS.test(name)

/** ملف جديد في التنزيلات: ينتظر حتى يكتمل تنزيله، ثم يستورده إذا كان تصديرًا. */
async function consider(path: string, quiet: boolean): Promise<ImportResult[]> {
  let size: number
  try {
    const s = await stat(path)
    if (!s.isFile()) return []
    size = s.size
  } catch {
    return []
  }
  if (!quiet) {
    await new Promise((r) => setTimeout(r, 1500))
    try {
      if ((await stat(path)).size !== size) return consider(path, quiet)
    } catch {
      return []
    }
  }
  const key = await fileKey(path)
  if (get('SELECT file_key FROM imports WHERE file_key = :key', { key })) return []
  let kind: ExportKind | null = null
  try {
    kind = await detect(path)
  } catch {
    kind = null
  }
  if (!kind) {
    // ليس تصديرًا: نتذكره حتى لا نفتحه كل مرة.
    run('INSERT OR IGNORE INTO imports(file_key, path, kind, threads, messages, imported_at) VALUES(:key, :path, NULL, 0, 0, :t)', {
      key,
      path,
      t: now()
    })
    return []
  }
  toast(`لقيت تصدير ${LABEL[kind]} في التنزيلات، جاري الاستيراد…`)
  try {
    const results = await importFile(path)
    toast(describe(results))
    return results
  } catch (e) {
    toast(e instanceof UserError ? e.message : 'تعذّر استيراد الملف.', 'error')
    return []
  }
}

/** يفحص مجلد التنزيلات مرة (عند التشغيل أو بطلبك). */
export async function scanDownloads(): Promise<ImportResult[]> {
  const dir = downloadsDir()
  let names: string[] = []
  try {
    names = await readdir(dir)
  } catch {
    return []
  }
  const out: ImportResult[] = []
  for (const name of names.filter(isCandidate)) out.push(...(await consider(join(dir, name), true)))
  return out
}

let watcher: FSWatcher | null = null
const timers = new Map<string, NodeJS.Timeout>()

export function watchDownloads(on: boolean): void {
  if (!on) {
    watcher?.close()
    watcher = null
    for (const t of timers.values()) clearTimeout(t)
    timers.clear()
    return
  }
  if (watcher) return
  const dir = downloadsDir()
  try {
    watcher = watch(dir, (_event, name) => {
      if (!name || !isCandidate(String(name))) return
      const path = join(dir, String(name))
      clearTimeout(timers.get(path))
      timers.set(
        path,
        setTimeout(() => {
          timers.delete(path)
          void consider(path, false)
        }, 2000)
      )
    })
    watcher.on('error', () => {
      watcher?.close()
      watcher = null
    })
  } catch {
    watcher = null
  }
}
