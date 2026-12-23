/** JSON Schema مبسط لمدخلات الأداة. */
export interface Schema {
  type: 'object'
  properties?: Record<string, unknown>
  required?: string[]
  [k: string]: unknown
}

export interface ToolContext {
  threadId: string
  profileId: string
  signal: AbortSignal
  /** يضيف شيئًا للرد نفسه (صورة مثلًا). */
  show: (markdown: string) => void
}

/** صورة ترجعها أداة ليشوفها النموذج. data: base64. */
export interface ToolImage {
  type: string
  data: string
}

export type Input = Record<string, unknown>

/** اللي بيصير بالضبط. الموافقة على preview، و run ينفذ نفس الشيء بدون ما يقرأ المدخلات من جديد. */
export interface Plan {
  /** ask: أول مرة، وتقدر تسمح دائمًا. each: كل مرة بدون استثناء. بدونها: ما يسأل. */
  consent?: 'ask' | 'each'
  preview?: string
  /** داخل مجلد شغل المحادثة: صلاحيتها ممكن تغني عن السؤال. at: المجلد أو الملف. */
  grant?: { kind: 'edit' | 'command'; at: string; command?: string }
  run: () => Promise<string | { text: string; images: ToolImage[] }>
}

export interface Tool {
  name: string
  description: string
  schema: Schema
  /** سطر قصير في الرد: أي ملف أو أي أمر. */
  detail?: (input: Input) => string
  /** أداة تمرّر لأداة ثانية: الموافقة والسطر في الرد على الثانية. null: ما لقتها. */
  route?: (input: Input) => { tool: Tool; input: Input } | null
  prepare: (input: Input, ctx: ToolContext) => Plan | Promise<Plan>
}

export const text = (v: unknown): string => (typeof v === 'string' ? v : '')

/** رموز مخفية تقلب اتجاه النص أو تخفيه: نعرضها مكشوفة عشان ما يظهر لك شيء غير اللي بيصير. */
export const visible = (s: string): string =>
  // eslint-disable-next-line no-control-regex
  s.replace(/[\u0000-\u0008\u000B-\u001F\u007F-\u009F\u200B-\u200F\u202A-\u202E\u2060-\u2069\uFEFF]/g, (c) =>
    c === '\r' ? '' : `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`
  )

/** تحقق بسيط من المدخلات قبل التنفيذ: النموذج ممكن يرسلها ناقصة. */
export function problem(schema: Schema, input: Input): string | null {
  for (const k of schema.required ?? []) if (input[k] === undefined) return `Missing required field: ${k}`
  for (const [k, v] of Object.entries(input)) {
    const p = schema.properties?.[k] as { type?: string; enum?: unknown[] } | undefined
    if (!p) return `Unknown field: ${k}`
    if (v === undefined || v === null) continue
    const ok =
      p.type === 'integer' ? Number.isInteger(v) : p.type === 'number' ? Number.isFinite(v) : p.type === 'array' ? Array.isArray(v) : p.type === 'object' ? typeof v === 'object' && !Array.isArray(v) : !p.type || typeof v === p.type
    if (!ok) return `Field ${k} must be ${p.type}`
    if (p.enum && !p.enum.includes(v)) return `Field ${k} must be one of: ${p.enum.join(', ')}`
  }
  return null
}
