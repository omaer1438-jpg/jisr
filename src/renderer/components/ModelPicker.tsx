import { useEffect, useRef, useState } from 'react'
import { Check, ChevronDown, Plus, X } from 'lucide-react'
import { api, errorText, useStore } from '../store'
import { effortOf } from '../../shared/rules'
import type { ModelInfo, Profile, ProfilePatch } from '../../shared/types'
import { effortName, profileLabel } from '../format'
import { rtl } from '../lang'

// النموذج ومستوى الجهد من مربع الكتابة نفسه، بدون الإعدادات. التغيير يبدأ من الرسالة الجاية.

/** الحالية، ثم اللي كتبتها أنت، ثم الأقدم. */
export function modelGroups(models: ModelInfo[]): { title: string; list: ModelInfo[] }[] {
  return [
    { title: 'الحالية', list: models.filter((m) => !m.older && !m.custom) },
    { title: 'أضفتها أنت', list: models.filter((m) => m.custom) },
    { title: 'إصدارات أقدم', list: models.filter((m) => m.older && !m.custom) }
  ].filter((g) => g.list.length > 0)
}

/** قائمة محفوظة من قبل ما فيها مستويات الجهد: نجيبها مرة من المزوّد. */
export function completeModels(p: Profile): void {
  if (p.hasKey && p.models.some((m) => !m.efforts && !m.custom)) void api.profiles.refreshModels(p.id).then(useStore.getState().refreshProfiles, () => undefined)
}

export const versionHint = (p: Profile): string => (p.provider === 'anthropic' ? 'مثل: opus 5.5' : p.provider === 'openai' ? 'مثل: gpt-6.2-sol' : p.provider === 'google' ? 'مثل: gemini-3.5-pro' : 'معرّف النموذج')

export function ModelPicker({ p }: { p: Profile }) {
  const [open, setOpen] = useState(false)
  const box = useRef<HTMLDivElement>(null)
  const button = useRef<HTMLButtonElement>(null)
  const toast = useStore((s) => s.toast)
  const refreshProfiles = useStore((s) => s.refreshProfiles)
  const effort = effortOf(p)
  const model = p.models.find((m) => m.id === p.model)?.label ?? p.model
  const [version, setVersion] = useState('')
  const [adding, setAdding] = useState(false)
  const groups = modelGroups(p.models)

  useEffect(() => {
    if (!open) return
    box.current?.querySelector<HTMLElement>('[aria-pressed="true"]')?.focus()
    const away = (e: PointerEvent) => !box.current?.contains(e.target as Node) && setOpen(false)
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return
      setOpen(false)
      button.current?.focus()
    }
    document.addEventListener('pointerdown', away)
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('pointerdown', away)
      document.removeEventListener('keydown', onKey)
    }
  }, [open])

  const update = async (patch: ProfilePatch) => {
    try {
      await api.profiles.update(p.id, patch)
      await refreshProfiles()
    } catch (e) {
      toast(errorText(e), 'error')
    }
  }

  const addVersion = async () => {
    if (!version.trim() || adding) return
    setAdding(true)
    try {
      const id = await api.profiles.addModel(p.id, version)
      await update({ model: id })
      setVersion('')
    } catch (e) {
      toast(errorText(e), 'error')
    } finally {
      setAdding(false)
    }
  }

  const removeVersion = async (id: string) => {
    try {
      await api.profiles.removeModel(p.id, id)
      await refreshProfiles()
    } catch (e) {
      toast(errorText(e), 'error')
    }
  }

  const toggle = () => {
    if (!open) completeModels(p)
    setOpen(!open)
  }

  return (
    <div className="model-pick" ref={box}>
      <button
        ref={button}
        className="model-btn"
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-label={`نموذج ${profileLabel(p)}: ${model}${effort.levels.length ? `، الجهد ${effort.chosen ? effortName(effort.chosen) : 'تلقائي'}` : ''}`}
        title="غيّر النموذج والجهد"
        onClick={toggle}
      >
        <bdi>{model}</bdi>
        {effort.chosen && <span className="muted-text">{effortName(effort.chosen)}</span>}
        <ChevronDown size={14} strokeWidth={1.75} aria-hidden />
      </button>
      {open && (
        <div className="model-menu" role="dialog" aria-label={`نموذج ${profileLabel(p)}`}>
          <div className="model-menu-title">نموذج {profileLabel(p)}</div>
          <div className="model-list">
            {groups.map((g) => (
              <div key={g.title} role="group" aria-label={g.title}>
                {groups.length > 1 && <div className="model-group">{g.title}</div>}
                {g.list.map((m) => (
                  <div key={m.id} className="model-row">
                    <button className="model-item" aria-pressed={m.id === p.model} title={m.id} onClick={() => void update({ model: m.id })}>
                      <bdi>{m.label}</bdi>
                      {m.note && <span className="model-hint">{m.note}</span>}
                      {m.id === p.model && <Check size={16} strokeWidth={1.75} aria-hidden />}
                    </button>
                    {m.custom && (
                      <button className="icon-btn icon-btn-sm2" aria-label={`شِل ${m.label}`} title="شِله من القائمة" onClick={() => void removeVersion(m.id)}>
                        <X size={14} strokeWidth={1.75} aria-hidden />
                      </button>
                    )}
                  </div>
                ))}
              </div>
            ))}
          </div>
          <form
            className="model-add"
            onSubmit={(e) => {
              e.preventDefault()
              void addVersion()
            }}
          >
            <input className="field field-sm" dir={version || !rtl ? 'auto' : 'rtl'} value={version} maxLength={80} placeholder={`إصدار ثاني، ${versionHint(p)}`} aria-label="رقم إصدار ثاني" onChange={(e) => setVersion(e.target.value)} />
            <button className="icon-btn" aria-label="أضف الإصدار" title="أضفه واختره" disabled={!version.trim() || adding}>
              <Plus size={16} strokeWidth={1.75} aria-hidden />
            </button>
          </form>
          {effort.levels.length > 0 && (
            <>
              <div className="model-menu-title">الجهد (Effort)</div>
              <div className="effort-list">
                {[null, ...effort.levels].map((l) => (
                  <button key={l ?? 'auto'} className="effort-item" aria-pressed={effort.chosen === l} title={l ?? effort.usual ?? undefined} onClick={() => void update({ effort: l })}>
                    {l ? effortName(l) : effort.usual ? `تلقائي (${effortName(effort.usual)})` : 'تلقائي'}
                  </button>
                ))}
              </div>
              <p className="model-note">جهد أعلى: تفكير أكثر، ورد أبطأ، ويصرف من حدّك أسرع.</p>
            </>
          )}
        </div>
      )}
    </div>
  )
}
