import type { Job, NewJobInput, Schedule } from '../shared/types'
import { INBOX } from '../shared/types'
import { begin, cancelResume, end, generate, isBusy, replyWithFallback, sameAsk, setTitleIfNew, settleWaiting } from './chat'
import { get } from './db'
import { fastJobs } from './net'
import { UserError } from './errors'
import { emit } from './events'
import {
  deleteJob,
  dueJobs,
  getGroup,
  getJobRow,
  getProfile,
  getThread,
  insertJob,
  insertMessage,
  insertThread,
  touchThread,
  updateJob
} from './repo'

// الجدولة والتكملة: تعمل والبرنامج مفتوح.

const TIME = /^([01]\d|2[0-3]):([0-5]\d)$/

export function validSchedule(s: unknown): Schedule {
  const o = (s ?? {}) as Record<string, unknown>
  if (typeof o['time'] !== 'string' || !TIME.test(o['time'])) throw new UserError('اختر وقتًا صحيحًا.')
  if (o['type'] === 'daily') return { type: 'daily', time: o['time'] }
  const day = Number(o['day'])
  if (o['type'] === 'weekly' && Number.isInteger(day) && day >= 0 && day <= 6) return { type: 'weekly', day, time: o['time'] }
  throw new UserError('اختر موعدًا صحيحًا.')
}

/** الموعد القادم بعد لحظة معيّنة، بتوقيت الجهاز. */
export function nextRun(s: Schedule, from = Date.now()): number {
  const [h, m] = s.time.split(':').map(Number)
  const d = new Date(from)
  d.setHours(h, m, 0, 0)
  if (d.getTime() <= from) d.setDate(d.getDate() + 1)
  if (s.type === 'weekly') {
    while (d.getDay() !== s.day) d.setDate(d.getDate() + 1)
  }
  return d.getTime()
}

export function createJob(input: NewJobInput): void {
  const name = String(input.name ?? '').trim()
  if (!name || name.length > 80) throw new UserError('اكتب اسمًا للمهمة (حتى ٨٠ حرفًا).')
  const prompt = String(input.prompt ?? '').trim()
  if (!prompt || prompt.length > 20_000) throw new UserError('اكتب ما تريد أن تفعله المهمة.')
  if (!getGroup(String(input.groupId))) throw new UserError('اختر مجموعة.')
  if (!getProfile(String(input.profileId))) throw new UserError('اختر حسابًا.')
  const schedule = validSchedule(input.schedule)
  insertJob({
    kind: 'schedule',
    name,
    groupId: input.groupId,
    threadId: null,
    profileId: input.profileId,
    schedule,
    prompt,
    status: 'active',
    // في الاختبارات تشتغل المهمة الجديدة فورًا مرة، ثم تتبع موعدها الحقيقي.
    nextRun: fastJobs ? Date.now() + 500 : nextRun(schedule)
  })
}

export function setJobStatus(id: string, status: 'active' | 'paused'): void {
  const job = getJobRow(id)
  if (!job) throw new UserError('المهمة غير موجودة.')
  if (status === 'paused') {
    updateJob(id, { status: 'paused' })
  } else if (job.kind === 'resume') {
    updateJob(id, { status: 'waiting', nextRun: Date.now(), attempts: 0, lastError: null })
  } else {
    updateJob(id, { status: 'active', nextRun: job.schedule ? nextRun(job.schedule) : null, lastError: null })
  }
}

async function runScheduled(job: Job): Promise<void> {
  const profile = job.profileId ? getProfile(job.profileId) : null
  if (!profile || !job.schedule) {
    updateJob(job.id, { status: 'paused', lastError: 'حسابها غير موجود.' })
    return
  }
  let threadId = job.threadId && getThread(job.threadId) ? job.threadId : null
  if (!threadId) {
    const groupId = job.groupId && getGroup(job.groupId) ? job.groupId : INBOX
    threadId = insertThread(groupId, job.name)
    updateJob(job.id, { threadId })
  }
  if (isBusy(threadId)) {
    updateJob(job.id, { nextRun: Date.now() + 60_000 })
    return
  }
  // الموعد التالي يُحسب قبل التشغيل، حتى لا تتكرر المهمة لو طال الرد.
  updateJob(job.id, { nextRun: nextRun(job.schedule) })
  const w = begin(threadId)
  try {
    const user = insertMessage({ threadId, role: 'user', content: job.prompt, profileId: profile.id })
    setTitleIfNew(threadId, job.name)
    touchThread(threadId)
    emit({ type: 'message', message: user })
    emit({ type: 'threads' })
    const out = await replyWithFallback({ threadId, profile, work: w, auto: true })
    updateJob(job.id, { lastError: out.ok ? null : out.message.error })
  } finally {
    emit({ type: 'threads' })
    end(threadId)
  }
}

/** «كمّل المهمة أول ما يرجع الحساب». */
async function runResume(job: Job): Promise<void> {
  const row = getJobRow(job.id)
  const profile = job.profileId ? getProfile(job.profileId) : null
  const threadId = job.threadId && getThread(job.threadId) ? job.threadId : null
  if (!row || !profile || !threadId) {
    deleteJob(job.id)
    return
  }
  if (isBusy(threadId)) {
    updateJob(job.id, { nextRun: Date.now() + 30_000 })
    return
  }
  const w = begin(threadId)
  try {
    // محاولة فاشلة تختفي وحدها، فلا تتراكم بطاقات خطأ أثناء الانتظار.
    const out = await generate({ threadId, profile, work: w, auto: true, discardOnFail: true, ...sameAsk(threadId, profile) })
    if (out.ok) {
      deleteJob(job.id)
      settleWaiting(threadId, true)
      return
    }
    if (out.aborted) {
      // أوقفتها بنفسك: لا داعي للانتظار بعد الآن.
      cancelResume(threadId)
      return
    }
    if (out.stop) {
      const attempts = row.attempts + 1
      const backoff = fastJobs ? 1000 : Math.min(30 * 60_000, 60_000 * 2 ** Math.min(attempts, 5))
      updateJob(job.id, { attempts, nextRun: Date.now() + (fastJobs ? backoff : Math.max(out.stop.retryAfterMs, backoff)), lastError: out.stop.message })
    } else {
      updateJob(job.id, { status: 'paused', lastError: out.message.error })
    }
  } finally {
    end(threadId)
    emit({ type: 'jobs' })
  }
}

let timer: NodeJS.Timeout | null = null
let ticking = false

async function tick(): Promise<void> {
  if (ticking) return
  ticking = true
  try {
    for (const job of dueJobs(Date.now())) {
      // ربما تغيّرت حالتها أثناء تنفيذ مهمة قبلها.
      const fresh = get<{ status: string }>('SELECT status FROM jobs WHERE id = :id', { id: job.id })
      if (!fresh || fresh.status === 'paused') continue
      try {
        if (job.kind === 'resume') await runResume(job)
        else await runScheduled(job)
      } catch (e) {
        updateJob(job.id, { lastError: e instanceof Error ? e.message : String(e) })
      }
      emit({ type: 'jobs' })
    }
  } finally {
    ticking = false
  }
}

export function startScheduler(intervalMs = 10_000): void {
  if (timer) return
  timer = setInterval(() => void tick(), intervalMs)
  setTimeout(() => void tick(), 2_000)
}

export function stopScheduler(): void {
  if (timer) clearInterval(timer)
  timer = null
}
