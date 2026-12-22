import { app } from 'electron'

// قائمة السماح: العملية الرئيسية لا تتصل إلا بهذه العناوين. أي اتصال آخر يُرفض.
export const ALLOWED_HOSTS = ['api.anthropic.com', 'api.openai.com']

/** عنوان الفيديو من Google: مسموح فقط وأنت حاط مفتاحه ومشغّل الميزة. */
export const GOOGLE_HOST = 'generativelanguage.googleapis.com'
let google = false
export const allowGoogle = (on: boolean): void => void (google = on)
export const googleAllowed = (): boolean => google
/** حساب Gemini بمفتاح: نفس العنوان، مسموح وأنت حاط الحساب (أو تضيفه الحين). */
let googleChat = false
export const allowGoogleChat = (on: boolean): void => void (googleChat = on)
export const googleOpen = (): boolean => google || googleChat

/** Muse من Meta بمفتاح: مسموح بس وأنت حاط حساب Muse (أو تضيفه الحين). */
export const META_HOST = 'api.meta.ai'
let metaChat = false
export const allowMetaChat = (on: boolean): void => void (metaChat = on)
export const metaOpen = (): boolean => metaChat

/**
 * للاختبارات فقط: خادم وهمي محلي يقلّد واجهتي Anthropic و OpenAI.
 * لا يعمل في النسخة المحزّمة أبدًا.
 */
export const testApiBase: string | null =
  !app.isPackaged && process.env['JISR_TEST_API_BASE'] ? process.env['JISR_TEST_API_BASE'] : null

export const googleBase = testApiBase ? `${testApiBase}/google` : `https://${GOOGLE_HOST}`
export const metaBase = (): string => (testApiBase ? `${testApiBase}/meta/v1` : `https://${META_HOST}/v1`)

function isAllowed(url: URL): boolean {
  if (url.pathname.startsWith('/google/') && testApiBase && !googleOpen()) return false
  if (url.pathname.startsWith('/meta/') && testApiBase && !metaChat) return false
  if (url.protocol === 'https:' && (ALLOWED_HOSTS.includes(url.hostname) || (googleOpen() && url.hostname === GOOGLE_HOST) || (metaChat && url.hostname === META_HOST)) && (url.port === '' || url.port === '443')) {
    return true
  }
  if (testApiBase) {
    const base = new URL(testApiBase)
    return url.origin === base.origin && (base.hostname === '127.0.0.1' || base.hostname === 'localhost')
  }
  return false
}

/** fetch يرفض أي عنوان خارج قائمة السماح. يُمرَّر لمكتبتي المزوّدين. */
export const guardedFetch = (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
  const raw = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
  const url = new URL(raw)
  if (!isAllowed(url)) {
    return Promise.reject(new Error(`blocked connection to ${url.host}`))
  }
  return fetch(input, init)
}

/** للاختبارات فقط: مهام التكملة والجدولة تعمل كل جزء من الثانية بدل الانتظار الطويل. */
export const fastJobs: boolean = !app.isPackaged && process.env['JISR_TEST_FAST_JOBS'] === '1'
