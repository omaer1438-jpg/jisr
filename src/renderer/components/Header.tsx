import { useState } from 'react'
import { Combine, Pencil, Trash2 } from 'lucide-react'
import { api, errorText, NEW_TITLE, useStore } from '../store'

const ACTION = { size: 16, strokeWidth: 1.75, 'aria-hidden': true } as const

export function Header() {
  const detail = useStore((s) => s.detail)
  const gemini = useStore((s) => s.profiles.some((p) => p.provider === 'google'))
  const muse = useStore((s) => s.profiles.some((p) => p.provider === 'meta'))
  const mode = useStore((s) => s.mode)
  const setMode = useStore((s) => s.setMode)

  return (
    <header className="header">
      <div className="header-start">{detail ? <TitleArea key={detail.thread.id} /> : <h1 className="header-title" />}</div>

      <div className="mode-switch" role="group" aria-label="طريقة العرض">
        <button aria-pressed={mode === 'chat'} onClick={() => setMode('chat')}>
          محادثة
        </button>
        <button aria-pressed={mode === 'duo'} onClick={() => setMode('duo')}>
          فريق
        </button>
      </div>

      <div className="legend" role="group" aria-label="ألوان الحسابات">
        <span className="legend-item">
          <span className="dot dot-6" style={{ background: 'var(--claude)' }} aria-hidden="true" />
          Claude
        </span>
        <span className="legend-item">
          <span className="dot dot-6" style={{ background: 'var(--chatgpt)' }} aria-hidden="true" />
          ChatGPT
        </span>
        {gemini && (
          <span className="legend-item">
            <span className="dot dot-6" style={{ background: 'var(--gemini)' }} aria-hidden="true" />
            Gemini
          </span>
        )}
        {muse && (
          <span className="legend-item">
            <span className="dot dot-6" style={{ background: 'var(--muse)' }} aria-hidden="true" />
            Muse
          </span>
        )}
      </div>
    </header>
  )
}

function TitleArea() {
  const detail = useStore((s) => s.detail)!
  const setDialog = useStore((s) => s.setDialog)
  const toast = useStore((s) => s.toast)
  const refreshLists = useStore((s) => s.refreshLists)
  const deleteThread = useStore((s) => s.deleteThread)
  const [editing, setEditing] = useState(false)
  const [value, setValue] = useState(detail.thread.title)
  const id = detail.thread.id
  const empty = detail.messages.length === 0

  const save = async () => {
    setEditing(false)
    if (value.trim() === detail.thread.title) return
    try {
      await api.threads.rename(id, value)
      await refreshLists()
    } catch (e) {
      setValue(detail.thread.title)
      toast(errorText(e), 'error')
    }
  }

  if (editing) {
    return (
      <form
        className="title-form"
        onSubmit={(e) => {
          e.preventDefault()
          void save()
        }}
      >
        <label htmlFor="thread-title" className="sr-only">
          اسم المحادثة
        </label>
        <input
          id="thread-title"
          className="field field-sm title-input"
          autoFocus
          maxLength={120}
          value={value}
          onChange={(e) => setValue(e.target.value)}
          onBlur={() => void save()}
          onKeyDown={(e) => {
            if (e.key === 'Escape') {
              setValue(detail.thread.title)
              setEditing(false)
            }
          }}
        />
      </form>
    )
  }

  return (
    <>
      <h1 className="header-title" title={detail.thread.title}>
        {detail.thread.title}
      </h1>
      {!(empty && detail.thread.title === NEW_TITLE) && (
        <div className="title-actions">
          <button className="icon-btn icon-btn-sm2" aria-label="إعادة تسمية المحادثة" title="إعادة تسمية" onClick={() => setEditing(true)}>
            <Pencil {...ACTION} />
          </button>
          <button
            className="icon-btn icon-btn-sm2"
            aria-label="دمج مع محادثات أخرى"
            title="دمج مع محادثات أخرى"
            onClick={() => setDialog({ type: 'merge' })}
          >
            <Combine {...ACTION} />
          </button>
          <button
            className="icon-btn icon-btn-sm2"
            aria-label="حذف المحادثة"
            title="حذف"
            onClick={() =>
              setDialog({
                type: 'confirm',
                title: 'حذف المحادثة؟',
                body: `«${detail.thread.title}» ستُحذف نهائيًا من جهازك.`,
                confirmLabel: 'حذف',
                danger: true,
                action: () => deleteThread(id)
              })
            }
          >
            <Trash2 {...ACTION} />
          </button>
        </div>
      )}
    </>
  )
}
