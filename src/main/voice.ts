import { app, protocol, session } from 'electron'
import { createHash } from 'node:crypto'
import { createReadStream, createWriteStream, existsSync, mkdirSync, renameSync, rmSync, statSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import type { VoiceStatus } from '../shared/types'
import type { VoiceRequest } from '../shared/voice'
import { UserError } from './errors'
import { MEDIA } from './media'
import { PREVIEW } from './preview'
import { emit } from './events'
import { sayToEngine } from './voiceHost'

// الكلام إلى نص على جهازك: نموذج Whisper large-v3-turbo يشتغل داخل نافذة جسر على كرت الشاشة.
// الاتصال الوحيد: تنزيل ملفات النموذج أول مرة. صوتك لا يخرج من جهازك ولا ينحفظ.

const REVISION = '360ebcde2559d60bb474678be3c1de9ef347d01a'
const SOURCE = `https://huggingface.co/onnx-community/whisper-large-v3-turbo/resolve/${REVISION}/`

/** كل ملف ببصمته: أي ملف ناقص أو متغيّر ينرفض. */
const FILES: { path: string; size: number; sha256: string }[] = [
  { path: 'config.json', size: 1332, sha256: '35cd83669f75bc2867f3b3a4461850392d5e308cd6ea951c3700539883c28df1' },
  { path: 'generation_config.json', size: 3897, sha256: '16f95291d2f47c944d3c2b19390bba7965666555c1ea2a0bdc850d1fab45612f' },
  { path: 'preprocessor_config.json', size: 340, sha256: '7ccc62c6f2765af1f3b46c00c9b5894426835a05021c8b9c01eecb6dfb542711' },
  { path: 'tokenizer.json', size: 2480617, sha256: '6d8cbd7cd0d8d5815e478dac67b85a26bbe77c1f5e0c6d76d1ce2abc0e5f21ca' },
  { path: 'tokenizer_config.json', size: 282843, sha256: '844b642c73a91359722f47b35705f7174686df33d252695d8572cf9ac03a6389' },
  { path: 'onnx/encoder_model_q4f16.onnx', size: 369974078, sha256: 'aafd3383f1aa372db0825a885730ebbbae7e34871ec0460428663c69641a63d0' },
  { path: 'onnx/decoder_model_merged_q4f16.onnx', size: 193505017, sha256: '45981cdd958a4c8e1447839850d2e6e27e30974ccbe31b4a1e5ebe9ad8965a5f' }
]
const TOTAL = FILES.reduce((n, f) => n + f.size, 0)

const SCHEME = 'jisr-voice'

/** للاختبارات فقط: مصدر محلي للملفات. */
const source = !app.isPackaged && process.env['JISR_TEST_VOICE_SOURCE'] ? process.env['JISR_TEST_VOICE_SOURCE'] : SOURCE

const dir = (): string => join(app.getPath('userData'), 'voice')
const complete = (f: { path: string; size: number }): boolean => {
  const file = join(dir(), f.path)
  return existsSync(file) && statSync(file).size === f.size
}

/**
 * نسخة متدرّبة على اللهجات العربية (السعودي والخليجي أقواها)، بنفس قاموس النموذج الأصلي:
 * oddadmix/whisper-large-v3-turbo-arabic-dialectal-v2 (Apache-2.0)، مصغّرة على هذا الجهاز.
 * إذا ملفاتها موجودة في voice/dialect تشتغل بدل الأصلي، وإذا ما هي موجودة يبقى الأصلي.
 */
const DIALECT: { path: string; size: number }[] = [
  { path: 'onnx/encoder_model_q4f16.onnx', size: 684524158 },
  { path: 'onnx/decoder_model_merged_q4f16.onnx', size: 245933858 }
]
const inDialect = (f: { path: string; size: number }): { path: string; size: number } => ({ ...f, path: `dialect/${f.path}` })
/** الملفان مع بعض أو لا شيء: نصف نموذج على نصف ثانٍ يكتب كلامًا غلط. */
const dialectReady = (): boolean => DIALECT.map(inDialect).every(complete)

/**
 * نفس نموذج اللهجات مجهّز للمحرك السريع (voice-engine.ts): طول صوت ثابت، والطيف ينحسب على كرت الشاشة.
 * ينبني بـ tools/dialect-voice/fast.py. إذا ما هو موجود، أو تعطّل، يشتغل النموذج داخل النافذة كالعادة.
 */
const FAST: { path: string; size: number }[] = [
  { path: 'fast/encoder.onnx', size: 683663423 },
  { path: 'fast/decoder.onnx', size: 344653481 },
  { path: 'fast/bias.bin', size: 103732 }
]
const fastReady = (): boolean => FAST.every(complete)

/** قبل app.ready، ومرة وحدة لكل البرنامج: عناوين داخلية لملفات النموذج، وصورك وفيديوهاتك، والمعاينة المعزولة. */
export function registerSchemes(): void {
  protocol.registerSchemesAsPrivileged([
    { scheme: MEDIA, privileges: { standard: true, secure: true, stream: true } },
    { scheme: PREVIEW, privileges: { standard: true, secure: true } },
    { scheme: SCHEME, privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true, stream: true } }
  ])
}

