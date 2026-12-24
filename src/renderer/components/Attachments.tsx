import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { FileArchive, FileText, FileUp, MessagesSquare, Paperclip, Plus, X } from 'lucide-react'
import type { Attachment } from '../../shared/attachments'
import { attachFiles, attachText, attachThread, detach, DRAG } from '../attach'
import { num } from '../format'
import { rtl } from '../lang'
import { useStore } from '../store'
import { Menu, type MenuState } from './Sidebar'

const ICON = { size: 14, strokeWidth: 1.75, 'aria-hidden': true } as const
const NONE: Attachment[] = []
/** نص ملصوق أطول من كذا ينرفق ملفًا. */
const LONG = 6_000

/** زر «+»: ملف أو صورة من الجهاز، أو محادثة من جسر. */
export function AttachButton() {
  const setDialog = useStore((s) => s.setDialog)
  const [menu, setMenu] = useState<MenuState | null>(null)
  const button = useRef<HTMLButtonElement>(null)
  const input = useRef<HTMLInputElement>(null)
  const close = useCallback(() => {
    setMenu(null)
    button.current?.focus()
  }, [])
  return (
    <>
      <button
        ref={button}
        className="attach"
        aria-label="إرفاق"
        title="أرفق صورة أو ملف أو محادثة"
        aria-haspopup="menu"
        onClick={(e) => {
          const r = e.currentTarget.getBoundingClientRect()
          setMenu({
            x: rtl ? r.right - 220 : r.left,
            y: r.top - 124,
            title: 'أرفق مع رسالتك',
            items: [
              { label: 'صورة أو ملف من جهازك', icon: FileUp, run: () => input.current?.click() },
              { label: 'محادثة من جسر', icon: MessagesSquare, run: () => setDialog({ type: 'search', attach: true }) }
            ]
          })
        }}
      >
        <Plus size={18} strokeWidth={1.75} aria-hidden />
      </button>
      <input
        ref={input}
        type="file"
        multiple
        hidden
        aria-label="ملفات للإرفاق"
        onChange={(e) => {
          const files = [...(e.target.files ?? [])]
          e.target.value = ''
          if (files.length) void attachFiles(files)
        }}
      />
      {menu && createPortal(<Menu menu={menu} onClose={close} />, document.body)}
    </>
  )
}

/** المرفقات فوق مربع الكتابة قبل الإرسال. */
export function AttachList() {
  const list = useStore((s) => s.attachments[s.activeThreadId ?? ''] ?? NONE)
  const attaching = useStore((s) => s.attaching > 0)
  if (list.length === 0 && !attaching) return null
  return (
    <ul className="attached" aria-label="المرفقات">
      {list.map((a, i) => (
        <li key={i} className={`attached-item${a.kind === 'image' ? ' attached-image' : ''}`}>
          <Item a={a} />
          <button className="attached-x" aria-label={`شِل ${a.name}`} title="شِله" onClick={() => detach(i)}>
            <X size={12} strokeWidth={2} aria-hidden />
          </button>
        </li>
      ))}
      {attaching && <li className="attached-item pulse">يجهّز…</li>}
    </ul>
  )
}

function Item({ a }: { a: Attachment }) {
  const size = useMemo(() => (a.kind === 'image' ? 0 : a.content.split('\n').length), [a])
  if (a.kind === 'image') return <img src={`jisr-media://m/${a.file}`} alt={a.name} title={a.name} draggable={false} />
  return (
    <>
      {a.kind === 'chat' ? <MessagesSquare {...ICON} /> : a.kind === 'zip' ? <FileArchive {...ICON} /> : <FileText {...ICON} />}
      <span className="attached-name" dir="auto" title={a.name}>
        {a.name}
      </span>
      <span className="muted-text">{a.kind === 'chat' ? 'محادثة' : a.kind === 'zip' ? `${num(parseInt(a.content, 10) || 0)} ملف` : `${num(size)} سطر`}</span>
    </>
  )
}

