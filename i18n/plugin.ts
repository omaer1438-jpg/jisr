import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { parseSync, type Plugin } from 'vite'

// الإنجليزي بدون ما يتغير الكود: كل نص عربي في المصدر يصير وقت البناء t('النص')، وترجمته في en.json.
// نص جديد بدون ترجمة يوقف البناء ويقول وينه. القيمة null: يبقى عربي عمدًا (صيغة محفوظة أو كلام للتحليل).

// ملف الإعداد ينحزم في مكان ثانٍ وقت البناء، فالمجلد من وين اشتغل الأمر.
const ROOT = process.cwd().replace(/\\/g, '/')
export const DICTIONARY = resolve('i18n/en.json')

/** ملفات نصوصها للتحليل أو صيغ محفوظة أو بيانات عرض، مو كلام للمستخدم. */
const SKIP = /\/src\/(main\/(seed|db|lang)|shared\/(handoff|attachments|risky|translate)|renderer\/(pdfText|lang|voice\/text))\.ts$/

export const needsWords = (s: string): boolean => /[\u0600-\u06ff«»]/.test(s) || s === 'ar-u-nu-arab'

interface Node {
  type: string
  start: number
  end: number
  [k: string]: unknown
}
type Edit = [start: number, end: number, text: string]

/** نص JSX كما يعرضه React: سطر جديد ومسافاته ينشالون. */
const jsxText = (s: string): string =>
  s
    .split('\n')
    .map((l, i, all) => (i > 0 ? l.replace(/^[ \t\r]+/, '') : l).replace(i < all.length - 1 ? /[ \t\r]+$/ : /$^/, ''))
    .filter(Boolean)
    .join(' ')

/** كل نص عربي في الملف: مفتاحه في القاموس، وكيف ينكتب. */
export function wordsIn(file: string, code: string): { key: string; at: number; edits: Edit[] }[] {
  const { program, errors } = parseSync(file, code)
  if (errors.length) throw new Error(`${file}: ${errors[0].message}`)
  const out: { key: string; at: number; edits: Edit[] }[] = []
  const call = (key: string): string => `__t(${JSON.stringify(key)})`
  const visit = (n: Node, parent: Node | null): void => {
    if (n.type === 'TSLiteralType' || n.type === 'ImportDeclaration' || n.type === 'TaggedTemplateExpression') return
    if (n.type === 'Literal' && typeof n['value'] === 'string') {
      const key = n['value']
      const name = parent?.type === 'Property' && parent['key'] === n && !parent['computed']
      if (needsWords(key) && !name) out.push({ key, at: n.start, edits: [[n.start, n.end, parent?.type === 'JSXAttribute' ? `{${call(key)}}` : call(key)]] })
      return
    }
    if (n.type === 'JSXText') {
      const text = jsxText(n['value'] as string)
      const key = text.trim()
      if (!needsWords(key)) return
      const [before, after] = text.split(key).map((x) => (x ? '{" "}' : ''))
      out.push({ key, at: n.start, edits: [[n.start, n.end, `${before}{${call(key)}}${after}`]] })
      return
    }
    if (n.type === 'TemplateLiteral') {
      const parts = n['quasis'] as (Node & { value: { cooked: string } })[]
      const holes = n['expressions'] as Node[]
      const key = parts.map((q, i) => (i ? `{${i - 1}}` : '') + q.value.cooked).join('')
      if (needsWords(parts.map((q) => q.value.cooked).join(''))) {
        // `أول ${س} آخر` ← __t("أول {0} آخر", [(س)])
        const edits: Edit[] = holes.length ? [] : [[n.start, n.end, call(key)]]
        holes.forEach((h, i) => edits.push([i ? holes[i - 1].end : n.start, h.start, i ? '),(' : `__t(${JSON.stringify(key)},[(`]))
        if (holes.length) edits.push([holes[holes.length - 1].end, n.end, ')])'])
        out.push({ key, at: n.start, edits })
      }
    }
    for (const k in n) {
      const v = n[k]
      if (Array.isArray(v)) v.forEach((x) => x && typeof x === 'object' && 'type' in x && visit(x as Node, n))
      else if (v && typeof v === 'object' && 'type' in v) visit(v as Node, n)
    }
  }
  visit(program as unknown as Node, null)
  return out
}

export const skipped = (file: string): boolean => SKIP.test(file.replace(/\\/g, '/'))

/** side: من وين تعرف اللغة، العملية الرئيسية أو الواجهة. */
export function english(side: 'main' | 'renderer'): Plugin {
  const words = JSON.parse(readFileSync(DICTIONARY, 'utf8')) as Record<string, string | null>
  return {
    name: 'jisr-english',
    enforce: 'pre',
    transform(code, id) {
      const file = id.split('?')[0].replace(/\\/g, '/')
      if (!file.startsWith(`${ROOT}/src/`) || !/\.tsx?$/.test(file) || skipped(file) || !needsWords(code)) return null
      const edits: Edit[] = []
      for (const w of wordsIn(file, code)) {
        if (words[w.key] === null) continue
        if (words[w.key] === undefined) this.error(`${file}:${code.slice(0, w.at).split('\n').length}: نص بدون ترجمة في i18n/en.json: ${JSON.stringify(w.key)}`)
        edits.push(...w.edits)
      }
      if (!edits.length) return null
      let out = `import { __t } from ${JSON.stringify(`${ROOT}/src/${side}/lang.ts`)};`
      let at = 0
      for (const [start, end, text] of edits.sort((a, b) => a[0] - b[0] || a[1] - b[1])) {
        out += code.slice(at, start) + text
        at = end
      }
      return { code: out + code.slice(at), map: null }
    }
  }
}
