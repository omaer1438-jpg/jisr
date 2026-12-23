// المرفقات فوق رسالتك: ملف نصي، أو محادثة ثانية من جسر، أو صورة. كلها نص داخل الرسالة نفسها،
// فتبقى مع المحادثة وتوصل لأي حساب يكمّلها. الصورة رابط لملفها المحفوظ على جهازك.

export type Attachment =
  | { kind: 'file'; name: string; content: string }
  | { kind: 'chat'; name: string; content: string }
  /** file: اسمها في مجلد وسائط جسر. */
  | { kind: 'image'; name: string; file: string }
  /** ملف مضغوط. file: نسخته المحفوظة. content: قائمة ملفاته وملفات الشرح. */
  | { kind: 'zip'; name: string; file: string; content: string }

const IMAGE_FILE = '[0-9a-f-]{36}\\.(?:png|jpg|webp)'
/** صورة داخل نص رسالة. */
export const imageRef = (): RegExp => new RegExp(`!\\[([^\\]\\n]*)\\]\\(jisr-media://m/(${IMAGE_FILE})\\)`, 'g')

const LABEL = { file: 'ملف', chat: 'محادثة مرفقة', zip: 'ملف مضغوط' } as const
/** كل الملفات المضغوطة المذكورة في النص، حتى اللي داخل محادثة مرفقة. */
export const zipRefs = (text: string): { name: string; file: string }[] =>
  [...text.matchAll(/\[ملف مضغوط: ([^\n]*?) \| ([0-9a-f-]{36}\.zip)\]/g)].map((m) => ({ name: m[1], file: m[2] }))

/** اسم نسخته المحفوظة بعد اسمه. */
const ZIP_NAME = /^(.*) \| ([0-9a-f-]{36}\.zip)$/

const clean = (name: string): string => name.replace(/[[\]()\\\r\n]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 120) || 'بدون اسم'

/** سياج أطول من أي سياج داخل النص، عشان ما ينقفل في وسطه. */
function fence(text: string): string {
  const longest = Math.max(0, ...(text.match(/`{3,}/g) ?? []).map((s) => s.length))
  return '`'.repeat(Math.max(3, longest + 1))
}

export function attachmentText(a: Attachment): string {
  if (a.kind === 'image') return `![${clean(a.name)}](jisr-media://m/${a.file})\n\n`
  const f = fence(a.content)
  return `[${LABEL[a.kind]}: ${clean(a.name)}${a.kind === 'zip' ? ` | ${a.file}` : ''}]\n${f}\n${a.content.replace(/\r\n/g, '\n').replace(/\n$/, '')}\n${f}\n\n`
}

const BLOCK = /\[(ملف|محادثة مرفقة|ملف مضغوط): ([^\]\n]*)\]\n(`{3,})\n([\s\S]*?)\n\3(?:\n\n|$)/y
const IMAGE = new RegExp(`!\\[([^\\]\\n]*)\\]\\(jisr-media://m/(${IMAGE_FILE})\\)(?:\\n\\n|$)`, 'y')

/** عكس attachmentText: المرفقات اللي في أول الرسالة، وباقي كلامك. */
export function splitAttachments(text: string): { list: Attachment[]; rest: string } {
  const list: Attachment[] = []
  let at = 0
  for (;;) {
    IMAGE.lastIndex = BLOCK.lastIndex = at
    const image = IMAGE.exec(text)
    const block = image ? null : BLOCK.exec(text)
    if (image) list.push({ kind: 'image', name: image[1], file: image[2] })
    else if (block) {
      const zip = block[1] === LABEL.zip ? ZIP_NAME.exec(block[2]) : null
      if (zip) list.push({ kind: 'zip', name: zip[1], file: zip[2], content: block[4] })
      else list.push({ kind: block[1] === LABEL.chat ? 'chat' : 'file', name: block[2], content: block[4] })
    }
    else return { list, rest: text.slice(at) }
    at += (image ?? block)![0].length
  }
}

const PICKED = /^\[أشير إلى جزء من التصميم «([^»\n]*)» \(نسخة (\d+)\)\]\nالعنصر: ([^\n]*)\n(?:نصه: ([^\n]*)\n)?```html\n([\s\S]*?)\n```(?:\n\n|$)/

/** عكس pickedText: الجزء اللي أشّرت عليه، وباقي رسالتك. */
export function splitPicked(text: string): { title: string; version: number; selector: string; text: string; html: string; rest: string } | null {
  const m = PICKED.exec(text)
  return m ? { title: m[1], version: Number(m[2]), selector: m[3], text: m[4] ?? '', html: m[5], rest: text.slice(m[0].length) } : null
}

/** رسالتك قسمين: المرفقات والجزء المؤشّر عليه، وكلامك أنت. */
export function ownWords(content: string): { before: string; words: string } {
  const { rest } = splitAttachments(content)
  const words = splitPicked(rest)?.rest ?? rest
  return { before: content.slice(0, content.length - words.length), words }
}
