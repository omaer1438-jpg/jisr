import { utilityProcess, type UtilityProcess } from 'electron'
import { join } from 'node:path'
import type { VoiceReply, VoiceRequest } from '../shared/voice'
import { emit } from './events'
import { language } from './lang'

// يشغّل المحرك السريع في عملية لحاله، ويمرر له صوتك ويرجّع الكلام للواجهة.

let engine: UtilityProcess | null = null

const answer = (reply: VoiceReply): void => emit({ type: 'voiceReply', reply })

export function sayToEngine(dir: string, m: VoiceRequest): void {
  if (!engine) {
    // للاختبارات فقط: محرك وهمي بدون نموذج ولا كرت شاشة.
    const file = process.env['JISR_TEST_VOICE_ENGINE'] || join(__dirname, 'voice-engine.js')
    const child = utilityProcess.fork(file, [dir, language], { serviceName: 'jisr-voice' })
    engine = child
    child.on('message', answer)
    child.on('exit', () => {
      // أقفلناه إحنا؟ ما فيه خطأ.
      if (engine !== child) return
      engine = null
      answer({ type: 'error', id: null, message: 'محرك الصوت توقف' })
    })
  }
  engine.postMessage(m)
}

/** يفضي ذاكرة كرت الشاشة. */
export function stopEngine(): void {
  const child = engine
  engine = null
  child?.kill()
}
