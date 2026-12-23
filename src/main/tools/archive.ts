import { existsSync } from 'node:fs'
import { mkdir, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import type { Entry } from 'yauzl'
import { archivesOf, entryBytes, entryImage, entryText, isImage, listing, size, withZip, type Archive } from '../archives'
import { UserError } from '../errors'
import { inside, workspace } from '../features'
import { backupSet, locate, secret, shown, writable } from './files'
import { text, type Input, type Tool } from './types'

// أدوات الملف المضغوط اللي أرفقته: قائمة، قراءة، بحث، ومشاهدة الصور. قراءة فقط، ومن المرفق نفسه بس.

const PAGE = 60_000
const MAX_LOOK = 6
/** مجموع الصور في الرد الواحد، عشان الطلب ما يكبر عن حدود المزوّدين. */
const LOOK_BYTES = 12 * 1024 * 1024
const ARCHIVE = { type: 'string', description: 'Name of the zip. Only needed when several are attached.' }

const norm = (p: string): string => p.trim().replace(/\\/g, '/').replace(/^\.?\/+/, '').toLowerCase()

/** المسار كما هو، أو نهايته إذا ما فيه إلا ملف واحد بهذا الاسم. */
function find(files: Entry[], raw: string): Entry {
  const p = norm(raw)
  if (!p) throw new UserError('Give the path of a file inside the zip.')
  const same = raw.trim().replace(/\\/g, '/').replace(/^\.?\/+/, '')
  const exact = files.find((e) => e.fileName === same) ?? files.find((e) => e.fileName.toLowerCase() === p)
  if (exact) return exact
  const close = files.filter((e) => e.fileName.toLowerCase().endsWith(`/${p}`))
  if (close.length === 1) return close[0]
  if (close.length > 1) throw new UserError(`Several files match: ${close.slice(0, 10).map((e) => e.fileName).join(', ')}`)
  throw new UserError(`No such file in the zip: ${raw}. Use zip_list to see the paths.`)
}

const MAX_UNPACK = 2 * 1024 * 1024 * 1024
const MAX_FILES = 30_000

/** يفك المضغوط في مجلد الشغل. كل ملف ينفحص مكانه، فما يطلع شيء برا المجلد. */
function extractTool(names: string, pick: (i: Input) => Archive): Tool {
  return {
    name: 'zip_extract',
    description: `Unpack an attached zip (${names}) into the project folder so you can edit, build and run it. Files that already exist are kept unless overwrite is true.`,
    schema: {
      type: 'object',
      properties: {
        archive: ARCHIVE,
        from: { type: 'string', description: 'Only this folder inside the zip; its content lands directly in the destination.' },
        to: { type: 'string', description: 'Destination inside the project folder. Default: its root.' },
        overwrite: { type: 'boolean' }
      }
    },
    detail: (i) => text(i['from']) || text(i['archive']),
    prepare: async (i, ctx) => {
      const a = pick(i)
      const dest = locate(text(i['to']) || workspace() || '.')
      const from = text(i['from']).trim().replace(/\\/g, '/').replace(/^\.?\/+|\/+$/g, '')
      const over = i['overwrite'] === true
      const wanted = (files: Entry[]): Entry[] => files.filter((e) => !from || e.fileName.toLowerCase().startsWith(`${from.toLowerCase()}/`))
      const plan = await withZip(a.path, async (_, files) => ({ n: wanted(files).length, bytes: wanted(files).reduce((s, e) => s + e.uncompressedSize, 0) }))
      if (plan.n === 0) throw new UserError('No such folder in the zip. Use zip_list to see the paths.')
      if (plan.n > MAX_FILES || plan.bytes > MAX_UNPACK) throw new UserError(`Too much to unpack at once (${plan.n} files, ${size(plan.bytes)}). Unpack one folder with from.`)
      return {
        consent: 'ask',
        // الاستبدال يمسح شغلًا موجودًا: يسألك، إلا مع السماح الكامل. وكل ملف ينحفظ قبل ما يتبدل.
        grant: { kind: over ? 'command' : 'edit', at: dest },
        preview: `${a.name}${from ? ` ← ${from}` : ''}\n${plan.n} ملف، ${size(plan.bytes)}\n\nفي المجلد: ${dest}${over ? '\nيستبدل الملفات الموجودة' : ''}`,
        run: () =>
          withZip(a.path, async (zip, files) => {
            let done = 0
            let kept = 0
            const left: string[] = []
            const keep = over ? await backupSet(dest) : null
            for (const e of wanted(files)) {
              if (ctx.signal.aborted) throw new UserError(`Stopped after ${done} files.`)
              const name = from ? e.fileName.slice(from.length + 1) : e.fileName
              try {
                const path = writable(join(dest, name))
                if (!inside(dest, path)) throw new UserError('Outside the folder.')
                if (existsSync(path)) {
                  if (!over) {
                    kept++
                    continue
                  }
                  await keep!(path)
                }
                const bytes = await entryBytes(zip, e, 500 * 1024 * 1024)
                await mkdir(dirname(path), { recursive: true })
                await writeFile(path, bytes)
                done++
              } catch (err) {
                left.push(`${e.fileName} (${err instanceof UserError ? err.message : 'could not be written'})`)
              }
            }
            return [
              `Unpacked ${done} files into ${shown(dest)}.`,
              kept ? `${kept} already existed and were kept.` : '',
              left.length ? `${left.length} skipped:\n${left.slice(0, 20).join('\n')}` : ''
            ].filter(Boolean).join('\n')
          })
      }
    }
  }
}

export function archiveTools(threadId: string, unpack = false): Tool[] {
  const list = archivesOf(threadId)
  if (list.length === 0) return []
  const names = list.map((a) => `«${a.name}»`).join(', ')
  const pick = (i: Input): Archive => {
    const want = text(i['archive']).trim().toLowerCase()
    if (!want) {
      if (list.length > 1) throw new UserError(`Several zips are attached. Set archive to one of: ${names}`)
      return list[0]
    }
    const a = list.find((x) => x.name.toLowerCase() === want) ?? list.find((x) => x.name.toLowerCase().includes(want))
    if (!a) throw new UserError(`No such zip. Attached: ${names}`)
    return a
  }
  let spent = 0

  return [
    ...(unpack ? [extractTool(names, pick)] : []),
    {
      name: 'zip_list',
      description: `List files inside a zip the user attached to this conversation (${names}). Optionally only a folder, or names containing some text.`,
      schema: { type: 'object', properties: { archive: ARCHIVE, folder: { type: 'string' }, match: { type: 'string' } } },
      detail: (i) => text(i['folder']) || text(i['match']) || text(i['archive']),
      prepare: (i) => ({
        run: () =>
          withZip(pick(i).path, async (_, files) => {
            const folder = norm(text(i['folder'])).replace(/\/$/, '')
            const match = text(i['match']).trim().toLowerCase()
            const hits = files.filter((e) => {
              const n = e.fileName.toLowerCase()
              return (!folder || n.startsWith(`${folder}/`) || n.includes(`/${folder}/`)) && (!match || n.includes(match))
            })
            return hits.length ? `${hits.length} files\n${listing(hits)}` : 'No files match.'
          })
      })
    },
    {
      name: 'zip_read',
      description: `Read one text file from an attached zip (${names}). Also reads Word, Excel and PowerPoint files. Long files come in parts: pass the offset it gives you to continue. For images use zip_look.`,
      schema: { type: 'object', properties: { path: { type: 'string' }, archive: ARCHIVE, offset: { type: 'integer' } }, required: ['path'] },
      detail: (i) => text(i['path']),
      prepare: async (i) => {
        const a = pick(i)
        const name = await withZip(a.path, async (_, files) => find(files, text(i['path'])).fileName)
        return {
          ...(secret(name) ? { consent: 'each' as const, preview: `${a.name}\n${name}\n\nهذا الملف غالبًا فيه أسرار أو مفاتيح.` } : {}),
          run: () =>
            withZip(a.path, async (zip, files) => {
              const e = find(files, name)
              if (isImage(name)) throw new UserError('This is an image. Use zip_look to see it.')
              const body = await entryText(zip, e)
              if (body === null) throw new UserError(`This is a binary file (${size(e.uncompressedSize)}), not text.`)
              const at = Math.max(0, Number(i['offset']) || 0)
              const part = body.slice(at, at + PAGE)
              const end = at + part.length
              return `${part || '(empty)'}${end < body.length ? `\n\n[Characters ${at}–${end} of ${body.length}. Continue with offset ${end}.]` : ''}`
            })
        }
      }
    },
    {
      name: 'zip_search',
      description: `Search for text inside the files of an attached zip (${names}). Not case-sensitive. Returns file, line number and the line.`,
      schema: { type: 'object', properties: { query: { type: 'string' }, archive: ARCHIVE, folder: { type: 'string' } }, required: ['query'] },
      detail: (i) => text(i['query']),
      prepare: (i, ctx) => ({
        run: () =>
          withZip(pick(i).path, async (zip, files) => {
            const q = text(i['query']).toLowerCase()
            if (!q.trim()) throw new UserError('Give some text to search for.')
            const folder = norm(text(i['folder'])).replace(/\/$/, '')
            const out: string[] = []
            const end = Date.now() + 20_000
            let budget = 200 * 1024 * 1024
            let skipped = 0
            for (const e of files) {
              const n = e.fileName.toLowerCase()
              if ((folder && !n.startsWith(`${folder}/`) && !n.includes(`/${folder}/`)) || isImage(n) || secret(n)) continue
              if (/\.(ttf|otf|woff2?|ico|icns|exe|dll|mp[34]|wav|zip|7z|rar|pdf|gif)$/.test(n)) continue
              if (ctx.signal.aborted) throw new UserError('Stopped.')
              // ملف Office صغير ممكن ينفك لحجم كبير، فالبحث للصغيرة بس.
              const heavy = /\.(docx|xlsx|xlsm|pptx)$/.test(n) && e.uncompressedSize > 3 * 1024 * 1024
              if (heavy || Date.now() > end || e.uncompressedSize > 30 * 1024 * 1024 || (budget -= e.uncompressedSize) < 0) {
                skipped++
                continue
              }
              const body = await entryText(zip, e).catch(() => null)
              if (!body?.toLowerCase().includes(q)) continue
              for (const [k, line] of body.split(/\r?\n/).entries()) {
                const at = line.toLowerCase().indexOf(q)
                if (at < 0) continue
                out.push(`${e.fileName}:${k + 1}: ${line.slice(Math.max(0, at - 120), at + q.length + 180).trim()}`)
                if (out.length >= 100) return `${out.join('\n')}\n[Stopped at 100 matches. Narrow the search.]`
              }
            }
            return (out.join('\n') || 'No matches.') + (skipped ? `\n[${skipped} files were skipped: too large, or the search took too long.]` : '')
          })
      })
    },
    {
      name: 'zip_look',
      description: `See images (PNG, JPEG, WebP) from an attached zip (${names}), for example screenshots or designs. Up to ${MAX_LOOK} per call. Look at them whenever the user's request depends on how something looks.`,
      schema: { type: 'object', properties: { paths: { type: 'array', items: { type: 'string' } }, archive: ARCHIVE }, required: ['paths'] },
      detail: (i) => (Array.isArray(i['paths']) ? i['paths'].map((p) => String(p).split('/').pop()).join('، ') : ''),
      prepare: (i) => ({
        run: () =>
          withZip(pick(i).path, async (zip, files) => {
            const want = (i['paths'] as unknown[]).map(String)
            if (want.length === 0) throw new UserError('Give at least one image path.')
            const images: { type: string; data: string }[] = []
            const notes: string[] = []
            for (const p of want.slice(0, MAX_LOOK)) {
              try {
                const e = find(files, p)
                if (!isImage(e.fileName)) throw new UserError('Not an image. Use zip_read.')
                if (spent > LOOK_BYTES) throw new UserError('Too many images in one reply. Ask the user to continue in a new message.')
                // الواجهة تاخذ نفسها بين صورة وصورة.
                await new Promise((r) => setImmediate(r))
                const image = await entryImage(zip, e)
                spent += image.size
                images.push({ type: image.type, data: image.data })
                notes.push(`Image ${images.length}: ${e.fileName}`)
              } catch (err) {
                if (!(err instanceof UserError)) throw err
                notes.push(`${p}: ${err.message}`)
              }
            }
            if (want.length > MAX_LOOK) notes.push(`Only the first ${MAX_LOOK} were opened. Call again for the rest.`)
            return { text: notes.join('\n'), images }
          })
      })
    }
  ]
}
