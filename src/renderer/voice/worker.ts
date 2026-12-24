import { env, LogitsProcessor, LogitsProcessorList, pipeline, type AutomaticSpeechRecognitionPipeline, type Tensor } from '@huggingface/transformers'
import mjs from 'onnxruntime-web/ort-wasm-simd-threaded.asyncify.mjs?url'
import wasm from 'onnxruntime-web/ort-wasm-simd-threaded.asyncify.wasm?url'
import { limit, stuck, type VoiceReply, type VoiceRequest } from '../../shared/voice'

// المحرك الاحتياطي: خيط داخل النافذة يحمّل نموذج Whisper على WebGPU. يشتغل إذا المحرك السريع (src/main/voice-engine.ts) مو موجود أو تعطّل.

// كل شيء محلي: لا تنزيل ولا تخزين مؤقت من داخل الواجهة.
env.allowRemoteModels = false
env.allowLocalModels = true
env.localModelPath = 'jisr-voice://model/'
env.useBrowserCache = false
env.useWasmCache = false
const onnx = env.backends.onnx as { wasm?: { wasmPaths?: unknown; numThreads?: number } }
if (onnx.wasm) onnx.wasm.wasmPaths = { mjs: new URL(mjs, import.meta.url).href, wasm: new URL(wasm, import.meta.url).href }

const scope = self as unknown as { postMessage(m: VoiceReply): void; onmessage: ((e: MessageEvent<VoiceRequest>) => void) | null }

const RATE = 16_000
/** أول رموز Whisper: عربي، مكتوب كما قيل، بدون توقيت. */
const START = [50258, self.name === 'en' ? 50259 : 50272, 50360, 50364]
/** رمز «انتهى النص». */
const END = 50257
let dropped = false

/** المكتبة تتجاهل stopping_criteria مع Whisper، فنوقفه بفرض رمز النهاية. وإذا علّق يكرر نفس الكلمة نطلّعه منها. */
class Guard extends LogitsProcessor {
  constructor(private heard: (ids: bigint[]) => void) {
    super()
  }
  _call(ids: bigint[][], logits: Tensor): Tensor {
    const scores = logits.data as Float32Array
    if (dropped) {
      scores.fill(-Infinity)
      scores[END] = 0
      return logits
    }
    this.heard(ids[0])
    const again = stuck(ids[0])
    if (again !== null && Number(again) !== END) scores[Number(again)] = -Infinity
    return logits
  }
}

/** كم ثانية يسمع: كل ما قلّت صار أسرع، وأقل من ١٢ يخرّف. النموذج اللي طوله ثابت ياخذ ٣٠ دائمًا. */
function listen(run: AutomaticSpeechRecognitionPipeline, seconds: number, quick: boolean): number {
  const { sessions } = run.model as unknown as { sessions: { model: { inputMetadata?: readonly { shape?: readonly (number | string)[] }[] } } }
  if (typeof sessions.model.inputMetadata?.[0]?.shape?.[2] !== 'string') return 30
  return Math.min(30, quick ? Math.max(12, Math.ceil(seconds + 4)) : Math.max(15, Math.ceil(seconds + 5)))
}

type Job = Omit<Extract<VoiceRequest, { type: 'run' }>, 'type' | 'draft'>

async function write(run: AutomaticSpeechRecognitionPipeline, { id, audio, quick, after }: Job): Promise<string> {
  const seconds = audio.length / RATE
  const decode = (ids: bigint[]): string => run.tokenizer.decode(ids.slice(START.length).map(Number), { skip_special_tokens: true })
  const begin = [...START, ...(after ? run.tokenizer.encode(` ${after}`, { add_special_tokens: false }) : [])]
  let sent = ''
  const guard = new LogitsProcessorList()
  guard.push(
    new Guard((ids) => {
      if (ids.length <= begin.length) return
      // آخر كلمة ممكن ناقصة: ننتظر اللي بعدها.
      const text = decode(ids).replace(/\S*$/, '').trim()
      if (text.length > sent.length) scope.postMessage({ type: 'text', id, text: (sent = text), done: false })
    })
  )
  const extract = run.processor.feature_extractor as unknown as (a: Float32Array, o: { max_length: number }) => Promise<{ input_features: Tensor }>
  const { input_features } = await extract(audio, { max_length: listen(run, seconds, quick) * RATE })
  const model = run.model as unknown as { generate(o: object): Promise<Tensor> }
  const out = await model.generate({ inputs: input_features, decoder_input_ids: begin, logits_processor: guard, max_new_tokens: limit(seconds) })
  return decode((out.tolist() as bigint[][])[0]).trim()
}

let model: Promise<AutomaticSpeechRecognitionPipeline> | null = null
const load = (): Promise<AutomaticSpeechRecognitionPipeline> =>
  (model ??= (async () => {
    const run = (await pipeline('automatic-speech-recognition', 'whisper', { device: 'webgpu', dtype: 'q4f16' })) as AutomaticSpeechRecognitionPipeline
    // أول تشغيل يجهّز برامج كرت الشاشة وياخذ ثانية زيادة: نخلصها قبل كلامك.
    await run(new Float32Array(RATE), { language: 'arabic', task: 'transcribe', max_new_tokens: 4 })
    return run
  })())

const why = (e: unknown): string => (e instanceof Error ? e.message : String(e))

let line: Promise<void> = Promise.resolve()

scope.onmessage = ({ data }) => {
  if (data.type === 'load') {
    load().then(
      () => scope.postMessage({ type: 'ready' }),
      (e) => scope.postMessage({ type: 'error', id: null, message: why(e) })
    )
    return
  }
  // نصه ما عاد له حاجة: يوقف بدل ما يأخر اللي بعده.
  if (data.type === 'drop') {
    dropped = true
    return
  }
  // بالدور: طلبين مع بعض على نفس النموذج يأخرون بعض، والجديد يلغي إيقاف القديم.
  line = line.then(async () => {
    try {
      const run = await load()
      dropped = false
      scope.postMessage({ type: 'text', id: data.id, text: await write(run, data), done: true })
    } catch (e) {
      scope.postMessage({ type: 'error', id: data.id, message: why(e) })
    }
  })
}
