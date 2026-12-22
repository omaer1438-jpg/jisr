import type { Attachment } from '../shared/attachments'
import { decodeText } from '../shared/decode'
import { num } from './format'
import { api, errorText, useStore } from './store'

// إرفاق الملفات والصور والمحادثات: من السحب، أو Ctrl+V، أو زر «+»، كلها تمر من هنا.

/** نوع بيانات السحب لمحادثة من الشريط الجانبي. */
export const DRAG = 'application/x-jisr-thread'

const MAX_TEXT = 500_000
export const MAX_ATTACHMENTS = 12
// أكبر ضلع: فوقه المزوّد نفسه يصغّرها، أو يرفضها إذا كثرت الصور.
const MAX_SIDE = 2000
// ١٢ صورة بهذا الحجم تدخل كلها في الطلب الواحد.
const MAX_IMAGE = 1_150_000

/**
 * الصورة تنرسم من جديد قبل ما تنحفظ: تصغر إذا كانت كبيرة، وتعتدل إذا كانت مقلوبة،
 * وتنشال منها البيانات المخفية مثل موقع التصوير.
 */
async function drawn(file: Blob): Promise<Uint8Array> {
  let bitmap: ImageBitmap
  try {
    bitmap = await createImageBitmap(file)
  } catch {
    throw new Error('ما قدرت أفتح الصورة. جرّبها بصيغة PNG أو JPG.')
  }
  const photo = file.type === 'image/jpeg'
  let blob: Blob | null = null
  for (let side = MAX_SIDE; side >= 500; side /= 2) {
    const scale = Math.min(1, side / Math.max(bitmap.width, bitmap.height))
    const canvas = new OffscreenCanvas(Math.max(1, Math.round(bitmap.width * scale)), Math.max(1, Math.round(bitmap.height * scale)))
    const ctx = canvas.getContext('2d')!
    ctx.imageSmoothingQuality = 'high'
    if (!photo) {
      ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height)
      blob = await canvas.convertToBlob({ type: 'image/png' })
      if (blob.size <= MAX_IMAGE) break
    }
    // صورة، أو PNG ثقيلة: JPEG على خلفية بيضاء.
    ctx.globalCompositeOperation = 'source-over'
    ctx.fillStyle = '#fff'
    ctx.fillRect(0, 0, canvas.width, canvas.height)
    ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height)
    for (const quality of [0.92, 0.8]) {
      blob = await canvas.convertToBlob({ type: 'image/jpeg', quality })
      if (blob.size <= MAX_IMAGE) break
    }
    if (blob!.size <= MAX_IMAGE) break
  }
  bitmap.close()
  return new Uint8Array(await blob!.arrayBuffer())
}

const MAX_DOCUMENT = 25 * 1024 * 1024

async function bytesOf(file: File): Promise<Uint8Array> {
  try {
    return new Uint8Array(await file.arrayBuffer())
  } catch {
    throw new Error(`ما قدرت أقرأ «${file.name}». إذا هو مجلد، اسحب الملفات اللي داخله.`)
  }
}

async function pdf(file: File, room: number): Promise<Attachment[]> {
  const { readPdf } = await import('./pdf')
  const doc = await readPdf(await bytesOf(file), room).catch(() => {
    throw new Error(`ما قدرت أفتح «${file.name}». يمكن عليه كلمة مرور أو خربان.`)
  })
  if (doc.text) return [{ kind: 'file', name: file.name, content: doc.text }]
  if (doc.images.length === 0) throw new Error(`«${file.name}» فاضي.`)
  if (doc.pages > doc.images.length) useStore.getState().toast(`«${file.name}» مصوّر: أرفقت أول ${num(doc.images.length)} صفحات من ${num(doc.pages)}.`)
  const out: Attachment[] = []
  for (const [i, image] of doc.images.entries()) out.push({ kind: 'image', name: `${file.name} — صفحة ${i + 1}`, file: await api.media.keep(await drawn(image)) })
  return out
}

/**
 * الملف المضغوط يبقى مضغوطًا في مكانه، والحساب يستكشفه بأدواته. تصدير المحادثات: أنت تختار.
 */
async function zip(file: File): Promise<Attachment[]> {
  const z = await api.files.zip(file).catch((e) => {
    throw new Error(`«${file.name}»: ${errorText(e)}`)
  })
  const attached: Attachment[] = [{ kind: 'zip', name: z.name, file: z.file, content: z.content }]
  if (!z.from) return attached
  const { setDialog } = useStore.getState()
  return new Promise((resolve) => {
    let settled = false
    let importing = false
    let gone = false
    const settle = (list: Attachment[]): void => {
      settled = true
      resolve(list)
    }
    const drop = (): void => {
      gone = true
      if (settled || importing) return
      void api.media.discard(z.file).catch(() => undefined)
      settle([])
    }
    setDialog({
      type: 'confirm',
      title: 'هذا تصدير محادثاتك',
      body: `«${z.name}» فيه ${z.chats ? `${num(z.chats)} من محادثاتك في Claude Code` : `محادثاتك من ${z.from === 'claude' ? 'Claude' : 'ChatGPT'}`}. تستوردها عشان تكملها في جسر، أو ترفقه مع رسالتك؟`,
      confirmLabel: 'استورد المحادثات',
      action: async () => {
        importing = true
        try {
          await api.files.importZip(z.file)
          settle([])
        } catch (e) {
          // ما ضبط: النافذة تبقى، وتقدر تعيد أو ترفقه أو تلغي.
          importing = false
          if (gone) drop()
          throw e
        }
      },
      alt: {
        label: 'أرفقه مع الرسالة',
        action: async () => settle(attached)
      },
      onCancel: drop
    })
  })
}

