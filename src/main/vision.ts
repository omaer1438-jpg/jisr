import type Anthropic from '@anthropic-ai/sdk'
import { imageRef } from '../shared/attachments'
import { readImage } from './media'

// الصور داخل رسائلك: كل مزوّد يستلمها صورة حقيقية بصيغته، مو رابط.

export type Piece = { text: string } | { image: { type: string; data: string } }

/** آخر الصور بس، عشان الطلب ما يكبر عن حدود المزوّدين. الأقدم يبقى اسمها. */
const MAX_IMAGES = 20
const MAX_BYTES = 14 * 1024 * 1024
/** تقدير رموز الصورة الوحدة، لحساب طول المحادثة. */
export const IMAGE_TOKENS = 1_600

export const countImages = (text: string): number => (text.includes('jisr-media://') ? (text.match(imageRef())?.length ?? 0) : 0)

/** لكل رسالة منك فيها صور: أجزاؤها بالترتيب، نص وصور. الباقي null ويبقى نصًا مثل ما هو. */
export function pieces(messages: { role: string; content: string }[], sees = true): (Piece[] | null)[] {
  let left = MAX_IMAGES
  let bytes = MAX_BYTES
  const out: (Piece[] | null)[] = messages.map(() => null)
  // من الأحدث للأقدم: الأحدث أولى بالمكان.
  for (let i = messages.length - 1; i >= 0; i--) {
    const m = messages[i]
    if (m.role !== 'user' || !countImages(m.content)) continue
    const parts: Piece[] = []
    let end = m.content.length
    for (const ref of [...m.content.matchAll(imageRef())].reverse()) {
      const after = m.content.slice(ref.index + ref[0].length, end)
      const image = sees && left > 0 ? readImage(ref[2], bytes) : null
      if (image) {
        left--
        bytes -= image.size
        parts.unshift({ image: { type: image.type, data: image.data } }, { text: after })
      } else parts.unshift({ text: `${sees ? '[ما عادت مرفقة]' : '[هذا النموذج ما يشوف الصور]'}${after}` })
      parts.unshift({ text: `[صورة: ${ref[1] || 'بدون اسم'}]` })
      end = ref.index
    }
    parts.unshift({ text: m.content.slice(0, end) })
    // النصوص المتجاورة قطعة وحدة، والفاضية تنشال: بعض المزوّدين يرفضونها.
    const merged: Piece[] = []
    for (const p of parts) {
      const last = merged[merged.length - 1]
      if ('text' in p && last && 'text' in last) last.text += p.text
      else merged.push({ ...p })
    }
    out[i] = merged.filter((p) => !('text' in p) || p.text.trim())
  }
  return out
}

export const dataUrl = (p: { type: string; data: string }): string => `data:${p.type};base64,${p.data}`

/** بصيغة Claude: للمفتاح، ولـ Claude Code. */
export const claudeBlocks = (list: Piece[]): Anthropic.ContentBlockParam[] =>
  list.map((p) =>
    'text' in p
      ? { type: 'text', text: p.text }
      : { type: 'image', source: { type: 'base64', media_type: p.image.type as Anthropic.Base64ImageSource['media_type'], data: p.image.data } }
  )
