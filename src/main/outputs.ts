import { shell } from 'electron'
import { constants, existsSync, realpathSync } from 'node:fs'
import { copyFile, open, readdir, rename, rm, stat, type FileHandle } from 'node:fs/promises'
import { basename, extname, join, sep } from 'node:path'
import { Readable } from 'node:stream'
import { crc32, createDeflateRaw } from 'node:zlib'
import type { OutputFile, SavedOutput } from '../shared/types'
import { UserError } from './errors'
import { inside, offLimits } from './features'
import { downloadsDir } from './importers'
import { secret } from './tools/files'
import { workOf } from './work'

// اللي بناه الفريق تنزّله من المحادثة نفسها: ملف واحد، أو المشروع كامل ZIP. النسخ بس، وما يشغّل جسر أي ملف.

const SKIP = /^(node_modules|\.git|\.gradle|\.vs|\.idea|\.next|\.venv|venv|__pycache__|\.tools|\.tmp)$/i
/** الجاهز للاستخدام أول، والكود بعده. */
const READY = ['.exe', '.msi', '.apk', '.zip', '.pdf', '.docx', '.xlsx', '.pptx', '.html', '.mp4', '.mp3', '.png', '.jpg']
/** ملفات مساعدة تجي مع البرامج، ومو هي اللي تبيها. */
const HELPER = /^(createdump|elevate|vc_?redist.*|crashpad_handler|notification_helper|unins\d+)\.exe$/i
const MAX_SEEN = 40_000
const MAX_SHOWN = 60
const MAX_ZIP = 3.9 * 1024 ** 3

interface Found {
  path: string
  rel: string
  size: number
  at: number
}

function root(threadId: string): string {
  const { folder, ready } = workOf(threadId)
  if (!folder || !ready) throw new UserError('ما فيه ملفات للحين. أول ما يبني حساب شيء هنا، تلقاه جاهزًا للتنزيل.')
  return realpathSync.native(folder)
}

async function find(top: string): Promise<{ files: Found[]; more: boolean; missed: string[] }> {
  const files: Found[] = []
  const missed: string[] = []
  const relOf = (path: string): string => path.slice(top.length).replace(/^[\\/]/, '').split(sep).join('/')
  const queue = [top]
  for (let dir = queue.shift(); dir !== undefined; dir = queue.shift()) {
    const all = await readdir(dir, { withFileTypes: true }).catch(() => null)
    if (!all) missed.push(`${relOf(dir)}/`)
    // obj مجلد بناء إذا جنبه مشروع ‎.NET، وغير كذا ممكن يكون شغلك (نماذج 3D مثلًا)
    const dotnet = all?.some((d) => /\.(cs|vb|fs)proj$/i.test(d.name))
    for (const d of all ?? []) {
      const path = join(dir, d.name)
      // الروابط ممكن تطلع برا المجلد، فما نتبعها.
      if (d.isSymbolicLink() || offLimits(path)) continue
      if (d.isDirectory()) {
        if (!SKIP.test(d.name) && !(dotnet && /^obj$/i.test(d.name))) queue.push(path)
      } else if (d.isFile() && !secret(path)) {
        const s = await stat(path).catch(() => null)
        if (s) files.push({ path, rel: relOf(path), size: s.size, at: s.mtimeMs })
        else missed.push(relOf(path))
        if (files.length >= MAX_SEEN) return { files, more: true, missed }
      }
    }
  }
  return { files, more: false, missed }
}

const rank = (f: Found): number => {
  const i = READY.indexOf(extname(f.rel).toLowerCase())
  if (i < 0 || HELPER.test(basename(f.rel))) return 99
  // ملف التثبيت قبل باقي الملفات.
  return i === 0 && /setup|install/i.test(basename(f.rel)) ? -1 : i
}

