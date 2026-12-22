import { ProviderStop, UserError } from '../errors'

/** شكل الأخطاء المشترك في مكتبتي Anthropic و OpenAI. */
interface ApiLikeError {
  name?: string
  status?: number
  headers?: Headers
  code?: string | null
  type?: string | null
  message?: string
  apiMessage?: string | null
  error?: unknown
}

export class AbortedError extends Error {
  constructor() {
    super('aborted')
    this.name = 'AbortedError'
  }
}

const MINUTE = 60_000

/** كم ننتظر قبل المحاولة التالية، من ترويسات الرد إن وُجدت. */
export function retryAfterMs(headers: Headers | undefined): number {
  if (!headers || typeof headers.get !== 'function') return MINUTE
  const ms = Number(headers.get('retry-after-ms'))
  if (Number.isFinite(ms) && ms > 0) return ms
  const raw = headers.get('retry-after')
  if (raw) {
    const seconds = Number(raw)
    if (Number.isFinite(seconds)) return Math.max(0, seconds * 1000)
    const at = Date.parse(raw)
    if (!Number.isNaN(at)) return Math.max(0, at - Date.now())
  }
  return MINUTE
}

function detail(e: ApiLikeError): string {
  const text = e.apiMessage ?? e.message ?? ''
  return text.length > 300 ? `${text.slice(0, 300)}…` : text
}

/**
 * يحوّل خطأ المزوّد إلى: إيقاف من المستخدم، أو توقف الحساب (يبدأ التحويل)،
 * أو خطأ واضح بالعربية.
 */
export function classify(err: unknown, signal: AbortSignal, model: string): Error {
  if (signal.aborted) return new AbortedError()
  if (err instanceof UserError || err instanceof ProviderStop || err instanceof AbortedError) return err
  const e = (err ?? {}) as ApiLikeError
  if (e.name === 'APIUserAbortError' || e.name === 'AbortError') return new AbortedError()

  const status = typeof e.status === 'number' ? e.status : undefined
  const text = `${e.apiMessage ?? ''} ${e.message ?? ''}`

  if (status === undefined) {
    // لا رد من الخادم: انقطاع اتصال أو مهلة.
    if (/blocked connection/.test(text)) return new UserError('رفضت قائمة السماح هذا الاتصال.')
    return new ProviderStop('down', 'المزوّد لا يستجيب الآن، أو الإنترنت مقطوع.', MINUTE)
  }
  if (status === 401) return new UserError('المفتاح غير صالح أو انتهت صلاحيته. حدّثه من الإعدادات.')
  if (status === 403) return new UserError(`هذا المفتاح لا يملك صلاحية لهذا الطلب. ${detail(e)}`.trim())
  if (status === 402 || e.type === 'billing_error' || e.code === 'insufficient_quota' || /credit balance|insufficient_quota|billing/i.test(text)) {
    return new ProviderStop('quota', 'انتهى رصيد هذا المفتاح.', 30 * MINUTE)
  }
  if (status === 429) return new ProviderStop('rate', 'وصل هذا الحساب لحد الطلبات.', retryAfterMs(e.headers))
  if (status === 404) return new UserError(`النموذج «${model}» غير متاح لهذا المفتاح. اختر نموذجًا آخر من مربع الكتابة.`)
  if (status === 529 || status >= 500) return new ProviderStop('down', 'المزوّد مضغوط أو معطّل الآن.', retryAfterMs(e.headers))
  return new UserError(`رفض المزوّد الطلب: ${detail(e)}`)
}
