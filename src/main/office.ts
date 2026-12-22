import * as yauzl from 'yauzl'
import { buffer } from 'node:stream/consumers'
import { UserError } from './errors'

// نص ملفات Word و Excel و PowerPoint: هي ملفات XML داخل zip، ونقرأ منها الكلام بس. ما نشغّل ماكرو ولا نفتح روابط.

const MAX_ENTRY = 40 * 1024 * 1024
const MAX_TEXT = 300_000

type Read = (name: string) => Promise<string>

function open(data: Buffer): Promise<{ names: string[]; read: Read }> {
  return new Promise((resolve, reject) => {
    yauzl.fromBuffer(data, { lazyEntries: true }, (err, zip) => {
      if (err || !zip) return reject(new UserError('الملف خربان أو عليه كلمة مرور.'))
      const entries = new Map<string, yauzl.Entry>()
      zip.on('entry', (e: yauzl.Entry) => {
        entries.set(e.fileName, e)
        zip.readEntry()
      })
      zip.on('error', () => reject(new UserError('الملف خربان.')))
      zip.on('end', () =>
        resolve({
          names: [...entries.keys()],
          read: (name) =>
            new Promise((done, fail) => {
              const e = entries.get(name)
              if (!e) return done('')
              if (e.uncompressedSize > MAX_ENTRY) return fail(new UserError('الملف كبير مرة.'))
              zip.openReadStream(e, (error, stream) => (error || !stream ? fail(new UserError('الملف خربان.')) : void buffer(stream).then((b) => done(b.toString('utf8')), () => fail(new UserError('الملف خربان.')))))
            })
        })
      )
      zip.readEntry()
    })
  })
}

const NAMED: Record<string, string> = { lt: '<', gt: '>', quot: '"', apos: "'", amp: '&' }
const plain = (s: string): string =>
  s.replace(/&(?:#x([0-9a-f]{1,6})|#(\d{1,7})|(lt|gt|quot|apos|amp));/gi, (all, hex: string, dec: string, name: string) => {
    if (name) return NAMED[name.toLowerCase()]
    const code = hex ? parseInt(hex, 16) : Number(dec)
    return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : all
  })
const attr = (tag: string, name: string): string => plain(new RegExp(`\\s${name}="([^"]*)"`).exec(tag)?.[1] ?? '')

async function word(read: Read): Promise<string> {
  // خصائص الفقرة فيها أماكن الجدولة، وهي مو كلام.
  const xml = (await read('word/document.xml')).replace(/<w:pPr>[\s\S]*?<\/w:pPr>/g, '')
  let out = ''
  let cells = 0
  for (const m of xml.matchAll(/<w:t(?:\s[^>]*)?>([^<]*)<\/w:t>|<w:(tab|br|cr|tc)(?:\s[^>]*)?\/?>|<\/w:(p|tc|tr)>/g)) {
    if (m[1] !== undefined) out += plain(m[1])
    else if (m[2] === 'tab') out += '\t'
    else if (m[2] === 'tc') cells++
    else if (m[2]) out += '\n'
    else if (m[3] === 'tc') {
      cells--
      out = `${out.trimEnd()} | `
    } else if (m[3] === 'tr') out = `${out.replace(/ \| $/, '')}\n`
    else out += cells > 0 ? ' ' : '\n'
  }
  return out
}

async function slides(names: string[], read: Read): Promise<string> {
  const number = (n: string): number => Number(/(\d+)\.xml$/.exec(n)![1])
  const list = names.filter((n) => /^ppt\/slides\/slide\d+\.xml$/.test(n)).sort((a, b) => number(a) - number(b))
  const out: string[] = []
  for (const [i, n] of list.entries()) {
    let text = ''
    for (const m of (await read(n)).matchAll(/<a:t(?:\s[^>]*)?>([^<]*)<\/a:t>|<a:br\s*\/>|<\/a:p>/g)) text += m[1] !== undefined ? plain(m[1]) : '\n'
    out.push(`--- شريحة ${i + 1} ---\n${text.trim()}`)
  }
  return out.join('\n\n')
}

