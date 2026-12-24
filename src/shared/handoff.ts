import { findMentions } from './mentions'
import { canTakeOver, takeOvers } from './rules'
import type { Profile, Provider } from './types'

// «إذا وقف اليوسج عندك رح للثاني»: تقولها في أي رسالة، وجسر يحفظ البديل لهذه المحادثة.
// لازم الثلاثة مع بعض: شرط عن الحد أو الحساب، ثم فعل نقل بدون نفي، ثم حساب مذكور بعده. غير كذا كلام عادي.

const WHEN = /(?<!\p{L})(?:و|ف)?(?:إذا|اذا|لو|لما|في\s*حالة?)\s+[^\n.!؟?]{0,40}?(?<!\p{L})(?:وقف|يوقف|توقف|يتوقف|خلص|يخلص|خلّص|انتهى|انتهت|ينتهي)(?!\p{L})[^\n.!؟?]*|\b(?:if|when|once)\b[^\n.!?]{0,40}?\b(?:stops?|ends?|runs? out|finish(?:es)?|is (?:over|reached|used up)|hits?|reach(?:es)?)\b[^\n!?]*/giu
const LIMIT = /(?<!\p{L})(?:ال)?(?:حد|يوسج|يوسيج|يوزج|استخدام|حساب|رصيد)(?:ك|ه|كم)?(?!\p{L})|usage|limit/iu
/** بالإنجليزي لازم يكون الحد حدّك أنت: «when the API hits its rate limit, switch to GPT» كلام عن برنامجك، مو عن حسابك. */
const YOURS = /\b(?:your|my)\s+(?:[\w-]+\s+)?(?:usage|limit|quota|account|subscription)\b|\byou(?:['’]ve|\s+have)?\s+(?:hit|reach(?:ed)?|run|ran)\b|\bthis\s+(?:account|subscription)\b|^(?:if|when|once)\s+(?:the\s+)?(?:usage|limit)\b/iu
const GO = /(?<!\p{L})(?:و|ف)?(?:رح|رحل|روح|[يت]روح|[اأ]?نقل|انتقل|[ين]نقل|[ين]نتقل|[يت]?حو?ّ?ل|[أايت]?كم?ّ?ل|[يت]?بدّ?ل|[يت]?سلّ?م|خلّ?)(?:ه|ها|ني|وا)?(?!\p{L})|\b(?:go|switch|move|continue|hand(?: it)?(?: over)?)\b(?= (?:to|on|with|over)\b)/giu
const NO = /(?<!\p{L})(?:و|ف)?(?:لا|ما|مو|بدون|بلا|ليس)\s*$|\b(?:don't|don’t|do not|never|not)\s+$/iu
const NAMES: [string, Provider][] = [
  ['كلاودي?|كلود|claude', 'anthropic'],
  ['شات(?:\\s*جي\\s*بي\\s*تي)?|جي\\s*بي\\s*تي|chat\\s*gpt|gpt', 'openai'],
  ['جيمن[اي]+|gemini', 'google'],
  ['ميوس|ميوز|muse', 'meta']
]
const TO = '(?:(?:على|إلى|الى|مع|عند|to|on|with)\\s+|لل|لال|ل\\s*)'
// «GPT-4o-mini» اسم نموذج، مو حساب.
const END = '(?![\\p{L}\\p{N}]|-[\\p{L}\\p{N}])'

const plain = (s: string): string =>
  s.replace(/[٠-٩]/g, (d) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d))).replace(/[أإآ]/g, 'ا').trim().toLowerCase()
const escape = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
/** «كلاود 2» و«كلاود الثاني»: رقم أو ترتيب في اسم الحساب. */
const ORDER: Record<string, string> = { '1': 'الاول', '2': 'الثاني', '3': 'الثالث', الاول: '1', الثاني: '2', الثالث: '3' }

export interface Handoff {
  /** رسالتك بدون هذا الشرط، عشان اللي مذكور فيه ما يرد الآن. */
  rest: string
  to: Profile | null
}

interface Hit {
  at: number
  end: number
  to: Profile | null
}

/** أول حساب مذكور بعد فعل النقل. */
function targetIn(text: string, from: Profile | undefined, all: Profile[]): Hit | null {
  const others = all.filter((p) => p.id !== from?.id && p.hasKey)
  const best = from ? takeOvers(from, all, null) : others
  const hits: Hit[] = []
  const add = (m: RegExpExecArray | null, to: Profile | null | undefined): void => {
    if (m) hits.push({ at: m.index, end: m.index + m[0].length, to: to ?? null })
  }
  for (const m of findMentions(text, all.map((p) => p.name))) {
    hits.push({ at: m.index, end: m.index + m.length, to: (m.name ? others.find((p) => p.name === m.name) : best.find((p) => p.provider === m.provider)) ?? null })
  }
  for (const [names, provider] of NAMES) {
    const m = new RegExp(`(?<![\\p{L}\\p{N}@])${TO}?(?:${names})(?:\\s*(\\d+|[٠-٩]+|ال[أا]ول|الثاني|الثالث))?${END}`, 'iu').exec(text)
    const which = m?.[1] ? plain(m[1]) : null
    const own = best.filter((p) => p.provider === provider)
    add(m, which ? own.find((p) => [which, ORDER[which]].includes(plain(p.name))) : own[0])
  }
  for (const p of others) {
    // «للعمل» = لـ«العمل». واسم قصير مثل «2» يحتاج «لـ» أو «على» قبله.
    const name = p.name.startsWith('ال') ? `(?:${escape(p.name)}|لل${escape(p.name.slice(2))})` : escape(p.name)
    add(new RegExp(`(?<![\\p{L}\\p{N}@])${TO}${p.name.length < 3 ? '' : '?'}${name}${END}`, 'u').exec(text), p)
  }
  add(new RegExp(`(?<![\\p{L}\\p{N}])(?:${TO})?(?:حساب\\s+|الحساب\\s+)?(?:ال)?(?:ثاني|آخر|اخر|غيره|غيرك|اللي\\s+بعد[كه])${END}`, 'u').exec(text), best.find((p) => !from || canTakeOver(from, p)) ?? best[0])
  // نفس المكان: الأطول أدق («كلاود الثاني» قبل «الثاني»).
  return hits.sort((a, b) => a.at - b.at || b.end - a.end)[0] ?? null
}

export function handoffIn(text: string, from: Profile | undefined, all: Profile[]): Handoff | null {
  for (const m of text.matchAll(WHEN)) {
    const clause = m[0]
    if (!LIMIT.test(clause) || (/^[a-z]/i.test(clause) && !YOURS.test(clause))) continue
    for (const go of clause.matchAll(GO)) {
      if (NO.test(clause.slice(0, go.index))) break
      const start = go.index + go[0].length
      const near = /^[^،,؛;:]{0,45}/u.exec(clause.slice(start))?.[0] ?? ''
      const hit = targetIn(near, from, all)
      if (!hit) continue
      const at = m.index ?? 0
      return { rest: `${text.slice(0, at)} ${text.slice(at + start + hit.end)}`, to: hit.to }
    }
  }
  return null
}
