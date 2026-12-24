import { translator } from '../shared/translate'

/** اللغة تنعرف قبل ما تبدأ الواجهة، وتغييرها يعيد تشغيل جسر. */
export const language = globalThis.window?.jisr?.language ?? 'ar'
export const rtl = language === 'ar'
export const __t = translator(language)