export async function outputs(threadId: string): Promise<{ files: OutputFile[]; total: number }> {
  const { files } = await find(root(threadId))
  // البرامج والمستندات من مجلدات البناء، بس الصور والصفحات اللي داخل الكود مكانها مع الكود.
  files.sort((a, b) => Number(rank(a) > 6) - Number(rank(b) > 6) || (rank(a) <= 6 ? rank(a) - rank(b) : 0) || b.at - a.at)
  return { files: files.slice(0, MAX_SHOWN).map((f) => ({ name: f.rel, size: f.size, ready: rank(f) <= 6 })), total: files.length }
}

/** اسم جديد في التنزيلات: ما نكتب فوق ملف موجود أبدًا. */
async function place(name: string, make: (path: string) => Promise<void>): Promise<string> {
  const ext = extname(name)
  const stem = name.slice(0, name.length - ext.length)
  for (let n = 1; n < 1000; n++) {
    const path = join(downloadsDir(), n === 1 ? name : `${stem} (${n})${ext}`)
    if (existsSync(path)) continue
    try {
      await make(path)
      return path
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === 'EEXIST') continue
      if ((e as NodeJS.ErrnoException).code === 'ENOSPC') throw new UserError('القرص ممتلئ.')
      if (e instanceof UserError) throw e
      throw new UserError('ما نزل الملف. ممكن مفتوح في برنامج ثاني، أو منعته حماية ويندوز.')
    }
  }
  throw new UserError('فيه نسخ كثيرة بنفس الاسم في التنزيلات.')
}

const done = (path: string): string => {
  if (!process.env['JISR_TEST_DOWNLOADS']) shell.showItemInFolder(path)
  return basename(path)
}

export async function saveOutput(threadId: string, name: string): Promise<SavedOutput> {
  const top = root(threadId)
  const path = join(top, name)
  const real = existsSync(path) ? realpathSync.native(path) : null
  if (!real || !inside(top, real) || real === top || offLimits(real) || secret(real) || !(await stat(real)).isFile()) throw new UserError('ما لقيت الملف. ممكن انحذف أو تغيّر مكانه.')
  return { name: done(await place(basename(real), (to) => copyFile(real, to, constants.COPYFILE_EXCL))), missed: [] }
}

/** المشروع كامل، بدون اللي ينزل من جديد (node_modules) وبدون ملفات الأسرار (‎.env والمفاتيح). */
export function saveProject(threadId: string): Promise<SavedOutput> {
  const top = root(threadId)
  // قفلت النافذة وفتحتها وضغطت مرة ثانية: نفس الملف اللي يتجهّز، مو نسخة ثانية.
  let job = running.get(top)
  if (!job) {
    job = zipProject(top).finally(() => running.delete(top))
    running.set(top, job)
  }
  return job
}
const running = new Map<string, Promise<SavedOutput>>()

async function zipProject(top: string): Promise<SavedOutput> {
  const { files, more, missed } = await find(top)
  if (files.length === 0) throw new UserError('المجلد فاضي للحين.')
  if (more || files.length > 60_000 || files.reduce((n, f) => n + f.size, 0) > MAX_ZIP) throw new UserError('المشروع كبير على ملف ZIP واحد. افتح المجلد وانسخ اللي تبيه.')
  const path = await place(`${basename(top)}.zip`, async (to) => {
    const part = `${to}.part`
    const out = await open(part, 'wx')
    try {
      missed.push(...(await writeZip(out, files, basename(top))))
      await out.close()
      if (existsSync(to)) throw Object.assign(new Error('exists'), { code: 'EEXIST' })
      await rename(part, to)
    } catch (e) {
      await out.close().catch(() => undefined)
      await rm(part, { force: true })
      throw e
    }
  })
  return { name: done(path), missed }
}

/** مضغوطة أصلًا: ضغطها مرة ثانية وقت ضايع. */
const PACKED = /\.(zip|7z|rar|gz|xz|zst|apk|jar|png|jpe?g|webp|gif|mp4|mkv|mov|mp3|m4a|ogg|woff2?|docx|xlsx|pptx)$/i
/**
 * ZIP عادي يفتحه ويندوز. ينقرأ وينضغط على دفعات خارج خيط الواجهة، فجسر ما يعلّق ولا يأكل الرام مع الملفات الكبيرة.
 * ملف اختفى أو مقفول ما يخرّب الباقي: يرجع اسمه عشان ينقال لك.
 */
