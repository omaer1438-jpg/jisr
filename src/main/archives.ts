import { nativeImage } from 'electron'
import { copyFile, mkdir, rm, stat, writeFile } from 'node:fs/promises'
import { basename } from 'node:path'
import type { Entry, ZipFile } from 'yauzl'
import { zipRefs } from '../shared/attachments'
import { decodeText } from '../shared/decode'
import type { ArchiveInfo } from '../shared/types'
import { all, uuid } from './db'
import { UserError } from './errors'
import { codeChatsIn, detect, entryStream, openZip, zipEntries } from './importers'
import { mediaDir, mediaPath, noteUpload } from './media'
import { officeText } from './office'

// ملف مضغوط ترفقه: ينحفظ كما هو، وما ينفك على جهازك ولا يشتغل منه شيء.
// الحساب يشوف قائمة ملفاته، ويقرأ أي ملف منها أو يشوف صوره وقت ما يحتاج.

const MAX_ZIP = 1024 * 1024 * 1024
/** ملفات الشرح تنقرأ مع القائمة على طول، بدون ما يطلبها. */
const DOC = /(^|\/)(start[-_ ]?here|read[-_ ]?me|prompts?|instructions?|brief|spec|claude|agents|skill|اقرأ[^/]*|ابدأ[^/]*|تعليمات[^/]*|برومبت[^/]*)[^/]*\.(md|txt|markdown)$/i
const MAX_DOCS = 80_000
const MAX_LINES = 400
/** مجلدات ما تفيد القارئ: عددها يكفي. */
const NOISE = /(^|\/)(node_modules|\.git|\.gradle|\.vs|\.idea|__pycache__|__MACOSX|bin\/(debug|release)|obj)\//i

export const isImage = (name: string): boolean => /\.(png|jpe?g|webp)$/i.test(name)

export const size = (n: number): string => (n < 1024 ? `${n} B` : n < 1024 * 1024 ? `${Math.round(n / 1024)} KB` : `${(n / 1024 / 1024).toFixed(1)} MB`)

const isFile = (e: Entry): boolean => !e.fileName.endsWith('/')

/** يفتح الملف، ويقفله بعد ما يخلص شغلك عليه. */
export async function withZip<T>(path: string, use: (zip: ZipFile, files: Entry[]) => Promise<T>): Promise<T> {
  let zip: ZipFile
  try {
    zip = await openZip(path)
  } catch {
    throw new UserError('الملف المضغوط خربان أو صيغته غير مدعومة.')
  }
  try {
    const entries = await zipEntries(zip).catch(() => {
      throw new UserError('الملف المضغوط خربان.')
    })
    return await use(zip, entries.filter(isFile))
  } finally {
    zip.close()
  }
}

/** بايتات ملف من داخله، بحد أعلى: ملف صغير مضغوط ممكن ينفك لحجم ضخم. */
export async function entryBytes(zip: ZipFile, e: Entry, max: number): Promise<Buffer> {
  if (e.generalPurposeBitFlag & 1) throw new UserError('This file is password-protected inside the zip.')
  if (e.uncompressedSize > max) throw new UserError(`This file is too large to open (${size(e.uncompressedSize)}).`)
  const stream = await entryStream(zip, e)
  const parts: Buffer[] = []
  let n = 0
  for await (const c of stream as AsyncIterable<Buffer>) {
    n += c.length
    if (n > max) {
      stream.destroy()
      throw new UserError('This file is too large to open.')
    }
    parts.push(c)
  }
  return Buffer.concat(parts)
}

/** نص ملف من داخله: نص عادي، أو Word و Excel و PowerPoint. null: مو نص. */
export async function entryText(zip: ZipFile, e: Entry, max = 30 * 1024 * 1024): Promise<string | null> {
  const bytes = await entryBytes(zip, e, max)
  return /\.(docx|xlsx|xlsm|pptx)$/i.test(e.fileName) ? officeText(new Uint8Array(bytes)) : decodeText(bytes)
}

/** قائمة الملفات سطرًا سطرًا. الكثيرة تنجمع بمجلداتها. */
export function listing(files: Entry[]): string {
  const noise = new Map<string, number>()
  const rest: Entry[] = []
  for (const e of files) {
    const m = NOISE.exec(e.fileName)
    if (m) {
      const dir = e.fileName.slice(0, m.index + m[0].length)
      noise.set(dir, (noise.get(dir) ?? 0) + 1)
    } else rest.push(e)
  }
  const lines = rest.slice(0, MAX_LINES).map((e) => `${e.fileName} (${size(e.uncompressedSize)})`)
  if (rest.length > MAX_LINES) {
    const dirs = new Map<string, number>()
    for (const e of rest.slice(MAX_LINES)) {
      const dir = e.fileName.split('/').slice(0, 3).slice(0, -1).join('/') || '.'
      dirs.set(dir, (dirs.get(dir) ?? 0) + 1)
    }
    lines.push(`… ${rest.length - MAX_LINES} more files:`, ...[...dirs].slice(0, 60).map(([d, n]) => `${d}/ — ${n} files`))
  }
  for (const [d, n] of [...noise].slice(0, 20)) lines.push(`${d} — ${n} files`)
  return lines.join('\n')
}

