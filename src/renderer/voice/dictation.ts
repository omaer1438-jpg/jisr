import capture from './capture.js?url&no-inline'
import { FRAME, RATE, Segmenter, rms, type Piece } from './segments'
import { agreed, over, settled, tidy } from './text'
import { language } from '../lang'
import { api } from '../store'
import type { VoiceReply, VoiceRequest } from '../../shared/voice'

// التسجيل من المايكروفون، وتحويله لنص وأنت تتكلم.

/**
 * النموذج ياخذ ١٫٤ جيجا رام، فما يتحمّل إلا لما تبي تتكلم، ويطلع بعد هذه المدة بدون استخدام.
 * السريع يرجع بثوانٍ، وكلامك محفوظ لين يجهز. الاحتياطي أبطأ، فيبقى أطول ما دام جسر ظاهر.
 */
const IDLE = 2 * 60_000
const IDLE_SLOW = 10 * 60_000
/** صغّرت النافذة: يطلع بسرعة، عشان ألعابك وبرامجك. */
const IDLE_HIDDEN = 15_000

/** المحرك السريع والاحتياطي يتكلمون بنفس الرسائل. */
interface Engine {
  postMessage(m: VoiceRequest, transfer?: Transferable[]): void
  terminate(): void
  onmessage: ((e: { data: VoiceReply }) => void) | null
  onerror: (() => void) | null
}

/** تعطّل السريع مرتين؟ نكمّل بالاحتياطي لين ينفتح جسر من جديد. */
let failures = 0
const TRIES = 2

function fastEngine(): Engine {
  const engine: Engine = {
    postMessage: (m) =>
      void api.voice.say(m).catch(() => {
        failures++
        engine.onerror?.()
      }),
    terminate: () => {
      off()
      void api.voice.rest()
    },
    onmessage: null,
    onerror: null
  }
  const off = api.onEvent((e) => {
    if (e.type !== 'voiceReply') return
    if (e.reply.type === 'error') failures++
    engine.onmessage?.({ data: e.reply })
  })
  return engine
}

let worker: Engine | null = null
/** نعرفه قبل أول رسالة، من warmUp. */
let fast = false
const swift = (): boolean => fast && failures < TRIES
let idle: ReturnType<typeof setTimeout> | null = null
let seq = 0
let loaded = false
const waiting = new Map<number, { words: (text: string) => void; resolve: (text: string) => void; reject: (e: Error) => void }>()

function stopWorker(): void {
  worker?.terminate()
  worker = null
  loaded = false
  for (const w of waiting.values()) w.reject(new Error('ما قدرت أحوّل الصوت لنص. جرّب مرة ثانية.'))
  waiting.clear()
}

function rest(): void {
  if (idle) clearTimeout(idle)
  if (!worker) return
  const wait = document.hidden ? IDLE_HIDDEN : swift() ? IDLE : IDLE_SLOW
  idle = setTimeout(() => (waiting.size || live || (!swift() && !document.hidden) ? rest() : stopWorker()), wait)
}
document.addEventListener('visibilitychange', rest)

function send(m: VoiceRequest, transfer: Transferable[] = []): void {
  if (!worker) {
    worker = swift() ? fastEngine() : (new Worker(new URL('./worker.ts', import.meta.url), { type: 'module', name: language }) as Engine)
    worker.onmessage = ({ data }) => {
      if (data.type === 'ready') {
        loaded = true
        return
      }
      if (data.type === 'error') {
        // النموذج أو كرت الشاشة تعطّل: نبدأ بخيط جديد بدل ما نبقى على الخربان.
        console.info('[voice]', data.message)
        stopWorker()
        return
      }
      if (!data.done) {
        waiting.get(data.id)?.words(data.text)
        return
      }
      waiting.get(data.id)?.resolve(data.text)
      waiting.delete(data.id)
    }
    worker.onerror = stopWorker
  }
  worker.postMessage(m, transfer)
  rest()
}

/** يجهّز النموذج لما تقرّب من زر المايكروفون: تحميله من القرص ياخذ ثواني. */
export const warmUp = (hasFast: boolean): void => {
  fast = hasFast
  if (loaded) rest()
  else send({ type: 'load' })
}

const transcribe = (audio: Float32Array, quick: boolean, after: string, draft: string, words: (text: string) => void): Promise<string> =>
  new Promise((resolve, reject) => {
    const id = ++seq
    waiting.set(id, { words, resolve, reject })
    send({ type: 'run', id, audio, quick, after, draft }, [audio.buffer as ArrayBuffer])
  })

export interface Recording {
  /** يوقف ويرجّع كل كلامك (فاضي إذا ما فيه كلام). missed: مقطع ما قدر يتحوّل لنص. */
  stop(): Promise<{ text: string; missed: boolean }>
  cancel(): void
  /** شدة الصوت من أول التسجيل: قيمة كل ٥٠ ملّي ثانية، من ٠ إلى ١. */
  levels: readonly number[]
  /** النموذج جاهز يكتب؟ قبلها كلامك محفوظ، وينكتب أول ما يجهز. */
  ready(): boolean
}

