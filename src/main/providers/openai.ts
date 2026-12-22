import OpenAI from 'openai'
import type { ModelInfo } from '../../shared/types'
import { ProviderStop, UserError } from '../errors'
import { guardedFetch, testApiBase } from '../net'
import { AbortedError, classify } from './errors'
import { blockWriter } from '../tools'
import { dataUrl, pieces } from '../vision'
import { MAX_ROUNDS, type ProviderImpl, type StreamOptions, type StreamResult } from './types'

// نماذج لا تعمل في المحادثة النصية عبر chat/completions.
const NOT_CHAT =
  /(audio|realtime|tts|transcribe|whisper|image|dall-e|embedding|moderation|search|instruct|davinci|babbage|codex|computer-use|deep-research|sora|-pro\b)/i
/** نماذج قديمة نص فقط: الصورة تفشّل الطلب كله، فيوصلها اسمها بس. */
const TEXT_ONLY = /^(gpt-3\.5|gpt-4(-32k|-\d{4})*(-preview)?$|gpt-4-turbo-preview|o1-mini|o3-mini)/i
const IMAGE_MODEL = 'gpt-image-2.6-flare'
const CHAT = /^(gpt-|chatgpt-|o\d)/i
// قائمة OpenAI ما تذكر مستويات الجهد. هذي الثلاثة تقبلها كل نماذج التفكير.
const THINKS = /^(gpt-([5-9]|\d\d)(?!.*chat)|o[3-9])/i

const OPENAI_BASE = (): string => (testApiBase ? `${testApiBase}/openai/v1` : 'https://api.openai.com/v1')

function client(apiKey: string, baseURL = OPENAI_BASE()): OpenAI {
  return new OpenAI({
    apiKey,
    // لا نأخذ مؤسسة أو مشروع أو عنوانًا من متغيرات البيئة.
    organization: null,
    project: null,
    baseURL,
    fetch: guardedFetch,
    maxRetries: 1,
    timeout: 10 * 60 * 1000
  })
}

/** مع الأدوات: واجهة Responses، لأن نماذج OpenAI الجديدة ما تستخدم الأدوات إلا منها. بدون حفظ عند OpenAI. */
async function streamWithTools(o: StreamOptions, toolbox: NonNullable<StreamOptions['toolbox']>, base: string): Promise<StreamResult> {
  const c = client(o.apiKey, base)
  const seen = pieces(o.messages, !TEXT_ONLY.test(o.model))
  const input: OpenAI.Responses.ResponseInput = o.messages.map((m, i) =>
    seen[i]
      ? { role: 'user', content: seen[i].map((p) => ('text' in p ? { type: 'input_text', text: p.text } : { type: 'input_image', image_url: dataUrl(p.image), detail: 'auto' })) }
      : { role: m.role, content: m.content }
  )
  const tools = toolbox.specs.map((t) => ({ type: 'function' as const, name: t.name, description: t.description, parameters: t.schema, strict: false }))
  let text = ''
  let tokensIn = 0
  let tokensOut = 0
  let refused = false
  const add = (t: string): void => {
    text += t
    o.onToken(t)
  }
  const block = blockWriter(() => text, add)
  for (let round = 1; ; round++) {
    const stream = await c.responses.create(
      {
        model: o.model,
        instructions: o.system || undefined,
        input,
        tools,
        stream: true,
        store: false,
        include: ['reasoning.encrypted_content'],
        ...(o.effort ? { reasoning: { effort: o.effort as OpenAI.ReasoningEffort } } : {})
      },
      { signal: o.signal }
    )
    let final: OpenAI.Responses.Response | null = null
    for await (const e of stream) {
      if (e.type === 'response.output_text.delta') add(e.delta)
      else if (e.type === 'response.refusal.delta') {
        refused = true
        add(e.delta)
      } else if (e.type === 'response.output_item.added' && e.item.type === 'message' && text && !text.endsWith('\n\n')) add('\n\n')
      else if (e.type === 'response.completed' || e.type === 'response.incomplete') final = e.response
      else if (e.type === 'response.failed') {
        const { code, message } = e.response.error ?? {}
        throw Object.assign(new Error(message ?? 'failed'), { status: code === 'rate_limit_exceeded' ? 429 : code === 'server_error' ? 500 : 400, code })
      } else if (e.type === 'error') throw Object.assign(new Error(e.message), { status: 500, code: e.code })
    }
    if (o.signal.aborted) throw new AbortedError()
    if (!final) throw Object.assign(new Error('stream ended early'), { status: 500 })
    tokensIn += final.usage?.input_tokens ?? 0
    tokensOut += final.usage?.output_tokens ?? 0
    if (final.incomplete_details?.reason === 'content_filter') refused = true
    const calls = final.output.filter((i) => i.type === 'function_call')
    if (calls.length === 0 || final.status !== 'completed') return { text: text.trimEnd(), tokensIn, tokensOut, refused }
    if (round >= MAX_ROUNDS) {
      block('*وقف هنا: وصل حد استخدام الأدوات في رد واحد. قل «كمّل» إذا تبيه يواصل.*')
      return { text: text.trimEnd(), tokensIn, tokensOut, refused }
    }
    input.push(...(final.output as OpenAI.Responses.ResponseInputItem[]))
    for (const call of calls) {
      let args: unknown = null
      try {
        args = JSON.parse(call.arguments || '{}')
      } catch {
        // toolbox يرد على النموذج بأن المدخلات غير صالحة.
      }
      const r = await toolbox.call(call.name, args, block)
      if (o.signal.aborted) throw new AbortedError()
      input.push({ type: 'function_call_output', call_id: call.call_id, output: r.error
          ? `Error: ${r.text}`
          : !r.images?.length
            ? r.text
            : TEXT_ONLY.test(o.model)
              ? 'This model cannot see images. Tell the user to pick a newer model.'
              : [{ type: 'input_text', text: r.text }, ...r.images.map((p) => ({ type: 'input_image' as const, image_url: dataUrl(p), detail: 'auto' as const }))]
      })
    }
  }
}

