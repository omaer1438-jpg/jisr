// ترتيب نص PDF العربي. الملف يخزّن الحروف بأماكنها على الورقة (من اليسار لليمين غالبًا) وبأشكالها
// المتصلة، فلازم ترجع لترتيب القراءة وللحروف العادية، وإلا الذكاء يشوف كلامًا معكوسًا.

export interface Piece {
  str: string
  /** مكان بدايتها من اليسار، وعرضها. */
  x: number
  width: number
}

const RTL = /[\u0590-\u08ff\ufb1d-\ufdff\ufe70-\ufefc]/
const LTR = /[A-Za-z0-9\u00c0-\u024f]/
const SHAPED = /[\ufb50-\ufdff\ufe70-\ufefc]/
const MIRROR: Record<string, string> = { '(': ')', ')': '(', '[': ']', ']': '[', '{': '}', '}': '{', '<': '>', '>': '<', '«': '»', '»': '«' }

/** أشكال الحروف المتصلة ترجع للحرف نفسه. */
const plain = (s: string): string =>
  s
    .replace(/\ufdfc/g, 'ريال')
    .replace(/[\ufb50-\ufdff\ufe70-\ufefc]+/g, (r) => r.normalize('NFKC'))
    // خطوط كثيرة ترسم الياء والهاء بأشكال الحرف الفارسي.
    .replace(/\u06cc/g, 'ي')
    .replace(/\u06be/g, 'ه')

/** يعكس ترتيب كل مجموعة متجاورة من الاتجاه الثاني، ومعها المسافات اللي في وسطها. */
function flip(list: Piece[], other: RegExp, main: RegExp): Piece[] {
  const out: Piece[] = []
  let i = 0
  while (i < list.length) {
    if (!other.test(list[i].str) || main.test(list[i].str)) {
      out.push(list[i++])
      continue
    }
    let end = i
    for (let j = i; j < list.length && !main.test(list[j].str); j++) if (other.test(list[j].str)) end = j
    out.push(...list.slice(i, end + 1).reverse())
    i = end + 1
  }
  return out
}

export function lineText(line: Piece[]): string {
  const all = line.map((p) => p.str).join('')
  if (!RTL.test(all)) return all
  const count = (re: RegExp): number => line.reduce((n, p) => n + (re.test(p.str) ? p.str.replace(/\s/g, '').length : 0), 0)
  const rtl = count(RTL) >= count(LTR)
  const sorted = line.filter((p) => p.str).sort((a, b) => a.x + a.width / 2 - (b.x + b.width / 2))
  if (rtl) sorted.reverse()
  const ordered = rtl ? flip(sorted, LTR, RTL) : flip(sorted, RTL, LTR)
  const text = ordered
    // قوس لحاله وسط كلام عربي مرسوم مقلوب.
    .map((p, i) => (rtl && MIRROR[p.str] && !(LTR.test(ordered[i - 1]?.str ?? '') && LTR.test(ordered[i + 1]?.str ?? '')) ? MIRROR[p.str] : p.str))
    .join('')
  return SHAPED.test(all) ? plain(text) : text
}
