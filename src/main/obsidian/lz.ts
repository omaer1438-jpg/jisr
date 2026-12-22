// فك ضغط سبورات Excalidraw في Obsidian (LZ-String بصيغة base64). الكتابة ترجع json عادي، والإضافة تضغطه بنفسها لما تفتحه.

const KEY = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/='
const REV: Record<string, number> = Object.fromEntries([...KEY].map((c, i) => [c, i]))

/** null: النص خربان. */
export function decompressFromBase64(raw: string): string | null {
  const input = raw.replace(/\s+/g, '')
  if (!input) return ''
  const next = (i: number): number => REV[input.charAt(i)] ?? 0
  const reset = 32
  const dict: string[] = []
  let enlargeIn = 4
  let dictSize = 4
  let numBits = 3
  const out: string[] = []
  // سبورة حقيقية ما توصل لهذا. ملف مصنوع يكبر بلا حد ويوقف جسر، فنوقفه قبل.
  const MAX = 64 * 1024 * 1024
  let size = 0
  const data = { val: next(0), position: reset, index: 1 }
  const read = (count: number): number => {
    let bits = 0
    let power = 1
    const max = 2 ** count
    while (power !== max) {
      const b = data.val & data.position
      data.position >>= 1
      if (data.position === 0) {
        data.position = reset
        data.val = next(data.index++)
      }
      if (b > 0) bits |= power
      power <<= 1
    }
    return bits
  }
  let w: string
  switch (read(2)) {
    case 0:
      w = String.fromCharCode(read(8))
      break
    case 1:
      w = String.fromCharCode(read(16))
      break
    default:
      return ''
  }
  dict[3] = w
  out.push(w)
  for (;;) {
    if (data.index > input.length) return null
    let c = read(numBits)
    if (c === 0 || c === 1) {
      dict[dictSize++] = String.fromCharCode(read(c === 0 ? 8 : 16))
      c = dictSize - 1
      enlargeIn--
    } else if (c === 2) {
      return out.join('')
    }
    if (enlargeIn === 0) {
      enlargeIn = 2 ** numBits
      numBits++
    }
    let entry: string
    if (dict[c] !== undefined && c > 2) entry = dict[c]
    else if (c === dictSize) entry = w + w.charAt(0)
    else return null
    out.push(entry)
    size += entry.length
    if (size > MAX) return null
    dict[dictSize++] = w + entry.charAt(0)
    enlargeIn--
    w = entry
    if (enlargeIn === 0) {
      enlargeIn = 2 ** numBits
      numBits++
    }
  }
}
