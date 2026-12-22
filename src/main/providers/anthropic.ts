import Anthropic from '@anthropic-ai/sdk'
import type { ModelInfo } from '../../shared/types'
import { guardedFetch, testApiBase } from '../net'
import { AbortedError, classify } from './errors'
import { blockWriter } from '../tools'
import { claudeBlocks, pieces } from '../vision'
import { MAX_ROUNDS, type ProviderImpl, type StreamOptions, type StreamResult } from './types'

const DEFAULT_MODEL = 'claude-opus-5-5'
const MAX_OUTPUT = 32_000
const LEVELS = ['low', 'medium', 'high', 'xhigh', 'max'] as const

function client(apiKey: string): Anthropic {
  return new Anthropic({
    apiKey,
    // لا نقرأ أي اعتماد آخر من البيئة: المفتاح المحفوظ في الخزنة فقط.
    authToken: null,
    baseURL: testApiBase ? `${testApiBase}/anthropic` : 'https://api.anthropic.com',
    fetch: guardedFetch,
    maxRetries: 1,
    timeout: 10 * 60 * 1000
  })
}

export const anthropic: ProviderImpl = {
  async stream(o: StreamOptions): Promise<StreamResult> {
    const c = client(o.apiKey)
    const seen = pieces(o.messages)
    const messages: Anthropic.MessageParam[] = o.messages.map((m, i) => (seen[i] ? { role: 'user', content: claudeBlocks(seen[i]) } : m))
    const tools = o.toolbox?.specs.map((t) => ({ name: t.name, description: t.description, input_schema: t.schema, eager_input_streaming: true }))
    let text = ''
    let tokensIn = 0
    let tokensOut = 0
    const add = (t: string): void => {
      text += t
      o.onToken(t)
    }
    const block = blockWriter(() => text, add)
    try {
      for (let round = 1; ; round++) {
        const stream = c.messages.stream(
          {
            model: o.model,
            max_tokens: Math.min(MAX_OUTPUT, o.maxOutput ?? MAX_OUTPUT),
            system: o.system || undefined,
            messages,
            ...(tools ? { tools } : {}),
            ...(o.effort ? { output_config: { effort: o.effort as Anthropic.OutputConfig['effort'] } } : {}),
            // تخزين مؤقت تلقائي لبداية المحادثة: كل رد يعيد إرسال التاريخ كاملًا.
            cache_control: { type: 'ephemeral' }
          },
          { signal: o.signal }
        )
        stream.on('text', add)
        const final = await stream.finalMessage()
        if (o.signal.aborted) throw new AbortedError()
        const u = final.usage
        tokensIn += (u.input_tokens ?? 0) + (u.cache_creation_input_tokens ?? 0) + (u.cache_read_input_tokens ?? 0)
        tokensOut += u.output_tokens ?? 0
        const calls = final.content.filter((b) => b.type === 'tool_use')
        // انقطع الرد في وسط طلب الأداة؟ مدخلاتها ناقصة فما ننفذها.
        if (!o.toolbox || final.stop_reason !== 'tool_use' || calls.length === 0) {
          return { text: text.trimEnd(), tokensIn, tokensOut, refused: final.stop_reason === 'refusal' }
        }
        if (round >= MAX_ROUNDS) {
          block('*وقف هنا: وصل حد استخدام الأدوات في رد واحد. قل «كمّل» إذا تبيه يواصل.*')
          return { text: text.trimEnd(), tokensIn, tokensOut, refused: false }
        }
        // محتوى الرد يرجع كما هو، بما فيه التفكير: النموذج يحتاجه عشان يكمل.
        messages.push({ role: 'assistant', content: final.content })
        const results: Anthropic.ToolResultBlockParam[] = []
        for (const b of calls) {
          const r = await o.toolbox.call(b.name, b.input, block)
          if (o.signal.aborted) throw new AbortedError()
          results.push({ type: 'tool_result', tool_use_id: b.id, content: r.images?.length ? [{ type: 'text', text: r.text }, ...claudeBlocks(r.images.map((image) => ({ image })))] as Anthropic.ToolResultBlockParam['content'] : r.text, is_error: r.error })
        }
        messages.push({ role: 'user', content: results })
      }
    } catch (err) {
      throw classify(err, o.signal, o.model)
    }
  },

  async listModels(apiKey: string): Promise<ModelInfo[]> {
    const c = client(apiKey)
    const out: ModelInfo[] = []
    const signal = new AbortController().signal
    try {
      for await (const m of c.models.list({ limit: 100 })) {
        const can = m.capabilities?.effort
        const efforts = can?.supported ? LEVELS.filter((l) => can[l]?.supported) : []
        out.push({ id: m.id, label: m.display_name || m.id, maxOutput: m.max_tokens ?? null, maxInput: m.max_input_tokens ?? null, efforts })
      }
    } catch (err) {
      throw classify(err, signal, '')
    }
    return out
  },

  defaultModel(models: ModelInfo[]): string {
    if (models.some((m) => m.id === DEFAULT_MODEL)) return DEFAULT_MODEL
    return models[0]?.id ?? DEFAULT_MODEL
  }
}
