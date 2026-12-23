import type { WaitingMessage } from '../shared/types'
import { uuid } from './db'
import { emit } from './events'
import { getMeta, getThread, setMeta } from './repo'

// رسائل أرسلتها والحساب يشتغل. تنتظر هنا لين توصل له وسط شغله، أو يخلص فتنرسل بعده.
// محفوظة على القرص: لو انقفل جسر ما يضيع كلامك.

export interface Waiting {
  id: string
  threadId: string
  /** chat: رسالة عادية. duo: رسالة تبدأ فريقًا. */
  kind: 'chat' | 'duo'
  input: unknown
  text: string
  before: string
  /** تنفع توصل وسط الشغل: كلام بس، ولحساب واحد. */
  live: boolean
  /** الحساب اللي بيرد عليها. */
  to?: string
  /** ذكرت حسابًا بعينه بـ @. */
  named?: boolean
}

let list: Waiting[] | null = null

function all(): Waiting[] {
  if (!list) {
    try {
      list = (JSON.parse(getMeta('waiting') ?? '[]') as Waiting[]).filter((w) => getThread(w.threadId))
    } catch {
      list = []
    }
  }
  return list
}

function save(next: Waiting[], threadId: string): void {
  list = next
  setMeta('waiting', JSON.stringify(next))
  emit({ type: 'waiting', threadId, list: waitingIn(threadId) })
}

export const isWaiting = (threadId: string): boolean => all().some((w) => w.threadId === threadId)

/** يقدر اللي يشتغل الآن يستلمها وسط شغله؟ */
let hears: (w: Waiting) => boolean = () => false
export const onHear = (fn: typeof hears): void => void (hears = fn)

export function waitingIn(threadId: string): WaitingMessage[] {
  let open = true
  return all().filter((w) => w.threadId === threadId).map((w) => {
    open &&= w.live && hears(w)
    return { id: w.id, content: `${w.before}${w.text}`, live: open, team: w.kind === 'duo' }
  })
}

/** بدأ أو خلص رد: «توصله وهو يشتغل» ممكن تتغير. */
export function showWaiting(threadId: string): void {
  if (isWaiting(threadId)) emit({ type: 'waiting', threadId, list: waitingIn(threadId) })
}

/** first: قبل كل اللي ينتظر في محادثتها. */
export function addWaiting(w: Omit<Waiting, 'id'>, first = false): void {
  const mine = { ...w, id: uuid() }
  save(first ? [mine, ...all()] : [...all(), mine], w.threadId)
}

/** كمّل حساب ثاني مكان اللي وقفوا: اللي كان ينتظرهم بدون ذكر يروح له. */
export function retarget(threadId: string, stopped: (string | null)[], profileId: string): void {
  const mine = (w: Waiting): boolean => w.threadId === threadId && w.kind === 'chat' && !w.named && !!w.to && w.to !== profileId && stopped.includes(w.to)
  if (all().some(mine)) save(all().map((w) => (mine(w) ? { ...w, to: profileId, input: { ...(w.input as object), profileId } } : w)), threadId)
}

/** هل النص (اسم ملف مرفق مثلًا) في رسالة تنتظر؟ */
export const inWaiting = (text: string): boolean => all().some((w) => w.before.includes(text) || w.text.includes(text))
export const waitingText = (threadId: string): string => all().filter((w) => w.threadId === threadId).map((w) => w.before + w.text).join('\n')

/** يشيلها من الانتظار ويرجّعها. null: وصلت قبل ما تضغط. */
export function dropWaiting(threadId: string, id: string): Waiting | null {
  const w = all().find((x) => x.id === id && x.threadId === threadId)
  if (w) save(all().filter((x) => x !== w), threadId)
  return w ?? null
}

export function forgetWaiting(threadId: string): void {
  if (isWaiting(threadId)) save(all().filter((w) => w.threadId !== threadId), threadId)
}

/** اللي في أول الدور وتنفع الآن. تقف عند أول وحدة ما تنفع، عشان يبقى كلامك بترتيبه. */
export function takeLive(threadId: string, fits: (w: Waiting) => boolean): Waiting[] {
  const out: Waiting[] = []
  for (const w of all()) {
    if (w.threadId !== threadId) continue
    if (!w.live || !fits(w)) break
    out.push(w)
  }
  if (out.length) save(all().filter((w) => !out.includes(w)), threadId)
  return out
}

const starters = new Map<Waiting['kind'], (input: unknown) => void>()
export const onTurn = (kind: Waiting['kind'], start: (input: unknown) => void): void => void starters.set(kind, start)

/** يرسل اللي عليها الدور. false: ما فيه شيء. إذا انرفضت تبقى مكانها ويطلع السبب. */
export function sendNext(threadId: string): boolean {
  const next = all().find((w) => w.threadId === threadId)
  if (!next) return false
  save(all().filter((w) => w !== next), threadId)
  try {
    starters.get(next.kind)!(next.input)
    return true
  } catch (e) {
    save([next, ...all()], threadId)
    throw e
  }
}