/** المرفقات داخل رسالة مرسلة: الصورة تبان، والملف ينفتح بالضغط. */
export function SentAttachments({ list, above }: { list: Attachment[]; above?: boolean }) {
  return (
    <span className={`sent-attached${above ? ' above' : ''}`}>
      {list.map((a, i) =>
        a.kind === 'image' ? (
          <img key={i} className="sent-image" src={`jisr-media://m/${a.file}`} alt={a.name} title={a.name} />
        ) : (
          <details key={i} className="sent-file">
            <summary>
              <Item a={a} />
            </summary>
            <pre dir="auto" tabIndex={0}>
              {a.content}
            </pre>
          </details>
        )
      )}
    </span>
  )
}

/** السحب فوق النافذة واللصق في أي مكان في المحادثة. */
export function DropZone() {
  const [over, setOver] = useState<'files' | 'chat' | null>(null)
  const shown = useRef(over)
  shown.current = over

  useEffect(() => {
    const show = (what: 'files' | 'chat' | null): void => {
      if (shown.current === what) return
      setOver(what)
      // التصاميم الحية تبلع السحب، فنوقفها لين يخلص.
      document.body.toggleAttribute('data-dropping', what !== null)
    }
    const blocked = (): boolean => !!useStore.getState().dialog || useStore.getState().approvals.length > 0
    const kind = (e: globalThis.DragEvent): 'files' | 'chat' | null => {
      const types = e.dataTransfer?.types ?? []
      if (types.includes(DRAG)) return (e.target as Element | null)?.closest?.('.main') ? 'chat' : null
      return types.includes('Files') ? 'files' : null
    }
    const onOver = (e: globalThis.DragEvent): void => {
      const what = kind(e)
      if (!what) return show(null)
      e.preventDefault()
      e.dataTransfer!.dropEffect = blocked() ? 'none' : 'copy'
      show(blocked() ? null : what)
    }
    const onLeave = (e: globalThis.DragEvent): void => {
      if (!e.relatedTarget) show(null)
    }
    const onDrop = (e: globalThis.DragEvent): void => {
      const what = kind(e)
      show(null)
      if (!what) return
      e.preventDefault()
      if (blocked()) return
      if (what === 'chat') void attachThread(e.dataTransfer!.getData(DRAG))
      else void attachFiles([...e.dataTransfer!.files])
    }
    const end = (): void => show(null)
    const onPaste = (e: ClipboardEvent): void => {
      const files = [...(e.clipboardData?.files ?? [])]
      // نص ومعه صورة (نسخ من Word أو Excel): المقصود النص.
      const text = e.clipboardData?.getData('text/plain') ?? ''
      if (blocked()) return
      const field = (e.target as Element | null)?.closest?.('input, textarea') as HTMLTextAreaElement | null
      if (field && field.id !== 'message') return
      if (text.length > LONG && field && !field.readOnly) {
        e.preventDefault()
        return attachText(text)
      }
      if (files.length === 0 || text) return
      e.preventDefault()
      void attachFiles(files)
    }
    window.addEventListener('dragover', onOver)
    window.addEventListener('dragleave', onLeave)
    window.addEventListener('drop', onDrop)
    window.addEventListener('dragend', end)
    window.addEventListener('paste', onPaste)
    return () => {
      show(null)
      document.body.removeAttribute('data-dropping')
      window.removeEventListener('dragover', onOver)
      window.removeEventListener('dragleave', onLeave)
      window.removeEventListener('drop', onDrop)
      window.removeEventListener('dragend', end)
      window.removeEventListener('paste', onPaste)
    }
  }, [])

  if (!over) return null
  return (
    <div className="drop-here" role="status">
      <Paperclip size={22} strokeWidth={1.75} aria-hidden />
      {over === 'chat' ? 'اترك المحادثة هنا، وتنرفق مع رسالتك' : 'اترك الملف أو الصورة هنا'}
    </div>
  )
}
