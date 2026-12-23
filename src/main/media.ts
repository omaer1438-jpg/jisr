import { app, dialog, protocol, type BrowserWindow } from 'electron'
import { createReadStream, existsSync, readFileSync, statSync } from 'node:fs'
import { copyFile, mkdir, rm, writeFile } from 'node:fs/promises'
import { extname, join } from 'node:path'
import { Readable } from 'node:stream'
import { imageRef, zipRefs } from '../shared/attachments'
import { all, get, uuid } from './db'
import { UserError } from './errors'
import { inWaiting } from './queue'
import { getMeta, setMeta } from './repo'

// صور وفيديوهات جسر: محفوظة على جهازك، وتنعرض في المحادثة بعنوان داخلي.

export const MEDIA = 'jisr-media'
const TYPES: Record<string, string> = { png: 'image/png', jpg: 'image/jpeg', webp: 'image/webp', mp4: 'video/mp4' }
const NAME = /^[0-9a-f-]{36}\.(png|jpg|webp|mp4)$/
/** اللي ترفقه أنت: صورة، أو ملف مضغوط (ما ينعرض، ينقرأ من أدواته بس). */
const UPLOAD = /^[0-9a-f-]{36}\.(png|jpg|webp|zip)$/

const dir = (): string => join(app.getPath('userData'), 'media')
export const mediaDir = dir
export const mediaPath = (name: string): string => {
  if (!UPLOAD.test(name)) throw new UserError('الملف غير موجود.')
  return join(dir(), name)
}

function fileOf(name: string): string {
  const path = join(dir(), name)
  if (!NAME.test(name) || !existsSync(path)) throw new UserError('الملف غير موجود.')
  return path
}

/** يحفظ الملف ويرجّع سطر Markdown يعرضه في الرد. */
export async function keepMedia(data: Buffer, type: keyof typeof TYPES, about: string): Promise<string> {
  await mkdir(dir(), { recursive: true })
  const name = `${uuid()}.${type}`
  await writeFile(join(dir(), name), data)
  return `![${about.replace(/[[\]\\\n\r]/g, ' ').trim().slice(0, 120)}](${MEDIA}://m/${name})`
}

const MAX_UPLOAD = 8 * 1024 * 1024

/** نوع الصورة من بدايتها، مو من اسمها. */
function imageType(b: Buffer): 'png' | 'jpg' | 'webp' | null {
  if (b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'png'
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'jpg'
  if (b.toString('latin1', 0, 4) === 'RIFF' && b.toString('latin1', 8, 12) === 'WEBP') return 'webp'
  return null
}

/** صورة أرفقتها أنت: تنحفظ مع وسائط جسر، ويرجع اسم ملفها. */
export async function keepUpload(bytes: unknown): Promise<string> {
  if (!(bytes instanceof Uint8Array) || bytes.length === 0) throw new UserError('الصورة فاضية.')
  if (bytes.length > MAX_UPLOAD) throw new UserError('الصورة أكبر من ٨ ميجابايت.')
  const data = Buffer.from(bytes)
  const type = imageType(data)
  if (!type) throw new UserError('صيغة الصورة غير مدعومة.')
  await mkdir(dir(), { recursive: true })
  const name = `${uuid()}.${type}`
  noteUpload(name)
  await writeFile(join(dir(), name), data)
  return name
}

/** صور أرفقتها من آخر تشغيل. اللي ما انرسل منها ينحذف في التشغيل الجاي. */
const UNSENT = 'unsentUploads'
const unsent = (): string[] => JSON.parse(getMeta(UNSENT) ?? '[]') as string[]

export const noteUpload = (name: string): void => setMeta(UNSENT, JSON.stringify([...unsent(), name]))

export function sweepUploads(): void {
  const list = unsent()
  if (list.length === 0) return
  setMeta(UNSENT, '[]')
  discardUploads(list)
}

/** الصور والملفات المضغوطة في رسائلك أنت اللي على وشك تنحذف. */
export function uploadsIn(where: string, params: Record<string, string | number>): string[] {
  const rows = all<{ content: string }>(`SELECT content FROM messages WHERE role = 'user' AND (content LIKE '%${MEDIA}://%' OR content LIKE '%.zip]%') AND ${where}`, params)
  return [...new Set(rows.flatMap((r) => uploadsOf(r.content)))]
}

export const uploadsOf = (text: string): string[] => [...[...text.matchAll(imageRef())].map((m) => m[2]), ...zipRefs(text).map((z) => z.file)]

export function discardUploads(names: string[]): void {
  for (const n of names) void discardUpload(n).catch(() => undefined)
}

/** شلت الصورة قبل ما ترسلها: ينحذف ملفها، إلا إذا كانت في رسالة محفوظة. */
export async function discardUpload(name: string): Promise<void> {
  if (!UPLOAD.test(name)) return
  if (inWaiting(name)) return
  if (get('SELECT 1 FROM messages WHERE content LIKE :like LIMIT 1', { like: `%${name}%` })) return
  await rm(join(dir(), name), { force: true })
}

/** الصورة كنص base64 لإرسالها، أو null إذا انحذفت أو كانت أكبر من المسموح. */
export function readImage(name: string, max: number): { type: string; data: string; size: number } | null {
  try {
    const path = fileOf(name)
    const { size } = statSync(path)
    if (size > max) return null
    return { type: TYPES[extname(name).slice(1)], data: readFileSync(path).toString('base64'), size }
  } catch {
    return null
  }
}

export function serveMedia(): void {
  protocol.handle(MEDIA, (request) => {
    let path: string
    try {
      path = fileOf(new URL(request.url).pathname.slice(1))
    } catch {
      return new Response(null, { status: 404 })
    }
    const { size } = statSync(path)
    const headers: Record<string, string> = { 'content-type': TYPES[extname(path).slice(1)], 'accept-ranges': 'bytes', 'x-content-type-options': 'nosniff' }
    // الفيديو يطلب أجزاء، عشان تقدر تقدّم وتأخّر.
    const m = /^bytes=(\d+)-(\d*)$/.exec(request.headers.get('range') ?? '')
    const start = m ? Number(m[1]) : 0
    const end = m?.[2] ? Math.min(Number(m[2]), size - 1) : size - 1
    if (start > end) return new Response(null, { status: 416, headers: { 'content-range': `bytes */${size}` } })
    if (m) headers['content-range'] = `bytes ${start}-${end}/${size}`
    headers['content-length'] = String(end - start + 1)
    return new Response(Readable.toWeb(createReadStream(path, { start, end })) as unknown as ReadableStream, { status: m ? 206 : 200, headers })
  })
}

export async function saveMediaAs(win: BrowserWindow, name: string): Promise<boolean> {
  const from = fileOf(name)
  const res = await dialog.showSaveDialog(win, { title: 'احفظ نسخة', defaultPath: join(app.getPath('downloads'), `jisr-${name.slice(0, 8)}${extname(name)}`) })
  if (res.canceled || !res.filePath) return false
  await copyFile(from, res.filePath)
  return true
}
