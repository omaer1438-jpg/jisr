import { Tokenizer } from '@huggingface/tokenizers'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import * as ort from 'onnxruntime-node'
import { limit, spell, type VoiceReply, type VoiceRequest } from '../shared/voice'

// عملية منفصلة تشغّل نموذج اللهجات على كرت الشاشة عن طريق DirectML: أسرع أربع مرات تقريبًا من تشغيله داخل النافذة.
// إذا تعطلت ما يتأثر جسر. لا تتصل بالإنترنت، والصوت ما ينحفظ.

const RATE = 16_000
/** أول رموز Whisper: عربي، مكتوب كما قيل، بدون توقيت. */
// الثاني لغة الكلام عند Whisper: إنجليزي أو عربي.
const START = [50258, process.argv[3] === 'en' ? 50259 : 50272, 50360, 50364]
const END = 50257
const VOCAB = 51866

// onnxruntime-node 1.30 يقرأ مصفوفات Float16Array الجديدة كأنها فاضية. بدونها يستخدم Uint16Array، ونفس البايتات.
delete (globalThis as { Float16Array?: unknown }).Float16Array

const [, , dir] = process.argv
const read = (path: string): string => readFileSync(join(dir, path), 'utf8')
const port = process.parentPort
const reply = (m: VoiceReply): void => port.postMessage(m)

/** كم ثانية يسمع. ثابت، لأن كرت الشاشة يجهّز برنامجه لطول واحد. أطول مقطع ١٦، والباقي صمت يحتاجه. */
const SECONDS = 20
/** أكثر رموز يكتبها مع رموز البداية. */
const LENGTH = 192
/** كم موضع نحسب كلماته في الخطوة الوحدة، من أول رمز ما تأكدنا منه. */
const WINDOW = 64

let encoder: ort.InferenceSession
let decoder: ort.InferenceSession
const open = (name: string): Promise<ort.InferenceSession> =>
  ort.InferenceSession.create(join(dir, 'fast', `${name}.onnx`), { executionProviders: ['dml'], enableMemPattern: false, logSeverityLevel: 3 })

/** الصوت كما يتوقعه Whisper: صمت لآخر النافذة، وانعكاس عند الطرفين. الطيف ينحسب على كرت الشاشة. */
async function hear(audio: Float32Array): Promise<ort.Tensor> {
  const n = SECONDS * RATE
  const x = new Float32Array(n + 240)
  x.set(audio.subarray(0, n), 200)
  for (let i = 1; i <= 200; i++) x[200 - i] = audio[i] ?? 0
  for (let i = 0; i < 40; i++) x[200 + n + i] = audio[n - 2 - i] ?? 0
  return (await encoder.run({ audio: new ort.Tensor('float32', x, [1, 1, x.length]) })).hidden
}

let tokenizer: Tokenizer
/** يمنع الرموز اللي ما هي كلام (توقيت، رموز موسيقى…). */
let bias: Uint16Array
/** سالب ما لا نهاية بصيغة fp16. */
const NEVER = 0xfc00
let dropped = false

function write(hidden: ort.Tensor, after: number[], draft: number[], most: number, words: (ids: number[]) => void): Promise<number[]> {
  const step = async (seq: number[], from: number, banned: number | null): Promise<ArrayLike<bigint>> => {
    const ids = new BigInt64Array(LENGTH).fill(BigInt(END))
    seq.forEach((v, i) => (ids[i] = BigInt(v)))
    const allow = banned === null ? bias : bias.slice()
    if (banned !== null) allow[banned] = NEVER
    const out = await decoder.run({
      input_ids: new ort.Tensor('int64', ids, [1, LENGTH]),
      hidden,
      at: new ort.Tensor('int64', BigInt64Array.from({ length: WINDOW }, (_, i) => BigInt(Math.min(from + i, LENGTH - 1))), [WINDOW]),
      bias: new ort.Tensor('float16', allow, [VOCAB])
    })
    return out.tokens.data as BigInt64Array
  }
  return spell({ step, start: START, end: END, length: LENGTH, after, draft, most, words, stop: () => dropped })
}

let loading: Promise<void> | null = null
const load = (): Promise<void> =>
  (loading ??= (async () => {
    tokenizer = new Tokenizer(JSON.parse(read('tokenizer.json')), JSON.parse(read('tokenizer_config.json')))
    const b = readFileSync(join(dir, 'fast', 'bias.bin'))
    bias = new Uint16Array(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength))
    encoder = await open('encoder')
    decoder = await open('decoder')
    // أول تشغيل يجهّز برامج كرت الشاشة: نخلصه قبل كلامك.
    await write(await hear(new Float32Array(RATE)), [], [], 1, () => undefined)
    reply({ type: 'ready' })
  })())

const encode = (text: string): number[] => (text ? tokenizer.encode(` ${text}`, { add_special_tokens: false }).ids : [])
const decode = (ids: number[]): string => tokenizer.decode(ids, { skip_special_tokens: true })

type Job = Extract<VoiceRequest, { type: 'run' }>

async function transcribe({ id, audio, after, draft }: Job): Promise<string> {
  await load()
  const settled = encode(after)
  const rest = draft.startsWith(after) ? encode(draft.slice(after.length).trim()) : []
  let sent = ''
  const ids = await write(await hear(audio), settled, rest, limit(audio.length / RATE), (now) => {
    // آخر كلمة ممكن ناقصة: ننتظر اللي بعدها.
    const text = decode(now).replace(/\S*$/, '').trim()
    if (text.length > sent.length) reply({ type: 'text', id, text: (sent = text), done: false })
  })
  return decode(ids).trim()
}

function fail(id: number | null, e: unknown): void {
  reply({ type: 'error', id, message: e instanceof Error ? e.message : String(e) })
}

/** الطلبات بالدور: كرت الشاشة واحد. */
let line: Promise<unknown> = Promise.resolve()

port.on('message', ({ data }: { data: VoiceRequest }) => {
  if (data.type === 'load') load().catch((e) => fail(null, e))
  // نصه ما عاد له حاجة: يوقف بدل ما يأخر اللي بعده.
  else if (data.type === 'drop') dropped = true
  else
    line = line.then(async () => {
      try {
        dropped = false
        reply({ type: 'text', id: data.id, text: await transcribe(data), done: true })
      } catch (e) {
        fail(data.id, e)
      }
    })
})
