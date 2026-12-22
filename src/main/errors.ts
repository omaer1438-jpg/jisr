/** خطأ رسالته موجّهة للمستخدم كما هي (بالعربية). */
export class UserError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'UserError'
  }
}

/** سبب توقف الحساب: حد الطلبات، الرصيد، سقف الميزانية، أو المزوّد معطّل. */
export type StopReason = 'rate' | 'quota' | 'budget' | 'down'

/** الحساب متوقف مؤقتًا. هنا يبدأ التحويل للبديل أو الانتظار. */
export class ProviderStop extends Error {
  constructor(
    readonly reason: StopReason,
    message: string,
    readonly retryAfterMs: number
  ) {
    super(message)
    this.name = 'ProviderStop'
  }
}
