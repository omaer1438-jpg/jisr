import { finishMessage, getProfile, insertMessage, touchThread } from '../repo'
import type { Message } from '../../shared/types'
import { UserError } from '../errors'
import { emit } from '../events'
import { VIDEO_KEY } from '../features'
import { keepMedia } from '../media'
import { googleBase, guardedFetch } from '../net'
import { readKey } from '../vault'
import { text, visible, type Tool } from './types'

// توليد الفيديو بمفتاح Google Gemini حقك (Gemini Omni). ياخذ دقايق، فيشتغل لحاله ويجيك في نفس المحادثة.

const MODEL = 'gemini-omni-1.2-flash'
/** سعر Google المعلن لدقة 720p، للتقدير فقط. */
const PER_SECOND = 0.07
const MINUTE = 60_000

type Json = Record<string, unknown>
const obj = (v: unknown): Json => (v && typeof v === 'object' ? (v as Json) : {})
const running = new Set<AbortController>()

export function stopVideos(): void {
  for (const c of running) c.abort()
}

async function call(key: string, path: string, signal: AbortSignal, body?: object): Promise<Response> {
  let res: Response
  try {
    res = await guardedFetch(`${googleBase}${path}`, {
      method: body ? 'POST' : 'GET',
      headers: { 'x-goog-api-key': key, ...(body ? { 'content-type': 'application/json' } : {}) },
      body: body ? JSON.stringify(body) : undefined,
      // ما نتبع أي تحويل لعنوان ثانٍ: المفتاح ما يروح إلا لـ Google.
      redirect: 'manual',
      signal
    })
  } catch {
    throw new UserError(signal.aborted ? 'توقف توليد الفيديو.' : 'انقطع الاتصال بـ Google. جرّب مرة ثانية.')
  }
  if (res.status < 400) return res
  const why = String(obj(obj(await res.json().catch(() => null))['error'])['message'] ?? '').slice(0, 300)
  if (/api key not valid|API_KEY_INVALID/i.test(why) || res.status === 401) throw new UserError('مفتاح Google غير صالح.')
  if (res.status === 403) throw new UserError(`مفتاح Google ما عنده صلاحية للفيديو. ${why}`)
  if (res.status === 429) throw new UserError('وصل مفتاح Google لحده، أو ما فيه رصيد. الفيديو يحتاج حسابًا مدفوعًا عند Google.')
  if (res.status >= 500) throw new UserError('Google ما يستجيب الآن. جرّب بعد قليل.')
  throw new UserError(`رفض Google الطلب: ${why || res.status}`)
}

/** يتأكد من المفتاح قبل حفظه، بدون توليد شيء. */
export async function checkVideoKey(key: string): Promise<void> {
  await call(key, '/v1beta/models?pageSize=1', AbortSignal.timeout(30_000))
}

function found(interaction: Json): Json | null {
  for (const step of (interaction['steps'] as unknown[] | undefined) ?? []) {
    if (obj(step)['type'] !== 'model_output') continue
    for (const c of (obj(step)['content'] as unknown[] | undefined) ?? []) if (obj(c)['type'] === 'video') return obj(c)
  }
  return null
}

const wait = (ms: number, signal: AbortSignal): Promise<void> =>
  new Promise((resolve, reject) => {
    const t = setTimeout(resolve, ms)
    signal.addEventListener('abort', () => (clearTimeout(t), reject(new UserError('توقف توليد الفيديو.'))), { once: true })
  })

