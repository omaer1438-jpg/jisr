import { getDocument, GlobalWorkerOptions } from 'pdfjs-dist'
import { lineText, type Piece } from './pdfText'
import PdfWorker from 'pdfjs-dist/build/pdf.worker.min.mjs?worker'

// قراءة PDF على جهازك: نصه، وإذا كان مصوّرًا (سكانر) صور صفحاته. تتحمّل هذي المكتبة أول ما ترفق PDF بس.

const MAX_TEXT = 300_000
const MAX_SCANNED = 10
/** أقل من كذا حرف في الصفحة: مصوّرة وما فيها نص. */
const SCANNED = 8

export interface Pdf {
  text: string
  pages: number
  /** صور الصفحات إذا ما كان فيه نص. */
  images: Blob[]
}

/** أدوات فك صور السكانر (JBIG2 والفاكس و JPEG2000)، ملفاتها مع البرنامج. بدونها تطلع الصفحة بيضاء. */
const wasmUrl = new URL('pdf/', document.baseURI).href

/** scans: أكثر عدد لصور الصفحات إذا كان مصوّرًا. */
export async function readPdf(data: Uint8Array, scans: number): Promise<Pdf> {
  const port = new PdfWorker()
  GlobalWorkerOptions.workerPort = port
  const task = getDocument({ data, wasmUrl, verbosity: 0 })
  try {
    const doc = await task.promise
    let text = ''
    let letters = 0
    let read = 0
    for (let n = 1; n <= doc.numPages && text.length < MAX_TEXT; n++) {
      const page = await doc.getPage(n)
      const { items } = await page.getTextContent()
      const lines: Piece[][] = [[]]
      for (const i of items) {
        if (!('str' in i)) continue
        lines[lines.length - 1].push({ str: i.str, x: i.transform[4], width: i.width })
        if (i.hasEOL) lines.push([])
      }
      const body = lines.map(lineText).join('\n').trim()
      letters += body.replace(/\s/g, '').length
      read = n
      if (body) text += `${text ? '\n\n' : ''}--- صفحة ${n} ---\n${body}`
      page.cleanup()
    }
    if (letters >= SCANNED * read) {
      const cut = text.length > MAX_TEXT || read < doc.numPages
      return { text: cut ? `${text.slice(0, MAX_TEXT)}\n[… بقية الملف انقصّت لأنه طويل: ${doc.numPages} صفحة]` : text, pages: doc.numPages, images: [] }
    }
    const images: Blob[] = []
    for (let n = 1; n <= Math.min(doc.numPages, MAX_SCANNED, scans); n++) {
      const page = await doc.getPage(n)
      const size = page.getViewport({ scale: 1 })
      const viewport = page.getViewport({ scale: Math.min(3, 1600 / Math.max(size.width, size.height)) })
      const canvas = document.createElement('canvas')
      canvas.width = Math.ceil(viewport.width)
      canvas.height = Math.ceil(viewport.height)
      await page.render({ canvas, viewport }).promise
      const blob = await new Promise<Blob | null>((r) => canvas.toBlob(r, 'image/jpeg', 0.9))
      if (blob) images.push(blob)
      page.cleanup()
    }
    return { text: '', pages: doc.numPages, images }
  } finally {
    await task.destroy().catch(() => undefined)
    port.terminate()
    GlobalWorkerOptions.workerPort = null
  }
}
