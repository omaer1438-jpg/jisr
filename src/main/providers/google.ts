import type { ModelInfo } from '../../shared/types'
import { googleBase, guardedFetch } from '../net'
import { blockWriter } from '../tools'
import { pieces } from '../vision'
import { AbortedError, classify } from './errors'
import { MAX_ROUNDS, type ProviderImpl, type StreamOptions, type StreamResult } from './types'

// Gemini من Google بمفتاح من Google AI Studio: واجهة generateContent مباشرة، بدون مكتبة.

interface Part {
  text?: string
  inlineData?: { mimeType: string; data: string }
  thought?: boolean
  thoughtSignature?: string
  functionCall?: { name: string; args?: unknown; id?: string }
  functionResponse?: { name: string; response: unknown; id?: string; parts?: { inlineData: { mimeType: string; data: string; displayName?: string } }[] }
}

interface Content {
  role: 'user' | 'model'
  parts: Part[]
}

interface Chunk {
  candidates?: { content?: { parts?: Part[] }; finishReason?: string }[]
  promptFeedback?: { blockReason?: string }
  usageMetadata?: { promptTokenCount?: number; candidatesTokenCount?: number; thoughtsTokenCount?: number }
  error?: { code?: number; message?: string; status?: string }
}

const REFUSED = /^(SAFETY|PROHIBITED_CONTENT|BLOCKLIST|SPII|RECITATION|IMAGE_SAFETY)$/
const NOT_CHAT = /(embedding|imagen|veo|tts|live|native-audio|image|aqa|learnlm|robotics|computer-use)/i

/** خطأ بشكل أخطاء المكتبتين، عشان يتصنف نفس الشي. */
async function httpError(res: Response): Promise<Error> {
  let message = `HTTP ${res.status}`
  let status = res.status
  try {
    const j = (await res.json()) as Chunk
    message = j.error?.message ?? message
    // Google يرجّع 400 للمفتاح الغلط.
    if (status === 400 && /API key not valid|API_KEY_INVALID/i.test(message)) status = 401
    if (status === 429 && /quota|billing/i.test(message) && /limit: 0|billing/i.test(message)) status = 402
  } catch {
    // رد بدون JSON.
  }
  return Object.assign(new Error(message), { status, headers: res.headers, apiMessage: message })
}

function request(path: string, apiKey: string, init: RequestInit = {}): Promise<Response> {
  return guardedFetch(`${googleBase}/v1beta/${path}`, {
    ...init,
    headers: { 'content-type': 'application/json', 'x-goog-api-key': apiKey, ...(init.headers ?? {}) }
  })
}

/** يقرأ بث SSE سطر سطر. */
async function* events(res: Response, signal: AbortSignal): AsyncGenerator<Chunk> {
  const reader = res.body!.getReader()
  const decoder = new TextDecoder()
  let buffer = ''
  try {
    for (;;) {
      if (signal.aborted) throw new AbortedError()
      const { value, done } = await reader.read()
      if (done) break
      buffer += decoder.decode(value, { stream: true })
      let i: number
      while ((i = buffer.indexOf('\n')) >= 0) {
        const line = buffer.slice(0, i).replace(/\r$/, '')
        buffer = buffer.slice(i + 1)
        if (!line.startsWith('data:')) continue
        const data = line.slice(5).trim()
        if (!data || data === '[DONE]') continue
        const chunk = JSON.parse(data) as Chunk
        if (chunk.error) throw Object.assign(new Error(chunk.error.message ?? 'error'), { status: chunk.error.code ?? 500, apiMessage: chunk.error.message })
        yield chunk
      }
    }
  } finally {
    reader.releaseLock()
  }
}