let live: Recording | null = null

/** قطعة صوت ونصها. أول مرة تنكتب بسرعة كلمة كلمة، وبعدها تنراجع مرة وأنت ساكت. */
interface Job {
  piece: Piece
  /** null لين تنكتب. لين وقتها نعرض كلماتها الجديدة (fresh) فوق نص المعاينة اللي قبلها (draft). */
  text: string | null
  draft: string
  fresh: string
  /** اللي ثبت من نفس المقطع، بمراجعة أو باتفاق تحديثين: نكمّل بعده وما نعيده. */
  firm: string
  reviewed: boolean
}

const textOf = (j: Job): string => j.text ?? over(j.fresh, j.draft)

/** ضغطت «خلصت» وباقي كلام ما انراجع: ننتظره هذا الوقت بالكثير، وبعدها نكتفي باللي قدامك. */
const REVIEW = 700

/** جمل يخترعها Whisper من الصمت، لأنه تعلّم من ترجمات فيديوهات. */
const CREDITS = /^ترجمة نانسي قنقر[.\s]*$/
/** هذه ممكن تقولها فعلًا، فنخفيها وأنت تتكلم فقط. */
const DOUBTFUL = /^(?:اشتركوا في القناة|موسيقى|شكرا? للمشاهدة)[.!؟\s]*$/
/** بدايتها وهي تنزل كلمة كلمة. */
const BEGINNING = /^(?:اشتركوا(?: في)?|شكرا?|ترجمة(?: نانسي)?)[.!؟\s]*$/

