import { BrowserWindow } from 'electron'
import type { JisrEvent } from '../shared/types'

/** يرسل حدثًا لكل نوافذ جسر. */
export function emit(event: JisrEvent): void {
  for (const win of BrowserWindow.getAllWindows()) {
    if (!win.isDestroyed()) win.webContents.send('jisr:event', event)
  }
}

// أجزاء الرد تتجمع وتُرسل كل ٦٠ ملّي ثانية، بدل حدث لكل رمز.
const pending = new Map<string, { threadId: string; text: string }>()
let timer: NodeJS.Timeout | null = null

function flush(): void {
  timer = null
  for (const [id, p] of pending) emit({ type: 'delta', id, threadId: p.threadId, text: p.text })
  pending.clear()
}

export function emitDelta(id: string, threadId: string, text: string): void {
  const p = pending.get(id)
  if (p) p.text += text
  else pending.set(id, { threadId, text })
  if (!timer) timer = setTimeout(flush, 60)
}

/** الرسالة اكتملت: نصها الكامل يُرسل معها، فلا داعي لبقية الأجزاء. */
export function dropDelta(id: string): void {
  pending.delete(id)
}

export function toast(text: string, tone: 'info' | 'error' = 'info'): void {
  emit({ type: 'toast', text, tone })
}
