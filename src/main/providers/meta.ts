import { metaBase } from '../net'
import { compatible } from './openai'

// Muse من Meta بمفتاح من dev.meta.ai: نفس صيغة OpenAI على api.meta.ai.

const CHAT = /^muse-(spark|wonder|ember)-/i
const NOT_CHAT = /-contributor$/i
const version = (id: string): number => Number(/-(\d+(?:\.\d+)?)$/.exec(id)?.[1] ?? 0)

// Muse Spark: من منخفض لأقصى. «max» بس على 1.3 وما بعده.
export const museEfforts = (id: string): string[] => (/^muse-spark-/.test(id) ? ['low', 'medium', 'high', 'xhigh', ...(version(id) >= 1.3 ? ['max'] : [])] : [])

export const meta = compatible({
  base: metaBase,
  chat: (id) => CHAT.test(id) && !NOT_CHAT.test(id),
  efforts: museEfforts,
  defaultModel(models) {
    const spark = models.filter((m) => /^muse-spark-/.test(m.id)).sort((a, b) => version(b.id) - version(a.id))
    return spark[0]?.id ?? models[0]?.id ?? 'muse-spark-1.3'
  }
})