/** أنماط الخلايا اللي تعرض تاريخًا: Excel يخزّنه رقمًا. */
function dateStyles(xml: string): Set<number> {
  const custom = new Map<string, string>()
  for (const [tag] of xml.matchAll(/<numFmt\s[^>]*>/g)) custom.set(attr(tag, 'numFmtId'), attr(tag, 'formatCode'))
  const dates = new Set<number>()
  const xfs = /<cellXfs[^>]*>([\s\S]*?)<\/cellXfs>/.exec(xml)?.[1] ?? ''
  let i = 0
  for (const [tag] of xfs.matchAll(/<xf\s[^>]*>/g)) {
    const id = Number(attr(tag, 'numFmtId'))
    const code = (custom.get(String(id)) ?? '').replace(/"[^"]*"|\[[^\]]*\]|\\./g, '')
    if ((id >= 14 && id <= 17) || id === 22 || /[yd]/i.test(code)) dates.add(i)
    i++
  }
  return dates
}

const column = (ref: string): number => [...(/^[A-Z]+/.exec(ref)?.[0] ?? 'A')].reduce((n, c) => n * 26 + c.charCodeAt(0) - 64, 0) - 1

async function sheets(read: Read): Promise<string> {
  const rels = new Map<string, string>()
  for (const [tag] of (await read('xl/_rels/workbook.xml.rels')).matchAll(/<Relationship\s[^>]*>/g)) rels.set(attr(tag, 'Id'), attr(tag, 'Target').replace(/^\/?(xl\/)?/, 'xl/'))
  const texts = (xml: string): string => [...xml.replace(/<rPh[\s\S]*?<\/rPh>/g, '').matchAll(/<t(?:\s[^>]*)?>([^<]*)<\/t>/g)].map((m) => plain(m[1])).join('')
  const shared = [...(await read('xl/sharedStrings.xml')).matchAll(/<si>([\s\S]*?)<\/si>/g)].map((m) => texts(m[1]))
  const dates = dateStyles(await read('xl/styles.xml'))
  const book = await read('xl/workbook.xml')
  const base = /date1904="(1|true)"/.test(book) ? 24_107 : 25_569
  const out: string[] = []
  for (const [tag] of book.matchAll(/<sheet\s[^>]*>/g)) {
    const rows: string[] = []
    let size = 0
    for (const row of (await read(rels.get(attr(tag, 'r:id')) ?? '')).matchAll(/<row\b[^>]*\/>|<row[\s>][\s\S]*?<\/row>/g)) {
      const cells: string[] = []
      for (const c of row[0].matchAll(/<c(\s[^>]*?)?(?:\/>|>([\s\S]*?)<\/c>)/g)) {
        const type = attr(c[1] ?? '', 't')
        const body = c[2] ?? ''
        const raw = plain(/<v>([^<]*)<\/v>/.exec(body)?.[1] ?? '')
        let value = type === 's' ? (shared[Number(raw)] ?? '') : type === 'inlineStr' ? texts(body) : type === 'b' ? (raw === '1' ? 'TRUE' : 'FALSE') : raw
        if (!type && raw && dates.has(Number(attr(c[1] ?? '', 's')))) {
          const at = new Date(Math.round((Number(raw) - base) * 86_400_000))
          if (!Number.isNaN(at.getTime())) value = at.toISOString().slice(0, Number(raw) % 1 ? 16 : 10).replace('T', ' ')
        }
        const i = column(attr(c[1] ?? '', 'r'))
        if (i > 1_000) continue
        while (cells.length < i) cells.push('')
        cells[i] = value.replace(/[\t\r\n]+/g, ' ')
      }
      const line = cells.join('\t').trimEnd()
      if (!line) continue
      rows.push(line)
      if ((size += line.length) > MAX_TEXT) break
    }
    out.push(`--- ورقة: ${attr(tag, 'name')} ---\n${rows.join('\n')}`)
  }
  return out.join('\n\n')
}

/** النص داخل ملف Office. الطويل ينقص مع ملاحظة. */
export async function officeText(bytes: unknown): Promise<string> {
  if (!(bytes instanceof Uint8Array) || bytes.length > 25 * 1024 * 1024) throw new UserError('الملف أكبر من ٢٥ ميجابايت.')
  const { names, read } = await open(Buffer.from(bytes))
  const raw = names.includes('word/document.xml')
    ? await word(read)
    : names.includes('xl/workbook.xml')
      ? await sheets(read)
      : names.includes('ppt/presentation.xml')
        ? await slides(names, read)
        : null
  if (raw === null) throw new UserError('ما عرفت صيغة هذا الملف.')
  const text = raw.replace(/\n{3,}/g, '\n\n').trim()
  if (!text) throw new UserError('ما لقيت نص داخل الملف.')
  return text.length > MAX_TEXT ? `${text.slice(0, MAX_TEXT)}\n[… بقية الملف انقصّت لأنه طويل]` : text
}