async function writeZip(out: FileHandle, files: Found[], folder: string): Promise<string[]> {
  const central: Buffer[] = []
  const missed: string[] = []
  let at = 0
  let count = 0
  const write = async (b: Uint8Array): Promise<void> => {
    if (at + b.length > MAX_ZIP) throw new UserError('المشروع كبير على ملف ZIP واحد. افتح المجلد وانسخ اللي تبيه.')
    await out.write(b, 0, b.length, at)
    at += b.length
  }
  for (const f of files) {
    const start = at
    let src: FileHandle
    try {
      src = await open(f.path, 'r')
    } catch {
      missed.push(f.rel)
      continue
    }
    const name = Buffer.from(`${folder}/${f.rel}`, 'utf8')
    const d = new Date(f.at)
    const date = d.getFullYear() < 1980 ? 33 : ((d.getFullYear() - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate()
    const time = (d.getHours() << 11) | (d.getMinutes() << 5) | (d.getSeconds() >> 1)
    const method = f.size === 0 || PACKED.test(f.rel) ? 0 : 8
    const head = (crc: number, packed: number, full: number): Buffer => {
      const h = Buffer.alloc(26)
      h.writeUInt16LE(20, 0)
      h.writeUInt16LE(0x800, 2) // الأسماء UTF-8
      h.writeUInt16LE(method, 4)
      h.writeUInt16LE(time, 6)
      h.writeUInt16LE(date, 8)
      h.writeUInt32LE(crc, 10)
      h.writeUInt32LE(packed, 14)
      h.writeUInt32LE(full, 18)
      h.writeUInt16LE(name.length, 22)
      return h
    }
    // البصمة والحجم ما نعرفهم إلا بعد القراءة: نكتب العنوان فاضي ونرجع له.
    await write(Buffer.concat([Buffer.from([0x50, 0x4b, 3, 4]), head(0, 0, 0), name]))
    const body = at
    let crc = 0
    let full = 0
    let broken = false
    async function* read(): AsyncGenerator<Buffer> {
      for (;;) {
        // دفعة جديدة كل مرة: الضاغط ممكن للحين يقرأ السابقة.
        const b = Buffer.allocUnsafe(1 << 18)
        const r = await src.read(b, 0, b.length, null).catch(() => null)
        if (!r) broken = true
        if (!r?.bytesRead) return
        const part = b.subarray(0, r.bytesRead)
        crc = crc32(part, crc)
        full += part.length
        if (full > MAX_ZIP) throw new UserError('المشروع كبير على ملف ZIP واحد. افتح المجلد وانسخ اللي تبيه.')
        yield part
      }
    }
    try {
      if (method === 0) for await (const b of read()) await write(b)
      else {
        const zip = createDeflateRaw({ level: 6 })
        const from = Readable.from(read(), { objectMode: false })
        from.on('error', (e) => zip.destroy(e))
        for await (const b of from.pipe(zip)) await write(b as Buffer)
      }
    } finally {
      await src.close()
    }
    if (broken) {
      // انقطعت القراءة في نصه: نرجع لبدايته، واللي بعده ينكتب مكانه.
      at = start
      missed.push(f.rel)
      continue
    }
    const h = head(crc, at - body, full)
    await out.write(h, 0, h.length, start + 4)
    const c = Buffer.alloc(14)
    c.writeUInt32LE(start, 10)
    central.push(Buffer.from([0x50, 0x4b, 1, 2, 20, 0]), h, c, name)
    count++
  }
  if (count === 0) throw new UserError('ولا ملف انقرأ. ممكن المشروع مفتوح في برنامج ثاني.')
  const dir = Buffer.concat(central)
  const end = Buffer.alloc(22)
  end.writeUInt32LE(0x06054b50, 0)
  end.writeUInt16LE(count, 8)
  end.writeUInt16LE(count, 10)
  end.writeUInt32LE(dir.length, 12)
  end.writeUInt32LE(at, 16)
  await write(dir)
  await write(end)
  await out.truncate(at)
  return missed
}