export function setupVoice(trusted: (url: string) => boolean): void {
  protocol.handle(SCHEME, (request) => {
    const path = decodeURIComponent(new URL(request.url).pathname).replace(/^\/whisper\//, '')
    const special = dialectReady() ? DIALECT.find((x) => x.path === path) : undefined
    const f = special ? inDialect(special) : FILES.find((x) => x.path === path)
    if (!f || !complete(f)) return new Response(null, { status: 404, headers: { 'access-control-allow-origin': '*' } })
    return new Response(Readable.toWeb(createReadStream(join(dir(), f.path))) as unknown as ReadableStream, {
      headers: { 'content-length': String(f.size), 'content-type': 'application/octet-stream', 'access-control-allow-origin': '*' }
    })
  })

  // المايكروفون والنسخ لصفحة جسر فقط، وأي صلاحية ثانية (كاميرا، موقع، إشعارات…) مرفوضة.
  session.defaultSession.setPermissionRequestHandler((contents, permission, callback, details) => {
    const media = (details as { mediaTypes?: string[] }).mediaTypes ?? []
    const mic = permission === 'media' && media.length > 0 && media.every((m) => m === 'audio')
    callback(trusted(contents.getURL()) && (mic || permission === 'clipboard-sanitized-write'))
  })
}

let job: { abort: AbortController; received: number } | null = null

export function voiceStatus(): VoiceStatus {
  return { ready: FILES.every(complete), total: TOTAL, received: job?.received ?? null, fast: fastReady() }
}

/** يمرر رسالة من الواجهة للمحرك السريع. */
export function sayVoice(m: VoiceRequest): void {
  if (!fastReady()) throw new UserError('محرك الصوت السريع مو موجود.')
  if (m.type === 'run' && !(m.audio instanceof Float32Array)) throw new UserError('صوت غير مفهوم.')
  sayToEngine(dir(), m)
}

async function fetchFile(f: (typeof FILES)[number], abort: AbortController, progress: (n: number) => void): Promise<void> {
  const target = join(dir(), f.path)
  const part = `${target}.part`
  mkdirSync(dirname(target), { recursive: true })
  try {
    const res = await fetch(source + f.path, { signal: abort.signal })
    if (!res.ok || !res.body) throw new UserError('ما قدرت أنزّل ملفات الصوت. جرّب بعد قليل.')
    const hash = createHash('sha256')
    let size = 0
    await pipeline(
      Readable.fromWeb(res.body as never),
      async function* (chunks: AsyncIterable<Buffer>) {
        for await (const c of chunks) {
          size += c.length
          if (size > f.size) throw new UserError('ملف الصوت غير مطابق للأصل، فما استخدمته.')
          hash.update(c)
          progress(c.length)
          yield c
        }
      },
      createWriteStream(part)
    )
    if (size !== f.size || hash.digest('hex') !== f.sha256) throw new UserError('ملف الصوت غير مطابق للأصل، فما استخدمته.')
    renameSync(part, target)
  } finally {
    rmSync(part, { force: true })
  }
}

/** ينزّل الناقص من ملفات النموذج ويتحقق من بصماتها. */
export async function downloadVoice(): Promise<void> {
  if (job) return
  const abort = new AbortController()
  const current = { abort, received: FILES.filter(complete).reduce((n, f) => n + f.size, 0) }
  job = current
  const tell = (): void => emit({ type: 'voice', status: voiceStatus() })
  const timer = setInterval(tell, 400)
  try {
    for (const f of FILES) if (!complete(f)) await fetchFile(f, abort, (n) => (current.received += n))
  } catch (e) {
    if (e instanceof UserError) throw e
    throw new UserError(abort.signal.aborted ? 'وقّفت التنزيل.' : 'انقطع تنزيل ملفات الصوت. تأكد من الإنترنت وجرّب مرة ثانية.')
  } finally {
    clearInterval(timer)
    job = null
    tell()
  }
}

export function cancelVoiceDownload(): void {
  job?.abort.abort()
}
