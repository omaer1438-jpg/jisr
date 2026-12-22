import type { Provider } from './types'

// الذكر في الرسالة: @Claude و@ChatGPT، أو اسم حساب من حساباتك مثل @العمل.

export interface Mention {
  index: number
  length: number
  /** ‎@Claude أو ‎@ChatGPT: أي حساب من هذا المزوّد. */
  provider: Provider | null
  /** ‎@الاسم: حساب محدد. */
  name: string | null
}

const escape = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

export function findMentions(text: string, names: string[]): Mention[] {
  // الأطول أولًا: «العمل الجديد» قبل «العمل».
  const own = [...new Set(names)].filter(Boolean).sort((a, b) => b.length - a.length)
  const named = own.length ? own.map(escape).join('|') : '(?!)'
  const pattern = new RegExp(`@(?:(Claude|ChatGPT|Gemini|Muse)|(${named}))(?![\\p{L}\\p{N}_])`, 'gu')
  const out: Mention[] = []
  for (const m of text.matchAll(pattern)) {
    out.push({
      index: m.index ?? 0,
      length: m[0].length,
      provider: m[1] ? (m[1] === 'Claude' ? 'anthropic' : m[1] === 'Gemini' ? 'google' : m[1] === 'Muse' ? 'meta' : 'openai') : null,
      name: m[2] ?? null
    })
  }
  return out
}