/** صورة من وصف. */
export async function drawImage(
  apiKey: string,
  q: { prompt: string; size: string; transparent: boolean },
  signal: AbortSignal
): Promise<{ data: Buffer; tokens: number }> {
  try {
    const r = await client(apiKey).images.generate(
      { model: IMAGE_MODEL, prompt: q.prompt, size: q.size, output_format: 'png', background: q.transparent ? 'transparent' : 'auto' },
      { signal, maxRetries: 0 }
    )
    const b64 = r.data?.[0]?.b64_json
    if (!b64) throw new UserError('ما رجعت صورة من OpenAI.')
    return { data: Buffer.from(b64, 'base64'), tokens: r.usage?.total_tokens ?? 0 }
  } catch (err) {
    const e = classify(err, signal, IMAGE_MODEL)
    // النموذج يقرأ السبب ويشرحه لك، وحسابه هو ما توقف.
    throw e instanceof ProviderStop ? new UserError(e.message) : e
  }
}

/** مزوّد بصيغة OpenAI نفسها (Responses و chat/completions)، على عنوان ثاني. */
export interface Compatible {
  base: () => string
  chat: (id: string) => boolean
  efforts: (id: string) => string[]
  defaultModel: (models: ModelInfo[]) => string
}

export function compatible(cfg: Compatible): ProviderImpl {
  return {
    async stream(o) {
      return streamOn(o, cfg.base())
    },
    async listModels(apiKey) {
      const c = client(apiKey, cfg.base())
      const found: { id: string; created: number }[] = []
      const signal = new AbortController().signal
      try {
        for await (const m of c.models.list()) if (cfg.chat(m.id)) found.push({ id: m.id, created: m.created ?? 0 })
      } catch (err) {
        throw classify(err, signal, '')
      }
      found.sort((x, y) => y.created - x.created || x.id.localeCompare(y.id))
      return found.map((m) => ({ id: m.id, label: m.id, maxOutput: null, maxInput: null, efforts: cfg.efforts(m.id) }))
    },
    defaultModel: cfg.defaultModel
  }
}

async function streamOn(o: StreamOptions, base: string): Promise<StreamResult> {
    if (o.toolbox) {
      try {
        return await streamWithTools(o, o.toolbox, base)
      } catch (err) {
        throw classify(err, o.signal, o.model)
      }
    }
    const c = client(o.apiKey, base)
    let text = ''
    let tokensIn = 0
    let tokensOut = 0
    let refused = false
    try {
      const messages: OpenAI.Chat.ChatCompletionMessageParam[] = []
      if (o.system) messages.push({ role: 'system', content: o.system })
      const seen = pieces(o.messages, !TEXT_ONLY.test(o.model))
      o.messages.forEach((m, i) =>
        messages.push(
          seen[i]
            ? { role: 'user', content: seen[i].map((p) => ('text' in p ? { type: 'text', text: p.text } : { type: 'image_url', image_url: { url: dataUrl(p.image) } })) }
            : { role: m.role, content: m.content }
        )
      )
      const stream = await c.chat.completions.create(
        { model: o.model, messages, stream: true, stream_options: { include_usage: true }, ...(o.effort ? { reasoning_effort: o.effort as OpenAI.ReasoningEffort } : {}) },
        { signal: o.signal }
      )
      for await (const chunk of stream) {
        const choice = chunk.choices[0]
        const delta = choice?.delta?.content
        if (delta) {
          text += delta
          o.onToken(delta)
        }
        const refusal = choice?.delta?.refusal
        if (refusal) {
          refused = true
          text += refusal
          o.onToken(refusal)
        }
        if (choice?.finish_reason === 'content_filter') refused = true
        if (chunk.usage) {
          tokensIn = chunk.usage.prompt_tokens ?? 0
          tokensOut = chunk.usage.completion_tokens ?? 0
        }
      }
      // مكتبة OpenAI تنهي البث بهدوء عند الإيقاف بدل أن ترمي خطأ.
      if (o.signal.aborted) throw new AbortedError()
      return { text, tokensIn, tokensOut, refused }
    } catch (err) {
      throw classify(err, o.signal, o.model)
    }
}

export const openai: ProviderImpl = compatible({
  base: OPENAI_BASE,
  chat: (id) => CHAT.test(id) && !NOT_CHAT.test(id),
  efforts: (id) => (THINKS.test(id) ? ['low', 'medium', 'high'] : []),
  defaultModel(models) {
    // أحدث نموذج رئيسي (gpt-5.5 مثلًا) قبل النسخ المصغّرة والمؤرّخة.
    const flagship = models.find((m) => /^gpt-\d+(\.\d+)?$/.test(m.id))
    return flagship?.id ?? models.find((m) => /^gpt-/.test(m.id))?.id ?? models[0]?.id ?? 'gpt-4o'
  }
})
