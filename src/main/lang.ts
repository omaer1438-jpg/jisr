import { app } from 'electron'
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { translator, type Language } from '../shared/translate'

// اللغة في ملف صغير لحالها، لأن النصوص الثابتة تنعرف قبل ما تنفتح قاعدة البيانات.
const file = (): string => join(app.getPath('userData'), 'language')

function saved(): Language {
  try {
    return readFileSync(file(), 'utf8').trim() === 'en' ? 'en' : 'ar'
  } catch {
    return 'ar'
  }
}

export const language = saved()
export const __t = translator(language)
export const saveLanguage = (to: Language): void => writeFileSync(file(), to, 'utf8')
