// رسائل الصوت بين الواجهة والنموذج، سواء اشتغل في المحرك السريع أو داخل النافذة. وحساب مشترك بينهما.

export type VoiceRequest =
  | { type: 'load' }
  | { type: 'drop' }
  /**
   * quick: الاحتياطي يسمع أقل ويكتب أسرع، والسريع ما يفرق عنده. after: كلام ثابت من نفس المقطع، نكمّل بعده بدون إعادته.
   * draft: اللي انكتب قبل لنفس الصوت. يسرّع فقط: المحرك السريع يتأكد من كل كلمة فيه بدل ما يبدأ من الصفر.
   */
  | { type: 'run'; id: number; audio: Float32Array; quick: boolean; after: string; draft: string }
export type VoiceReply =
  | { type: 'ready' }
  /** done: false كلمات جديدة والباقي جاي. النص من أول المقطع دائمًا. */
  | { type: 'text'; id: number; text: string; done: boolean }
  | { type: 'error'; id: number | null; message: string }

/** النموذج علّق على نفس الرموز؟ يرجّع الرمز اللي يكمّل التعليقة عشان نمنعه، أو null. */
export function stuck<T extends number | bigint>(ids: ArrayLike<T>): T | null {
  const n = ids.length
  for (let p = 1; p <= 12; p++) {
    const need = p * (p === 1 ? 6 : 4)
    if (n < need + 4) continue
    let k = 0
    while (k < need - p && ids[n - 1 - k] === ids[n - 1 - k - p]) k++
    if (k === need - p) return ids[n - p]
  }
  return null
}

/** أكثر رموز ممكن ينطقها أحد في هذه المدة. الزيادة تخريف. */
export const limit = (seconds: number): number => Math.min(440, Math.ceil(seconds * 14) + 24)

interface Spelling {
  /** الرمز المتوقع بعد كل موضع في seq، من الموضع from وبعده بكم موضع. ومنع رمز واحد إذا علّق. */
  step(seq: number[], from: number, banned: number | null): Promise<ArrayLike<bigint>>
  start: number[]
  end: number
  /** أكثر رموز مع البداية. */
  length: number
  after: number[]
  draft: number[]
  most: number
  words(ids: number[]): void
  stop(): boolean
}

/** وين نكمّل من المسودة بعد ما اختلفت؟ أقرب مكان فيه آخر رموز كتبناها، وإلا نعتبره رمزًا بدل رمز. */
function rejoin(said: number[], draft: number[], near: number): number {
  for (const k of [3, 2, 1]) {
    if (said.length < k) continue
    const tail = said.slice(-k)
    // رمز واحد يتكرر كثير، فما نصدّقه إلا قريب.
    const reach = k === 1 ? 4 : 16
    let best = -1
    for (let j = Math.max(k, near - reach); j <= Math.min(draft.length, near + reach); j++) {
      if (tail.every((t, i) => draft[j - k + i] === t) && (best < 0 || Math.abs(j - near) < Math.abs(best - near))) best = j
    }
    if (best >= 0) return best
  }
  return near
}

/**
 * يكتب اللي ينسمع. كل خطوة تتأكد من كل رموز المسودة دفعة وحدة، وتوقف عند أول رمز يختلف وتصلحه وتكمل.
 * النتيجة نفسها كأنه كتبها من الصفر رمزًا رمزًا، فالمسودة الغلط ما تضر.
 */
export async function spell({ step, start, end, length, after, draft, most, words, stop }: Spelling): Promise<number[]> {
  const head = [...start, ...after].slice(0, length - 1)
  let seq = [...head, ...draft].slice(0, length)
  let sure = head.length
  /** مكاننا في المسودة: الرمز اللي نتوقعه بعد الحين. */
  let at = 0
  let banned: number | null = null
  while (!stop()) {
    const from = sure - 1
    const next = await step(seq, from, banned)
    while (sure - 1 - from < next.length) {
      const token = Number(next[sure - 1 - from])
      const said = seq.slice(start.length, sure)
      if (token === end || sure >= length - 1 || said.length >= most) return said
      // علّق يكرر نفس الكلام؟ نعيد الخطوة وهذا الرمز ممنوع.
      if (banned === null && stuck(said) === token) {
        banned = token
        break
      }
      const matched = sure < seq.length && seq[sure] === token
      at++
      if (!matched) {
        // كلمة زادت أو نقصت أو تبدلت: نكمّل باقي المسودة من بعدها.
        at = rejoin([...seq.slice(head.length, sure), token], draft, at)
        seq = [...seq.slice(0, sure), token, ...draft.slice(at)].slice(0, length)
      }
      sure++
      const again = !matched || banned !== null
      banned = null
      if (again) break
    }
    words(seq.slice(start.length, sure))
  }
  return seq.slice(start.length, sure)
}