async function make(key: string, input: { prompt: string; seconds: number; portrait: boolean }, signal: AbortSignal): Promise<Buffer> {
  const made = obj(
    await (
      await call(key, '/v1beta/interactions', signal, {
        model: MODEL,
        input: input.prompt,
        response_format: { type: 'video', aspect_ratio: input.portrait ? '9:16' : '16:9', duration: `${input.seconds}s`, delivery: 'uri' }
      })
    ).json()
  )
  const video = found(made)
  if (!video) throw new UserError('ما طلع فيديو. غالبًا رفضت Google الوصف، فغيّره وجرّب.')
  if (typeof video['data'] === 'string') return Buffer.from(video['data'], 'base64')
  const id = /\/files\/([\w-]+)/.exec(String(video['uri'] ?? ''))?.[1]
  if (id) {
    for (;;) {
      const state = obj(await (await call(key, `/v1beta/files/${id}`, signal)).json())['state']
      if (state === 'ACTIVE') break
      if (state === 'FAILED') throw new UserError('ما كمل الفيديو عند Google. جرّب مرة ثانية.')
      await wait(5_000, signal)
    }
    const res = await call(key, `/v1beta/files/${id}:download?alt=media`, signal)
    if (res.status === 200) return Buffer.from(await res.arrayBuffer())
  }
  // بديل حسب توثيق Google: نفس الطلب يرجّع الفيديو كاملًا داخله.
  const again = /^[\w-]+$/.test(String(made['id'])) ? found(obj(await (await call(key, `/v1beta/interactions/${String(made['id'])}`, signal)).json())) : null
  if (typeof again?.['data'] === 'string') return Buffer.from(again['data'], 'base64')
  throw new UserError('جهز الفيديو عند Google لكن ما قدرت أنزّله.')
}

export const videoTool: Tool = {
  name: 'generate_video',
  description:
    'Generate a short video with sound from a description. It runs in the background and appears in this conversation when ready, after a few minutes. Costs the user money, so call it only when they ask for a video.',
  schema: {
    type: 'object',
    properties: {
      prompt: { type: 'string', description: 'What happens in the video, in detail.' },
      seconds: { type: 'integer', description: '3 to 15. Default 8.' },
      portrait: { type: 'boolean', description: 'Vertical video for phones. Default is horizontal.' }
    },
    required: ['prompt']
  },
  prepare: (i, ctx) => {
    const prompt = text(i['prompt']).trim()
    if (!prompt || prompt.length > 10_000) throw new UserError('Write a prompt of up to 10,000 characters.')
    const seconds = Math.min(15, Math.max(3, Number(i['seconds'] ?? 8)))
    const portrait = i['portrait'] === true
    return {
      consent: 'each',
      preview: `${visible(prompt)}\n\n${seconds} ثانية، ${portrait ? 'طولي' : 'عرضي'}. التكلفة التقريبية ${(seconds * PER_SECOND).toFixed(2)} دولار على حسابك في Google.`,
      run: async () => {
        const key = await readKey(VIDEO_KEY)
        if (!key) throw new UserError('The Google key is missing. The user can add it in settings.')
        const msg = insertMessage({ threadId: ctx.threadId, role: 'assistant', content: 'أجهّز الفيديو، ياخذ دقايق', profileId: ctx.profileId, provider: getProfile(ctx.profileId)?.provider ?? null, status: 'streaming' })
        emit({ type: 'message', message: msg })
        const c = new AbortController()
        running.add(c)
        const timer = setTimeout(() => c.abort(), 20 * MINUTE)
        void make(key, { prompt, seconds, portrait }, c.signal)
          .then(
            async (data) => finishMessage(msg.id, { content: await keepMedia(data, 'mp4', prompt), status: 'done' }),
            (e: unknown) => finishMessage(msg.id, { content: '', status: 'error', error: e instanceof UserError ? e.message : 'ما كمل الفيديو. جرّب مرة ثانية.' })
          )
          .then((m: Message | null) => {
            // المحادثة انحذفت وهو يشتغل.
            if (!m) return
            touchThread(ctx.threadId)
            emit({ type: 'message', message: m })
          })
          // جسر يقفل.
          .catch(() => undefined)
          .finally(() => {
            clearTimeout(timer)
            running.delete(c)
          })
        return 'The video is being generated in the background. It will appear in this conversation by itself when ready. Tell the user it takes a few minutes.'
      }
    }
  }
}
