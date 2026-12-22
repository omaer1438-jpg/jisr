// يقسّم الصوت مقاطع وأنت تتكلم: كل سكتة فرصة يتحوّل فيها اللي قبلها لنص، فما يبقى بعد «خلصت» إلا آخر مقطع.
// حساب فقط، بدون مايكروفون ولا نموذج، فينختبر لحاله.

export const RATE = 16_000
/** مقطع قياس الشدة: ٥٠ ملّي ثانية. */
export const FRAME = RATE / 20
/** السكتة: ٣٥٠ ملّي ثانية متصلة. */
const PAUSE = 7
/** أقل مقطع يستاهل التحويل: نصف ثانية. */
const SHORTEST = 10
/** تحديث جديد كل ٠٫٢ ثانية كلام، إذا كرت الشاشة فاضي. */
const FRESH = 4
/** قبل أول تحديث: نصف ثانية كلام فعلي، وإلا يخمّن النموذج كلمات ما قلتها. */
const VOICED = 10
/** بعد ٨ ثوانٍ نثبّت المقطع عند أول سكتة. الأقصر يقلل الدقة لأن النموذج يحتاج سياق، والأطول يبطّئ الكتابة. */
const ENOUGH = 160
/** ما سكتّ ١٦ ثانية؟ نقص عند أهدأ لحظة. */
const LONGEST = 320
/** أخفت من كذا صمت: Whisper يخترع كلامًا إذا أعطيته صمتًا. */
const SILENCE = 0.004
/** أعلى من كذا كلام أكيد، مهما كان المكان. */
const CLEAR = 0.02
/** نافذة قياس ضجيج المكان: آخر ١٥ ثانية. */
const RECENT = 300

export interface Piece {
  /** بالعيّنات، من أول التسجيل. */
  start: number
  end: number
  /** ثابت: ما يتغير بعدها. غير الثابت معاينة ممكن يطوّلها كلام بعدها. */
  final: boolean
  /** وأنت في نص الكلام: تنكتب بسرعة وما تنراجع. */
  quick?: boolean
  /** كل كلامها في القطعة اللي قبلها، وما زاد إلا سكوت. */
  review?: boolean
}

export class Segmenter {
  private levels: number[] = []
  private from = 0
  private quiet = 0
  private preview: Piece | null = null
  /** آخر قطعة غير ثابتة خرجت من هذا المقطع، ووين انتهت بالمقاطع. */
  private last: Piece | null = null
  private shown = 0
  private voiced = 0
  /** المقطع هذا تأكدنا إن فيه كلام. */
  private heard = false
  /** أعلى شدة في السكتة اللي قبل المعاينة. */
  private hush = 0

  /** شدة مقطع جديد. يرجّع قطعة إذا حان وقت تحويلها. */
  push(level: number): Piece | null {
    this.levels.push(level)
    const now = this.levels.length
    this.quiet = level < this.threshold() ? this.quiet + 1 : 0
    if (!this.quiet) this.voiced++
    // أي صوت أعلى من السكتة نفسها، حتى لو خافت، ممكن يكون كلامًا: نعيد تحويل المقطع كامل.
    if (this.preview && level > Math.max(SILENCE, this.hush * 1.5)) this.preview = null
    if (now - this.from >= LONGEST) return this.cut(this.calmest(now))
    if (this.quiet !== PAUSE) return null
    if (now - this.from >= ENOUGH) return this.cut(now)
    if (this.preview || now - this.from < SHORTEST + PAUSE || !this.spoken(now)) return null
    this.hush = Math.max(...this.levels.slice(-PAUSE))
    const review = !!this.covered()
    return (this.last = this.preview = { ...this.piece(now, false), review })
  }

  /** كلامك وأنت في نصه، بدون ما ننتظر سكتة. للعرض فقط. */
  peek(): Piece | null {
    const now = this.levels.length
    if (this.preview || this.voiced < VOICED || now - Math.max(this.shown, this.from) < FRESH || !this.spoken(now)) return null
    return (this.last = { ...this.piece(now, false), quick: true })
  }

  /** انتهى التسجيل. القطعة الباقية، أو آخر معاينة نفسها إذا ما قلت شيئًا بعدها، أو لا شيء. */
  end(total: number): Piece | null {
    const ready = this.preview ?? this.covered()
    if (ready) return ready
    const now = this.levels.length
    return this.spoken(now) ? { start: this.from * FRAME, end: total, final: true } : null
  }

  private piece(to: number, final: boolean): Piece {
    const piece = { start: this.from * FRAME, end: to * FRAME, final }
    if (!final) {
      this.last = piece
      this.shown = to
    }
    return piece
  }

  /** آخر معاينة فيها كل كلامك: ما بعدها إلا السكتة اللي بدأت قبل نهايتها. */
  private covered(): Piece | null {
    return this.last && this.shown - (this.levels.length - this.quiet) >= 2 ? this.last : null
  }

  private cut(to: number): Piece | null {
    const review = to === this.levels.length && !!this.covered()
    const piece = this.spoken(to) ? { ...this.piece(to, true), review } : null
    this.from = to
    this.heard = false
    this.preview = this.last = null
    this.voiced = 0
    return piece
  }

  /** ضجيج المكان: أهدأ ١٠٪ من آخر ١٥ ثانية. */
  private floor(): number {
    const recent = this.levels.slice(-RECENT).sort((a, b) => a - b)
    return recent[Math.floor(recent.length / 10)]
  }

  private threshold(): number {
    const loudest = Math.max(...this.levels.slice(-RECENT))
    return Math.max(SILENCE, Math.min(this.floor() * 2.5, loudest * 0.12))
  }

  /** فيه كلام من بداية المقطع؟ لازم شيء أعلى من الصمت ومن ضجيج المكان. */
  private spoken(to: number): boolean {
    const loudest = Math.max(0, ...this.levels.slice(this.from, to))
    // كلمة سريعة بدون سكتة: أهدأ لحظة هي الكلام نفسه، فما نقيس عليها ضجيج المكان.
    const noise = this.levels.length < 100 ? 0 : Math.min(this.floor() * 2, CLEAR)
    return (this.heard ||= loudest >= Math.max(SILENCE, noise))
  }

  /** أهدأ لحظة (١٥٠ ملّي ثانية) في آخر ٨ ثوانٍ. */
  private calmest(now: number): number {
    let best = now
    let least = Infinity
    for (let i = now - 160; i + 3 <= now; i++) {
      const sum = this.levels[i] + this.levels[i + 1] + this.levels[i + 2]
      if (sum < least) {
        least = sum
        best = i + 2
      }
    }
    return best
  }
}

export function rms(audio: Float32Array): number {
  let sum = 0
  for (const x of audio) sum += x * x
  return Math.sqrt(sum / audio.length)
}
