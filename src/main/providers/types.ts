import type { ModelInfo } from '../../shared/types'
import type { Toolbox } from '../tools'

export interface ChatMessage {
  role: 'user' | 'assistant'
  content: string
}

export interface StreamOptions {
  apiKey: string
  model: string
  /** مستوى الجهد. فارغ: تلقائي النموذج. */
  effort?: string | null
  /** أقصى طول للرد إذا عرفناه من قائمة النماذج. */
  maxOutput: number | null
  system?: string
  messages: ChatMessage[]
  signal: AbortSignal
  onToken: (text: string) => void
  /** أدوات جسر لهذا الرد، إذا فيه شيء شغال منها. */
  toolbox?: Toolbox
}

/** حد لعدد مرات استخدام الأدوات في رد واحد، عشان ما يدور ويصرف بلا نهاية. */
export const MAX_ROUNDS = 60

export interface StreamResult {
  text: string
  tokensIn: number
  tokensOut: number
  /** رفض النموذج إكمال الطلب لأسباب السلامة. */
  refused: boolean
}

/** واجهة المزوّد الموحّدة: كل مزوّد يحوّل من/إلى هذه الصيغة المحايدة. */
export interface ProviderImpl {
  stream(options: StreamOptions): Promise<StreamResult>
  listModels(apiKey: string): Promise<ModelInfo[]>
  defaultModel(models: ModelInfo[]): string
}