/** يحفظ الملف المضغوط ويقول وش داخله. */
export async function keepZip(from: { path?: string; bytes?: Uint8Array; name: string }): Promise<ArchiveInfo> {
  await mkdir(mediaDir(), { recursive: true })
  const file = `${uuid()}.zip`
  const path = mediaPath(file)
  noteUpload(file)
  try {
    if (from.path) {
      const s = await stat(from.path).catch(() => null)
      if (!s?.isFile()) throw new UserError('ما لقيت الملف.')
      if (s.size > MAX_ZIP) throw new UserError('الملف المضغوط أكبر من ١ جيجابايت.')
      await copyFile(from.path, path)
    } else if (from.bytes instanceof Uint8Array) {
      if (from.bytes.length > 200 * 1024 * 1024) throw new UserError('الملف المضغوط كبير. احفظه على جهازك واسحبه من هناك.')
      await writeFile(path, from.bytes)
    } else throw new UserError('ما وصل الملف.')

    return await withZip(path, async (zip, files) => {
      if (files.length === 0) throw new UserError('الملف المضغوط فاضي.')
      if (files.every((e) => e.generalPurposeBitFlag & 1)) throw new UserError('الملف المضغوط عليه كلمة مرور. فكّها وأرفقه من جديد.')
      const total = files.reduce((n, e) => n + e.uncompressedSize, 0)
      let content = `${files.length} files, ${size(total)}\n${listing(files)}`
      let left = MAX_DOCS
      const docs = files.filter((e) => DOC.test(e.fileName) && !NOISE.test(e.fileName) && e.fileName.split('/').length <= 3 && e.uncompressedSize <= left)
      for (const e of docs.slice(0, 8)) {
        const text = await entryText(zip, e).catch(() => null)
        if (!text?.trim() || text.length > left) continue
        left -= text.length
        content += `\n\n--- ${e.fileName} ---\n${text.trim()}`
      }
      const kind = await detect(path).catch(() => null)
      const chats = kind ? 0 : await codeChatsIn(path).catch(() => 0)
      return { file, name: basename(from.name), content, files: files.length, from: kind ?? (chats ? 'claude-code' : null), ...(chats ? { chats } : {}) }
    })
  } catch (e) {
    await rm(path, { force: true })
    throw e
  }
}

export interface Archive {
  name: string
  path: string
}

/** الملفات المضغوطة المرفقة في هذي المحادثة، ومنها اللي في محادثة أرفقتها فيها. الأحدث أول. */
export function archivesOf(threadId: string): Archive[] {
  const rows = all<{ content: string }>("SELECT content FROM messages WHERE thread_id = :threadId AND role = 'user' AND content LIKE '%.zip]%' ORDER BY seq DESC", { threadId })
  const out = new Map<string, Archive>()
  for (const r of rows) for (const a of zipRefs(r.content)) if (!out.has(a.file)) out.set(a.file, { name: a.name, path: mediaPath(a.file) })
  return [...out.values()]
}

const MAX_SIDE = 1400
const MAX_IMAGE = 700_000

/** أبعاد الصورة من رأسها، قبل ما تنفك في الذاكرة. */
function pixels(b: Buffer): number {
  if (b.length < 24) return 0
  if (b[0] === 0x89) return b.readUInt32BE(16) * b.readUInt32BE(20)
  for (let i = 2; i + 9 < b.length && b[i] === 0xff; ) {
    const code = b[i + 1]
    if (code >= 0xc0 && code <= 0xcf && code !== 0xc4 && code !== 0xc8 && code !== 0xcc) return b.readUInt16BE(i + 5) * b.readUInt16BE(i + 7)
    i += 2 + b.readUInt16BE(i + 2)
  }
  return 0
}

/** صورة من داخله بحجم يكفي للقراءة. */
export async function entryImage(zip: ZipFile, e: Entry): Promise<{ type: string; data: string; size: number }> {
  const bytes = await entryBytes(zip, e, 25 * 1024 * 1024)
  const out = (type: string, b: Buffer): { type: string; data: string; size: number } => ({ type, data: b.toString('base64'), size: b.length })
  if (/\.webp$/i.test(e.fileName)) {
    if (bytes.toString('latin1', 0, 4) !== 'RIFF' || bytes.length > MAX_IMAGE * 2) throw new UserError('This WebP image cannot be opened.')
    return out('image/webp', bytes)
  }
  const png = bytes[0] === 0x89 && bytes.toString('latin1', 1, 4) === 'PNG'
  if (!png && !(bytes[0] === 0xff && bytes[1] === 0xd8)) throw new UserError('This is not a PNG or JPEG image.')
  const area = pixels(bytes)
  if (!area || area > 40_000_000) throw new UserError('This image is too large to open.')
  let image = nativeImage.createFromBuffer(bytes)
  if (image.isEmpty()) throw new UserError('This image is damaged.')
  const { width, height } = image.getSize()
  const big = Math.max(width, height) > MAX_SIDE
  if (!big && bytes.length <= MAX_IMAGE) return out(png ? 'image/png' : 'image/jpeg', bytes)
  if (big) image = image.resize(width >= height ? { width: MAX_SIDE, quality: 'best' } : { height: MAX_SIDE, quality: 'best' })
  const small = png ? image.toPNG() : null
  return small && small.length <= MAX_IMAGE ? out('image/png', small) : out('image/jpeg', image.toJPEG(85))
}