async function run(o: StreamOptions): Promise<StreamResult> {
  const seen = pieces(o.messages)
  const contents: Content[] = o.messages.map((m, i) => ({
    role: m.role === 'assistant' ? 'model' : 'user',
    parts: seen[i]?.map((p): Part => ('text' in p ? p : { inlineData: { mimeType: p.image.type, data: p.image.data } })) ?? [{ text: m.content }]
  }))
  const tools = o.toolbox ? [{ functionDeclarations: o.toolbox.specs.map((t) => ({
        name: t.name,
        description: t.description,
        // parametersJsonSchema يقبل JSON Schema كامل ($schema و additionalProperties وكائن بلا خصائص)،
        // فأداة إضافة وحدة ما تخرب كل محادثات Gemini.
        parametersJsonSchema: t.schema
      })) }] : undefined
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
    const res = await request(`models/${encodeURIComponent(o.model)}:streamGenerateContent?alt=sse`, o.apiKey, {
      method: 'POST',
      signal: o.signal,
      body: JSON.stringify({
        contents,
        ...(o.system ? { systemInstruction: { parts: [{ text: o.system }] } } : {}),
        ...(tools ? { tools } : {}),
        generationConfig: {
          ...(o.maxOutput ? { maxOutputTokens: o.maxOutput } : {}),
          ...(o.effort ? { thinkingConfig: { thinkingLevel: o.effort } } : {})
        }
      })
    })
    if (!res.ok) throw await httpError(res)

    // أجزاء رد النموذج كاملة، مع تواقيع التفكير، ترجع له مثل ما هي في الجولة الجاية.
    const parts: Part[] = []
    let gap = text.length > 0
    for await (const chunk of events(res, o.signal)) {
      if (chunk.promptFeedback?.blockReason) refused = true
      const c = chunk.candidates?.[0]
      for (const p of c?.content?.parts ?? []) {
        parts.push(p)
        if (p.text && !p.thought) {
          if (gap && !text.endsWith('\n\n')) add('\n\n')
          gap = false
          add(p.text)
        }
      }
      if (c?.finishReason && REFUSED.test(c.finishReason)) refused = true
      if (chunk.usageMetadata) {
        tokensIn = Math.max(tokensIn, chunk.usageMetadata.promptTokenCount ?? 0)
        tokensOut = Math.max(tokensOut, (chunk.usageMetadata.candidatesTokenCount ?? 0) + (chunk.usageMetadata.thoughtsTokenCount ?? 0))
      }
    }
    if (o.signal.aborted) throw new AbortedError()

    const calls = parts.filter((p) => p.functionCall)
    if (!o.toolbox || calls.length === 0) return { text: text.trimEnd(), tokensIn, tokensOut, refused }
    if (round >= MAX_ROUNDS) {
      block('*وقف هنا: وصل حد استخدام الأدوات في رد واحد. قل «كمّل» إذا تبيه يواصل.*')
      return { text: text.trimEnd(), tokensIn, tokensOut, refused }
    }
    contents.push({ role: 'model', parts })
    const answers: Part[] = []
    const shown: Part[] = []
    for (const p of calls) {
      const call = p.functionCall!
      const r = await o.toolbox.call(call.name, call.args ?? {}, block)
      if (o.signal.aborted) throw new AbortedError()
      const images = (r.images ?? []).map((p) => ({ inlineData: { mimeType: p.type, data: p.data } }))
      // من Gemini 3 الصور داخل رد الأداة نفسه. الأقدم يستلمها بعده.
      const inside = images.length > 0 && versionOf(o.model) >= 3
      if (!inside) shown.push(...images)
      answers.push({ functionResponse: { name: call.name, ...(call.id ? { id: call.id } : {}), response: r.error ? { error: r.text } : { result: r.text }, ...(inside ? { parts: images } : {}) } })
    }
    contents.push({ role: 'user', parts: [...answers, ...shown] })
  }
}

interface ApiModel {
  name: string
  displayName?: string
  inputTokenLimit?: number
  outputTokenLimit?: number
  supportedGenerationMethods?: string[]
  thinking?: boolean
}

/** رقم إصدار Gemini من اسمه، للترتيب: gemini-3.5-pro قبل gemini-3-pro. */
const versionOf = (id: string): number => Number(/^gemini-(\d+(?:\.\d+)?)/.exec(id)?.[1] ?? 0)

export const google: ProviderImpl = {
  async stream(o: StreamOptions): Promise<StreamResult> {
    try {
      return await run(o)
    } catch (err) {
      throw classify(err, o.signal, o.model)
    }
  },

  async listModels(apiKey: string): Promise<ModelInfo[]> {
    const signal = new AbortController().signal
    try {
      const res = await request('models?pageSize=1000', apiKey)
      if (!res.ok) throw await httpError(res)
      const list = ((await res.json()) as { models?: ApiModel[] }).models ?? []
      return list
        .map((m) => ({ ...m, id: m.name.replace(/^models\//, '') }))
        .filter((m) => /^gemini-/.test(m.id) && !NOT_CHAT.test(m.id) && (m.supportedGenerationMethods ?? []).includes('generateContent'))
        .sort((x, y) => versionOf(y.id) - versionOf(x.id) || Number(/-pro/.test(y.id)) - Number(/-pro/.test(x.id)) || x.id.localeCompare(y.id))
        .map((m) => ({
          id: m.id,
          label: m.displayName || m.id,
          maxInput: m.inputTokenLimit ?? null,
          maxOutput: m.outputTokenLimit ?? null,
          // Gemini 3 وما بعده: مستوى التفكير منخفض أو عالي.
          efforts: m.thinking && versionOf(m.id) >= 3 ? ['low', 'high'] : []
        }))
    } catch (err) {
      throw classify(err, signal, '')
    }
  },

  defaultModel(models: ModelInfo[]): string {
    // أحدث Pro ثابت، بعده أحدث أي شيء.
    const stable = models.filter((m) => !/preview|exp|latest/i.test(m.id))
    return stable.find((m) => /-pro$/.test(m.id))?.id ?? stable[0]?.id ?? models[0]?.id ?? 'gemini-2.5-pro'
  }
}
