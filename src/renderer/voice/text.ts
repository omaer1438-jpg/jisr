// تنظيف ما يكتبه النموذج: حساب فقط، فينختبر لحاله.

/** نموذج اللهجات يكتب أحيانًا بحروف ما نستخدمها: «نگدر» هي «نقدر»، و «عندچ» هي «عندك». */
const LETTERS: Record<string, string> = { گ: 'ق', ڨ: 'ق', چ: 'ك', پ: 'ب', ڤ: 'ف' }

/** كلمات ينطقها أهل القصيم بـ «تس» و «دز»، وإملاؤها المعروف. وما فيها كلمة لها معنى ثانٍ. */
const WORDS: Record<string, string> = { تسيف: 'كيف', اتسيف: 'كيف', تسذا: 'كذا', تسذي: 'كذي', تسان: 'كان', دزدام: 'قدام', دزريب: 'قريب' }

const GREETING = /(^|[\s،.!؟])(?:ساماليكم|سامعليكم|سام عليكم|السام عليكم|سلاماليكم|سلام اليكم)(?=$|[\s،.!؟])/g

const bare = (w: string): string => w.replace(/[^\p{L}\p{N}]/gu, '')

/** خمس مرات متتالية أو أكثر لنفس الكلام تعليقة من النموذج، مو كلامك: نكتبه مرة. */
function unloop(words: string[]): string[] {
  const out: string[] = []
  for (let i = 0; i < words.length; ) {
    let skip = 0
    for (let p = 1; p <= 8 && !skip; p++) {
      const same = (k: number): boolean => k < words.length && bare(words[k]) !== '' && bare(words[k]) === bare(words[k - p])
      let k = i + p
      while (same(k)) k++
      if (Math.floor((k - i) / p) >= 5) {
        out.push(...words.slice(i, i + p))
        // آخر تكرار ناقص يبقى جزءًا من التعليقة.
        skip = k - i
      }
    }
    if (skip) i += skip
    else out.push(words[i++])
  }
  return out
}

export function tidy(text: string): string {
  const words = text
    .replace(/[گڨچپڤ]/g, (c) => LETTERS[c])
    .split(/\s+/)
    .filter(Boolean)
    .map((w) => w.replace(/[\p{L}\p{M}]+/gu, (x) => (Object.hasOwn(WORDS, x) ? WORDS[x] : x)))
  return unloop(words).join(' ').replace(GREETING, '$1السلام عليكم')
}

const split = (t: string): string[] => t.split(/\s+/).filter(Boolean)

/** الكلام الجديد كلمة كلمة فوق القديم، فما يختفي شيء من قدامك وهو ينكتب من جديد. */
export const over = (fresh: string, old: string): string => {
  const words = split(fresh)
  return [...words, ...split(old).slice(words.length)].join(' ')
}

/** أول الكلام اللي اتفق عليه تحديثين ورا بعض: ثبت، فما يتحرك قدامك لين تنراجع الجملة. */
export const agreed = (before: string, now: string): string => {
  const old = split(before)
  const words = split(now)
  const end = words.findIndex((w, i) => w !== old[i])
  return (end < 0 ? words : words.slice(0, end)).join(' ')
}

/** اللي نكمّل بعده: كل الكلام إلا آخر ثلاث كلمات، لأنها ممكن تتغير لما يكمل المعنى. */
export const settled = (text: string): string => split(text).slice(0, -3).join(' ').replace(/[.!؟?…،,]+$/, '')