/** room: كم مرفق باقي له مكان. */
async function read(file: File, room: number): Promise<Attachment[]> {
  if (file.type.startsWith('image/') && file.type !== 'image/svg+xml') {
    return [{ kind: 'image', name: /^image\.\w+$/.test(file.name) ? 'صورة ملصوقة' : file.name, file: await api.media.keep(await drawn(file)) }]
  }
  const document = /\.(pdf|docx|xlsx|xlsm|pptx)$/i.exec(file.name)?.[1].toLowerCase()
  if (document) {
    if (file.size > MAX_DOCUMENT) throw new Error(`«${file.name}» أكبر من ٢٥ ميجابايت.`)
    if (document === 'pdf') return pdf(file, room)
    try {
      return [{ kind: 'file', name: file.name, content: await api.files.office(await bytesOf(file)) }]
    } catch (e) {
      throw new Error(`«${file.name}»: ${errorText(e)}`)
    }
  }
  if (/\.zip$/i.test(file.name)) return zip(file)
  if (/\.(7z|rar|tar|gz|tgz)$/i.test(file.name)) throw new Error(`«${file.name}» ما أقدر أفتح هذا النوع. اضغطه بصيغة ZIP وأرفقه.`)
  if (file.size > MAX_TEXT) throw new Error(`«${file.name}» أكبر من ٥٠٠ كيلوبايت.`)
  const bytes = await bytesOf(file)
  if (/\.(doc|xls|ppt)$/i.test(file.name)) throw new Error(`«${file.name}» بصيغة قديمة. احفظه من Office بصيغة ${file.name.split('.').pop()}x وأرفقه.`)
  const content = decodeText(bytes)
  if (content === null) throw new Error(`«${file.name}» نوعه ما ينقرأ. أقرأ الصور و PDF و Word و Excel و PowerPoint و ZIP وأي ملف نصي.`)
  return [{ kind: 'file', name: file.name, content }]
}

function add(key: string, ...a: Attachment[]): void {
  useStore.setState((s) => ({ attachments: { ...s.attachments, [key]: [...(s.attachments[key] ?? []), ...a] } }))
}

const roomIn = (key: string): number => MAX_ATTACHMENTS - (useStore.getState().attachments[key]?.length ?? 0)

function hasRoom(key: string): boolean {
  if (roomIn(key) > 0) return true
  useStore.getState().toast('الحد ١٢ مرفقًا في الرسالة الوحدة.', 'error')
  return false
}

/** يرجع بعد ما تجهز كلها. ملف ما ينقرأ ما يوقف الباقي. */
export async function attachFiles(files: File[]): Promise<void> {
  // المحادثة اللي بدأت فيها، حتى لو فتحت غيرها قبل ما تخلص.
  const key = useStore.getState().activeThreadId ?? ''
  useStore.setState((s) => ({ attaching: s.attaching + 1 }))
  try {
    for (const f of files) {
      if (!hasRoom(key)) return
      try {
        add(key, ...(await read(f, roomIn(key))))
      } catch (e) {
        useStore.getState().toast(errorText(e), 'error')
      }
    }
  } finally {
    useStore.setState((s) => ({ attaching: s.attaching - 1 }))
    document.getElementById('message')?.focus()
  }
}

export async function attachThread(id: string): Promise<void> {
  const s = useStore.getState()
  const key = s.activeThreadId ?? ''
  if (id === key) return s.toast('هذي المحادثة مفتوحة عندك أصلًا، والذكاء يشوفها كاملة.')
  if (!hasRoom(key)) return
  useStore.setState((x) => ({ attaching: x.attaching + 1 }))
  try {
    add(key, { kind: 'chat', ...(await api.threads.transcript(id)) })
  } catch (e) {
    s.toast(errorText(e), 'error')
  } finally {
    useStore.setState((x) => ({ attaching: x.attaching - 1 }))
    document.getElementById('message')?.focus()
  }
}

/** لصقت نصًا طويلًا: ينرفق ملفًا بدل ما يعبّي مربع الكتابة. */
export function attachText(content: string): void {
  const key = useStore.getState().activeThreadId ?? ''
  if (hasRoom(key)) add(key, { kind: 'file', name: 'نص ملصوق', content })
}

export function detach(index: number): void {
  const key = useStore.getState().activeThreadId ?? ''
  const list = useStore.getState().attachments[key] ?? []
  const gone = list[index]
  useStore.setState((s) => ({ attachments: { ...s.attachments, [key]: list.filter((_, i) => i !== index) } }))
  if (gone?.kind === 'image' || gone?.kind === 'zip') void api.media.discard(gone.file).catch(() => undefined)
}
