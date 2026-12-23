import type { Group, SearchHit, ThreadSummary } from '../shared/types'
import { INBOX } from '../shared/types'
import { dropSessions, isBusy, stopThread } from './chat'
import { threadTurns, transcript } from './context'
import { all, get, now, run, transaction, uuid } from './db'
import { UserError } from './errors'
import { discardUploads, uploadsIn, uploadsOf } from './media'
import { addFolder } from './features'
import { forgetWaiting, waitingText } from './queue'
import { forgetWork } from './work'
import { getGroup, getThread, insertGroup, insertThread, listGroups, NEW_TITLE } from './repo'

// المجموعات والمحادثات: إنشاء، تسمية، حذف، دمج، بحث.

function cleanName(raw: unknown, max: number, what: string): string {
  const name = String(raw ?? '').replace(/\s+/g, ' ').trim()
  if (!name) throw new UserError(`اكتب اسم ${what}.`)
  if (name.length > max) throw new UserError(`اسم ${what} أطول من ${max} حرفًا.`)
  return name
}

export function createGroup(name: unknown): Group {
  return insertGroup(cleanName(name, 60, 'المجموعة'))
}

/** مجموعة من مجموعات المستخدم. «الأخيرة» ما تنعدّل ولا تنحذف. */
function userGroup(id: string): Group {
  const g = id === INBOX ? null : getGroup(id)
  if (!g) throw new UserError('المجموعة غير موجودة.')
  return g
}

export function renameGroup(id: string, name: unknown): void {
  if (!userGroup(id)) throw new UserError('المجموعة غير موجودة.')
  run('UPDATE groups SET name = :name WHERE id = :id', { id, name: cleanName(name, 60, 'المجموعة') })
}

export function setGroupPrompt(id: string, prompt: unknown): void {
  if (!userGroup(id)) throw new UserError('المجموعة غير موجودة.')
  const text = String(prompt ?? '')
  if (text.length > 20_000) throw new UserError('التعليمات أطول من الحد.')
  run('UPDATE groups SET prompt = :prompt WHERE id = :id', { id, prompt: text })
}

/** يحذف المجموعة ومحادثاتها. تبقى مجموعة واحدة على الأقل. */
export function removeGroup(id: string): void {
  if (!userGroup(id)) throw new UserError('المجموعة غير موجودة.')
  if (listGroups().length <= 1) throw new UserError('لازم تبقى مجموعة واحدة على الأقل.')
  const uploads = uploadsIn('thread_id IN (SELECT id FROM threads WHERE group_id = :id)', { id })
  for (const t of all<{ id: string }>('SELECT id FROM threads WHERE group_id = :id', { id })) {
    stopThread(t.id)
    dropSessions(t.id)
    uploads.push(...uploadsOf(waitingText(t.id)))
    forgetWaiting(t.id)
  }
  transaction(() => {
    run("DELETE FROM jobs WHERE kind = 'resume' AND thread_id IN (SELECT id FROM threads WHERE group_id = :id)", { id })
    run('UPDATE jobs SET thread_id = NULL WHERE thread_id IN (SELECT id FROM threads WHERE group_id = :id)', { id })
    run("UPDATE jobs SET group_id = NULL, status = 'paused', last_error = 'حُذفت مجموعتها' WHERE group_id = :id", { id })
    run('DELETE FROM groups WHERE id = :id', { id })
  })
  discardUploads(uploads)
}

export function createThread(groupId: string): ThreadSummary {
  if (!getGroup(groupId)) throw new UserError('المجموعة غير موجودة.')
  return getThread(insertThread(groupId))!
}

export function renameThread(id: string, title: unknown): void {
  if (!getThread(id)) throw new UserError('المحادثة غير موجودة.')
  run('UPDATE threads SET title = :title WHERE id = :id', { id, title: cleanName(title, 120, 'المحادثة') })
}

/** ينقل المحادثة لمجموعة ثانية، أو يرجعها لـ«الأخيرة». */
export function moveThread(id: string, groupId: string): void {
  if (!getThread(id)) throw new UserError('المحادثة غير موجودة.')
  if (!getGroup(groupId)) throw new UserError('المجموعة غير موجودة.')
  run('UPDATE threads SET group_id = :groupId WHERE id = :id', { id, groupId })
}

export function pinThread(id: string, on: boolean): void {
  if (!getThread(id)) throw new UserError('المحادثة غير موجودة.')
  run('UPDATE threads SET pinned = :on WHERE id = :id', { id, on: on ? 1 : 0 })
}

/** مجلد مشروع الكود للمجموعة يصير من المجلدات المسموحة، بضغطة من المستخدم. */
export function allowGroupFolder(id: string): void {
  const g = userGroup(id)
  if (!g.folder) throw new UserError('هذي المجموعة ما لها مجلد مشروع.')
  addFolder(g.folder)
}

export function removeThread(id: string): void {
  if (!getThread(id)) return
  if (isBusy(id)) stopThread(id)
  dropSessions(id)
  const uploads = uploadsIn('thread_id = :id', { id })
  transaction(() => {
    run("DELETE FROM jobs WHERE kind = 'resume' AND thread_id = :id", { id })
    run('UPDATE jobs SET thread_id = NULL WHERE thread_id = :id', { id })
    run('DELETE FROM threads WHERE id = :id', { id })
  })
  forgetWork(id)
  uploads.push(...uploadsOf(waitingText(id)))
  forgetWaiting(id)
  discardUploads(uploads)
}