/** onText: كلامك لين الآن، يتحدث وأنت تتكلم. آخره ممكن يتعدّل لما يكمل المعنى. */
export async function record(onText: (text: string) => void): Promise<Recording> {
  // يتجهز مع المايكروفون في نفس الوقت، عشان ما تضيع أول كلمة.
  const context = new AudioContext({ sampleRate: RATE })
  const prepared = context.audioWorklet.addModule(capture).then(
    () => true,
    (e) => {
      console.info('[voice]', e)
      return false
    }
  )
  let stream: MediaStream
  try {
    stream = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: true } })
  } catch (e) {
    void context.close()
    const name = e instanceof DOMException ? e.name : ''
    throw new Error(
      name === 'NotFoundError'
        ? 'ما لقيت مايكروفون موصّل بالجهاز.'
        : name === 'NotAllowedError'
          ? 'ويندوز مانع المايكروفون. افتحه من: الإعدادات ← الخصوصية ← الميكروفون.'
          : 'المايكروفون ما اشتغل. يمكن برنامج ثانٍ يستخدمه.'
    )
  }
  let released = false
  const release = (): void => {
    if (released) return
    released = true
    live = null
    for (const t of stream.getTracks()) t.stop()
    void context.close()
  }
  let node: AudioWorkletNode
  try {
    if (!(await prepared)) throw new Error('capture')
    node = new AudioWorkletNode(context, 'jisr-capture', { numberOfOutputs: 0, channelCount: 1, channelCountMode: 'explicit' })
  } catch (e) {
    release()
    console.info('[voice]', e)
    throw new Error('المايكروفون ما اشتغل. جرّب مرة ثانية.')
  }

  const frames: Float32Array[] = []
  const segmenter = new Segmenter()
  const finals: Job[] = []
  let preview: Job | null = null
  const levels: number[] = []
  let running: Promise<void> | null = null
  let current: Job | null = null
  let cancelled = false
  /** القطعة اللي تنراجع الآن، ووقّفنا مراجعتها؟ */
  let review: { job: Job; dropped: boolean } | null = null
  let ending = false
  let shown = ''

  const slice = ({ start, end }: Piece): Float32Array => {
    const out = new Float32Array(end - start)
    for (let i = start / FRAME, at = 0; at < out.length; i++, at += FRAME) out.set(frames[i].subarray(0, out.length - at), at)
    return out
  }
  const said = (): string =>
    [...finals, ...(preview ? [preview] : [])]
      .map((j) => tidy(textOf(j)))
      .filter(Boolean)
      .join(' ')
  const show = (partial: boolean): void => {
    const text = said()
    if (cancelled || !text || text === shown || DOUBTFUL.test(text) || (partial && BEGINNING.test(text))) return
    onText((shown = text))
  }
  /** قطعة ما انكتبت، وبعدها اللي ما انراجعت. */
  const unwritten = (): Job | null => finals.find((j) => j.text === null) ?? (preview?.text === null ? preview : null)
  const unreviewed = (): Job | null =>
    finals.find((j) => !j.reviewed) ?? (preview && (ending || !preview.piece.quick) && !preview.reviewed ? preview : null)

  const write = async (job: Job): Promise<void> => {
    const { piece, draft } = (current = job)
    // بعد «خلصت» المحرك السريع يكتب آخر كلامك من أوله، بدون ما يعتمد على شيء ما انراجع.
    const whole = ending && swift()
    const after = whole ? '' : settled(swift() ? job.firm : draft)
    const once = (): Promise<string> =>
      transcribe(slice(piece), !whole, after, draft, (words) => {
        if (current !== job) return
        job.fresh = words
        show(true)
      })
    const text = await once().catch(once)
    // وقّفناها لأن قطعة أحدث حلّت محلها؟ نصها ناقص وما نحتاجه.
    if (current !== job) return
    job.text = CREDITS.test(text) ? '' : text
    // السريع يسمع نفس السماع في الكتابة والمراجعة: إذا كتبه كله من أوله فهذي مراجعته.
    job.reviewed = swift() && after === ''
    const same = agreed(draft, job.text)
    if (same.length > job.firm.length) job.firm = same
    show(false)
  }
  /** المراجعة تتبدل مرة وحدة لما تكمل، عشان ما يتحرك النص قدامك. */
  const check = async (job: Job): Promise<void> => {
    const mine = (review = { job, dropped: false })
    // إذا تعطلت يبقى اللي انكتب.
    const text = await transcribe(slice(job.piece), false, '', textOf(job), () => undefined).catch(() => null)
    review = null
    if (mine.dropped) return
    job.reviewed = true
    if (text === null) return
    job.firm = job.text = CREDITS.test(text) ? '' : text
    show(false)
  }
  const run = (): Promise<void> => {
    if (running || !(unwritten() ?? unreviewed())) return running ?? Promise.resolve()
    return (running = (async () => {
      try {
        while (!cancelled && !ending) {
          const job = unwritten()
          const old = job ? null : unreviewed()
          if (job) await write(job)
          else if (old) await check(old)
          else return
        }
      } finally {
        running = current = null
      }
    })())
  }
  const dropReview = (): void => {
    if (!review || review.dropped) return
    review.dropped = true
    send({ type: 'drop' })
  }
  // خطأ أثناء الكلام ما يوقف التسجيل: القطعة تنعاد عند «خلصت».
  const add = (piece: Piece): void => {
    let job = preview
    if (job && piece.review) {
      // نفس الكلام وبعده سكوت: ما نكتبه مرة ثانية.
      job.piece = piece
      job.reviewed = false
    } else {
      if (job && current === job) {
        current = null
        send({ type: 'drop' })
      }
      if (review?.job === job) dropReview()
      job = { piece, text: null, draft: job ? textOf(job) : '', fresh: '', firm: job?.firm ?? '', reviewed: false }
    }
    if (piece.final) {
      finals.push(job)
      preview = null
    } else preview = job
    run().catch(() => undefined)
  }

  let done = (): void => undefined
  const drained = new Promise<void>((r) => (done = r))
  node.port.onmessage = ({ data }: MessageEvent<{ last: boolean; audio: Float32Array }>) => {
    if (data.audio.length) frames.push(data.audio)
    if (data.last) return done()
    const level = rms(data.audio)
    levels.push(Math.min(1, (level * 5) ** 0.7))
    // التحديث الجاري يكمل والجديد بعده، إلا مراجعة اللي توّك قلته في المحرك البطيء: كلامك الجديد أهم منها.
    const free = !running || (!swift() && review !== null && review.job === preview)
    const piece = segmenter.push(level) ?? (free ? segmenter.peek() : null)
    if (piece) add(piece)
  }
  context.createMediaStreamSource(stream).connect(node)

  return (live = {
    levels,
    ready: () => loaded,
    cancel: () => {
      cancelled = true
      release()
    },
    stop: async () => {
      node.port.postMessage('stop')
      // إذا انفصل المايكروفون ما يرد خيط الصوت: نكمل باللي وصل.
      await Promise.race([drained, new Promise((r) => setTimeout(r, 500))])
      release()
      const tail = segmenter.end(frames.reduce((n, f) => n + f.length, 0))
      ending = true
      if (!tail) preview = null
      else if (tail.final) add(tail)
      try {
        const deadline = performance.now() + REVIEW
        /** يرجّع false إذا خلص الوقت. */
        const inTime = (work: Promise<unknown>): Promise<boolean> =>
          Promise.race([work.then(() => true), new Promise<boolean>((r) => setTimeout(() => r(false), deadline - performance.now()))])
        if (unwritten()) {
          dropReview()
          // تحديث جاري لكلام ناقص: نتركه ونكتب الكلام كامل.
          if (current && swift()) {
            current = null
            send({ type: 'drop' })
          }
          // اللي فشل ينعاد تحت.
          await running?.catch(() => undefined)
          for (let job = unwritten(); job; job = unwritten()) await write(job)
        } else if (running) await inTime(running)
        for (let job = unreviewed(); job && swift() && !review && performance.now() < deadline; job = unreviewed()) await inTime(check(job))
        dropReview()
        cancelled = true
      } catch (e) {
        if (!shown) throw e
        return { text: shown, missed: true }
      }
      return { text: said(), missed: false }
    }
  })
}
