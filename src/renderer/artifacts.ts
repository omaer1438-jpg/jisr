import type { Message, Provider } from '../shared/types'

// التصاميم داخل الردود: كل كود HTML أو SVG تصميم، ونسخه هي الردود اللي بنفس العنوان.

export interface Version {
  /** رقم ثابت للنسخة: الرسالة ومكان الكود فيها. */
  id: string
  code: string
  kind: 'html' | 'svg'
  /** الرد ما خلص، والكود ناقص. */
  live: boolean
  messageId: string
  provider: Provider | null
}

export interface Design {
  key: string
  title: string
  versions: Version[]
}

const SVG_START = /^\s*(<\?xml[^>]*>\s*)?(<!--[\s\S]*?-->\s*)*<svg[\s>]/i
const HTML_START = /^\s*(<!--[\s\S]*?-->\s*)*<(!doctype html|html[\s>])/i

/** اسم التصميم من داخله، أو اسم عام. */
export const titleOf = (code: string, kind: 'html' | 'svg'): string => nameIn(code) || (kind === 'svg' ? 'رسمة' : 'تصميم')

export function kindOf(lang: string, code: string): 'html' | 'svg' | null {
  const l = lang.toLowerCase()
  if (l === 'svg' || ((l === 'xml' || l === '') && SVG_START.test(code))) return 'svg'
  if (l === 'html' || (l === '' && HTML_START.test(code))) return 'html'
  return null
}

function nameIn(code: string): string {
  const raw = /<title[^>]*>([^<]{1,120})<\/title>/i.exec(code)?.[1] ?? /<h1[^>]*>([^<]{1,80})</i.exec(code)?.[1] ?? ''
  return raw.replace(/&amp;/g, '&').replace(/&[a-z]+;|&#\d+;/gi, ' ').replace(/\s+/g, ' ').trim()
}

/** كل الأكواد في رد واحد، بالترتيب. الأخير يقدر يكون ناقص إذا الرد ما خلص. */
export function blocksIn(text: string): { lang: string; code: string; closed: boolean }[] {
  const out: { lang: string; code: string; closed: boolean }[] = []
  let open: { lang: string; lines: string[]; fence: string } | null = null
  for (const line of text.split('\n')) {
    if (!open) {
      const m = /^ {0,3}(`{3,}|~{3,})[ \t]*([\w-]*)/.exec(line)
      if (m) open = { lang: m[2] ?? '', lines: [], fence: m[1] }
    } else if (new RegExp(`^ {0,3}${open.fence[0] === '`' ? '`' : '~'}{${open.fence.length},}[ \t]*$`).test(line)) {
      out.push({ lang: open.lang, code: open.lines.join('\n'), closed: true })
      open = null
    } else open.lines.push(line)
  }
  if (open) out.push({ lang: open.lang, code: open.lines.join('\n'), closed: false })
  return out
}

export function designsIn(messages: Message[]): Design[] {
  const byKey = new Map<string, Design>()
  for (const m of messages) {
    if (m.role !== 'assistant' || !m.content.includes('```')) continue
    const live = m.status === 'streaming'
    blocksIn(m.content).forEach((b, i) => {
      const kind = kindOf(b.lang, b.code)
      // كود ناقص من رد توقف ما ينعرض.
      if (!kind || !b.code.trim() || (!b.closed && !live)) return
      const title = titleOf(b.code, kind)
      // مكان البطاقة على السبورة ينحفظ بالمفتاح، فما يتغير مع اللغة.
      const key = nameIn(b.code).toLowerCase() || (kind === 'svg' ? String.raw`رسمة` : String.raw`تصميم`)
      const d = byKey.get(key) ?? { key, title, versions: [] }
      d.versions.push({ id: `${m.id}:${i}`, code: b.code, kind, live: live && !b.closed, messageId: m.id, provider: m.provider })
      byKey.set(key, d)
    })
  }
  return [...byKey.values()]
}

/** مكان كود معيّن من رد معيّن في قائمة التصاميم. */
export function locate(designs: Design[], messageId: string, code: string): { design: Design; index: number } | null {
  for (const design of designs) {
    const index = design.versions.findIndex((v) => v.messageId === messageId && (v.code === code || v.code.trim() === code.trim()))
    if (index >= 0) return { design, index }
  }
  return null
}