/** «محادثة جديدة» فتحتها ولم تكتب فيها شيئًا: تُحذف عند التشغيل. أي محادثة سمّيتها تبقى. */
export function removeEmptyThreads(): void {
  run(
    `DELETE FROM threads WHERE title = :fresh AND NOT EXISTS (SELECT 1 FROM messages m WHERE m.thread_id = threads.id)
     AND id NOT IN (SELECT thread_id FROM jobs WHERE thread_id IS NOT NULL)`,
    { fresh: NEW_TITLE }
  )
}

/**
 * يدمج محادثات (من أي حساب أو مستوردة) في محادثة جديدة واحدة، بترتيب بدايتها.
 * الأصلية تبقى كما هي.
 */
export function mergeThreads(ids: unknown): ThreadSummary {
  if (!Array.isArray(ids)) throw new UserError('اختر محادثتين على الأقل.')
  const unique = [...new Set(ids.map(String))]
  if (unique.length < 2) throw new UserError('اختر محادثتين على الأقل.')
  if (unique.length > 20) throw new UserError('الحد ٢٠ محادثة في الدمج الواحد.')
  const threads = unique.map((id) => {
    const t = get<{ id: string; group_id: string; title: string; created_at: number }>(
      'SELECT id, group_id, title, created_at FROM threads WHERE id = :id',
      { id }
    )
    if (!t) throw new UserError('محادثة من المختارة غير موجودة.')
    return t
  })
  const groupId = threads[0].group_id
  const ordered = [...threads].sort((x, y) => x.created_at - y.created_at)
  const joined = ordered.map((t) => t.title).join(' + ')
  const title = `دمج: ${joined.length > 60 ? `${joined.slice(0, 60)}…` : joined}`

  return transaction(() => {
    const id = insertThread(groupId, title)
    let seq = 0
    for (const t of ordered) {
      seq++
      run(
        `INSERT INTO messages(id, thread_id, seq, role, content, source, status, created_at)
         VALUES(:id, :threadId, :seq, 'note', :content, 'merge', 'done', :createdAt)`,
        { id: uuid(), threadId: id, seq, content: t.title, createdAt: t.created_at }
      )
      const rows = all<{
        role: string
        profile_id: string | null
        provider: string | null
        model: string | null
        content: string
        status: string
        created_at: number
      }>(
        `SELECT role, profile_id, provider, model, content, status, created_at FROM messages
         WHERE thread_id = :threadId AND role IN ('user', 'assistant') AND status IN ('done', 'stopped') AND content != ''
         ORDER BY seq`,
        { threadId: t.id }
      )
      for (const m of rows) {
        seq++
        run(
          `INSERT INTO messages(id, thread_id, seq, role, profile_id, provider, model, content, source, status, created_at)
           VALUES(:id, :threadId, :seq, :role, :profileId, :provider, :model, :content, 'merge', :status, :createdAt)`,
          {
            id: uuid(),
            threadId: id,
            seq,
            role: m.role,
            profileId: m.profile_id,
            provider: m.provider,
            model: m.model,
            content: m.content,
            status: m.status,
            createdAt: m.created_at
          }
        )
      }
    }
    run('UPDATE threads SET updated_at = :t WHERE id = :id', { id, t: now() })
    return getThread(id)!
  })
}

const MAX_TRANSCRIPT = 120_000

/** محادثة كاملة كنص، لإرفاقها في محادثة ثانية. الطويلة يبقى آخرها. */
export function transcriptOf(id: string): { name: string; content: string } {
  const thread = getThread(id)
  if (!thread) throw new UserError('المحادثة غير موجودة.')
  const text = transcript(threadTurns(id))
  if (!text) throw new UserError('هذي المحادثة فاضية.')
  return { name: thread.title, content: text.length > MAX_TRANSCRIPT ? `[… أول المحادثة انقصّ لأنها طويلة]\n\n${text.slice(-MAX_TRANSCRIPT)}` : text }
}

/** بحث في العناوين ثم في نص الرسائل. */
export function search(query: unknown): SearchHit[] {
  const q = String(query ?? '').trim()
  if (!q) return []
  if (q.length > 200) throw new UserError('كلمة البحث طويلة جدًا.')
  const like = `%${q.replace(/[\\%_]/g, (c) => `\\${c}`)}%`
  const hits: SearchHit[] = []
  const seen = new Set<string>()
  for (const t of all<{ id: string; group_id: string; title: string }>(
    `SELECT id, group_id, title FROM threads WHERE title LIKE :like ESCAPE '\\' ORDER BY updated_at DESC LIMIT 20`,
    { like }
  )) {
    seen.add(t.id)
    hits.push({ threadId: t.id, groupId: t.group_id, title: t.title, snippet: '' })
  }
  for (const m of all<{ thread_id: string; group_id: string; title: string; content: string }>(
    `SELECT m.thread_id, t.group_id, t.title, m.content FROM messages m JOIN threads t ON t.id = m.thread_id
     WHERE m.content LIKE :like ESCAPE '\\' AND m.role IN ('user', 'assistant')
     ORDER BY t.updated_at DESC, m.seq LIMIT 200`,
    { like }
  )) {
    if (seen.has(m.thread_id)) continue
    seen.add(m.thread_id)
    hits.push({ threadId: m.thread_id, groupId: m.group_id, title: m.title, snippet: snippet(m.content, q) })
    if (hits.length >= 50) break
  }
  return hits
}

function snippet(text: string, q: string): string {
  const flat = text.replace(/\s+/g, ' ')
  const at = flat.toLowerCase().indexOf(q.toLowerCase())
  if (at < 0) return flat.slice(0, 90)
  const start = Math.max(0, at - 40)
  const end = Math.min(flat.length, at + q.length + 50)
  return `${start > 0 ? '…' : ''}${flat.slice(start, end)}${end < flat.length ? '…' : ''}`
}
