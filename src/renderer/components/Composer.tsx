import { useCallback, useLayoutEffect, useRef, useState } from 'react'
import { flushSync } from 'react-dom'
import { ArrowUp, Blend, Bot, Crosshair, Square, X } from 'lucide-react'
import { activeTeam, teamOf } from '../../shared/team'
import { useStore } from '../store'
import { profileLabel, providerColor } from '../format'
import { AttachButton, AttachList, DropZone } from './Attachments'
import { WaitingList } from './WaitingList'
import { MicButton } from './MicButton'
import { ModelPicker } from './ModelPicker'
import { WorkButton } from './Work'

const MAX_HEIGHT = 192

export function Composer() {
  const draftKey = useStore((s) => s.activeThreadId ?? '')
  const text = useStore((s) => s.drafts[draftKey] ?? '')
  const setDraft = useStore((s) => s.setDraft)
  const [sending, setSending] = useState(false)
  /** المحادثة اللي ينكتب فيها كلامك الآن. مربعها ما يتعدل باليد لين تخلص. */
  const [speaking, setSpeaking] = useState<string | null>(null)
  const dictation = useRef<{ key: string; original: string; before: string; after: string } | null>(null)
  const locked = speaking === draftKey
  const box = useRef<HTMLTextAreaElement>(null)
  const setText = (value: string) => {
    if (!locked) setDraft(draftKey, value)
  }
  const mode = useStore((s) => s.mode)
  const setMode = useStore((s) => s.setMode)
  const send = useStore((s) => s.send)
  const stop = useStore((s) => s.stop)
  const attached = useStore((s) => (s.attachments[draftKey]?.length ?? 0) > 0)
  const attaching = useStore((s) => s.attaching > 0)
  const commands = useStore((s) => s.commands)
  const packs = useStore((s) => s.extras?.packs) ?? []
  const settings = useStore((s) => s.settings)
  const profiles = useStore((s) => s.profiles)
  const busy = useStore((s) => (s.activeThreadId ? !!s.busy[s.activeThreadId] : false))
  const active = profiles.find((p) => p.id === settings?.activeProfileId)
  // حسابا Claude أو أكثر بالاشتراك: الذكر باسم الحساب أوضح من ‎@Claude.
  const plans = profiles.filter((p) => p.kind === 'plan' && p.provider === 'anthropic')
  const team = settings ? activeTeam(teamOf(settings, profiles)) : []
  const agentsOpen = useStore((s) => s.agentsOpen && !s.canvas && !s.board)
  const setAgentsOpen = useStore((s) => s.setAgentsOpen)
  const members = team.map((m) => ({ m, p: profiles.find((x) => x.id === m.profileId)! })).filter((x) => x.p)
  const picked = useStore((s) => (s.picked && s.picked.threadId === s.activeThreadId ? s.picked : null))
  const setPicked = useStore((s) => s.setPicked)

  // الارتفاع يكبر مع النص حتى حد معيّن ثم يمرّر.
  useLayoutEffect(() => {
    const el = box.current
    if (!el) return
    el.style.height = 'auto'
    el.style.height = `${Math.min(el.scrollHeight, MAX_HEIGHT)}px`
  }, [text])

  const submit = async () => {
    if (sending || locked || attaching) return
    if (!text.trim() && !attached) {
      box.current?.focus()
      return
    }
    setSending(true)
    const key = draftKey
    const ok = await send(text)
    setSending(false)
    // كتبت شيئًا جديدًا وهي تنرسل؟ يبقى.
    if (ok && (useStore.getState().drafts[key] ?? '') === text) setDraft(key, '')
    box.current?.focus()
  }

  const insertAtCaret = (insert: (before: string, after: string) => { value: string; caret: number }) => {
    if (locked) return
    const el = box.current
    const start = el?.selectionStart ?? text.length
    const end = el?.selectionEnd ?? text.length
    const { value, caret } = insert(text.slice(0, start), text.slice(end))
    // النص والمؤشر في نفس اللحظة، حتى لا يسبقهما كتابتك.
    flushSync(() => setText(value))
    if (!el) return
    el.focus()
    el.setSelectionRange(caret, caret)
  }

  const insertMention = (name: string) =>
    insertAtCaret((before, after) => {
      const pad = before && !/\s$/.test(before) ? ' ' : ''
      const token = `@${name}` + (/^\s/.test(after) ? '' : ' ')
      return { value: before + pad + token + after, caret: before.length + pad.length + token.length }
    })

  /** كلامك ينكتب مكان المؤشر وأنت تتكلم، بمسافة عن اللي قبله وبعده. يبقى في محادثته حتى لو فتحت غيرها. */
  const startSpeaking = useCallback(() => {
    const s = useStore.getState()
    const key = s.activeThreadId ?? ''
    const original = s.drafts[key] ?? ''
    const el = box.current
    dictation.current = {
      key,
      original,
      before: original.slice(0, el?.selectionStart ?? original.length),
      after: original.slice(el?.selectionEnd ?? original.length)
    }
    setSpeaking(key)
  }, [])

  const placeCaret = (key: string, caret: number) => {
    const el = box.current
    if (!el || key !== (useStore.getState().activeThreadId ?? '')) return
    el.setSelectionRange(caret, caret)
    if (caret === el.value.length) el.scrollTop = el.scrollHeight
  }

  const speak = useCallback((said: string) => {
    const d = dictation.current
    if (!d) return
    const lead = d.before && !/\s$/.test(d.before) ? ' ' : ''
    const tail = d.after && !/^\s/.test(d.after) ? ' ' : ''
    flushSync(() => useStore.getState().setDraft(d.key, d.before + lead + said + tail + d.after))
    placeCaret(d.key, d.before.length + lead.length + said.length)
  }, [])

  const endSpeaking = useCallback((keep: boolean) => {
    const d = dictation.current
    dictation.current = null
    flushSync(() => {
      setSpeaking(null)
      if (d && !keep) useStore.getState().setDraft(d.key, d.original)
    })
    if (d && !keep) placeCaret(d.key, d.before.length)
    if (d?.key === (useStore.getState().activeThreadId ?? '')) box.current?.focus()
  }, [])

  // «/» في أول الرسالة: اقتراحات الأوامر السريعة.
  const slash = /^\/(\S*)$/.exec(text)
  const suggestions = slash
    ? [...new Set([...commands.map((c) => c.name), ...packs.filter((p) => p.on).flatMap((p) => p.skills)])].filter((n) => n.toLowerCase().startsWith(slash[1].toLowerCase())).slice(0, 5)
    : []

  return (
    <div className="composer-wrap">
      <div className="chips">
        {suggestions.length > 0 ? (
          suggestions.map((name) => (
            <button
              key={name}
              className="chip chip-mono"
              onClick={() => {
                setText(`/${name} `)
                requestAnimationFrame(() => box.current?.focus())
              }}
            >
              <bdi dir="ltr">/{name}</bdi>
            </button>
          ))
        ) : (
          <>
            {plans.length > 1 ? (
              plans.slice(0, 4).map((p) => (
                <button key={p.id} className="chip" title={`يرد ${profileLabel(p)}`} onClick={() => insertMention(p.name)}>
                  <bdi>@{p.name}</bdi>
                </button>
              ))
            ) : (
              <button className="chip" onClick={() => insertMention('Claude')}>
                <bdi dir="ltr">@Claude</bdi>
              </button>
            )}
            <button className="chip" onClick={() => insertMention('ChatGPT')}>
              <bdi dir="ltr">@ChatGPT</bdi>
            </button>
            {profiles.some((p) => p.provider === 'google') && (
              <button className="chip" onClick={() => insertMention('Gemini')}>
                <bdi dir="ltr">@Gemini</bdi>
              </button>
            )}
            {profiles.some((p) => p.provider === 'meta') && (
              <button className="chip" onClick={() => insertMention('Muse')}>
                <bdi dir="ltr">@Muse</bdi>
              </button>
            )}
            <button
              className="chip"
              aria-pressed={mode === 'duo'}
              onClick={() => setMode('duo')}
            >
              <Blend size={14} strokeWidth={1.75} aria-hidden />
              الفريق
            </button>
          </>
        )}
      </div>

      <WaitingList />
      <DropZone />
      <div className="composer">
        <AttachList />
        {picked && (
          <div className="picked">
            <Crosshair size={14} strokeWidth={1.75} aria-hidden />
            <span className="picked-text">
              أشّرت على <bdi dir="ltr">{picked.selector.split(' > ').at(-1)}</bdi>
              {picked.text && <span className="muted-text"> «{picked.text.slice(0, 40)}»</span>} في «{picked.title}»
            </span>
            <button className="icon-btn" aria-label="شيل الجزء المختار" onClick={() => setPicked(null)}>
              <X size={14} strokeWidth={1.75} aria-hidden />
            </button>
          </div>
        )}
        <label htmlFor="message" className="sr-only">
          رسالتك
        </label>
        <textarea
          id="message"
          ref={box}
          rows={1}
          value={text}
          readOnly={locked}
          placeholder={picked ? 'وش تبي تغيّر في هذا الجزء؟' : busy ? 'اكتب لهم وهم يشتغلون…' : mode === 'duo' ? 'رسالة للفريق…' : 'اكتب، أو اذكر حسابًا بـ @'}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            // مثل Claude: Enter يرسل، و Shift+Enter سطر جديد.
            if (e.key === 'Enter' && !e.shiftKey && !e.altKey && !e.nativeEvent.isComposing) {
              e.preventDefault()
              void submit()
            }
          }}
        />
        <div className="composer-row" data-speaking={locked}>
          <div className="composer-tools">
            <AttachButton />
            <WorkButton />
            <MicButton onStart={startSpeaking} onText={speak} onEnd={endSpeaking} />
            {mode === 'duo' && profiles.length > 0 ? (
              <button className="active-account team-btn" aria-expanded={agentsOpen} title="وكلاء الفريق: أضف وشِل وحدد نموذج كل واحد" onClick={() => setAgentsOpen(!agentsOpen)}>
                <Bot size={14} strokeWidth={1.75} aria-hidden />
                <span className="sr-only">الوكلاء: </span>
                {members.length === 0 && 'كلهم موقّفين'}
                {members.map(({ m, p }, i) => (
                  <span key={i} className="team-chip" title={profileLabel(p)}>
                    {i > 0 && <span className="muted-text">{settings?.duoKind === 'sequential' ? 'ثم' : 'و'}</span>}
                    <span className="dot dot-8" style={{ background: providerColor[p.provider] }} aria-hidden="true" />
                    {m.role}
                  </span>
                ))}
              </button>
            ) : (
              active && (
                <span className="active-account">
                  <span className="sr-only">الحساب الذي يرد: </span>
                  <span className="dot dot-8" style={{ background: providerColor[active.provider] }} aria-hidden="true" />
                  {profileLabel(active)}
                </span>
              )
            )}
            {mode === 'chat' && active && <ModelPicker key={active.id} p={active} />}
          </div>
          {busy && (
            <button className="send send-stop" aria-label="إيقاف" title="إيقاف الرد" onClick={() => void stop()}>
              <Square size={16} strokeWidth={1.75} aria-hidden />
            </button>
          )}
          {(!busy || !!text.trim() || attached) && (
            <button className="send" aria-label="إرسال" title={busy ? 'توصله وهو يشتغل (Enter)' : 'إرسال (Enter)'} onClick={() => void submit()} disabled={sending || locked || attaching}>
              <ArrowUp size={18} strokeWidth={1.75} aria-hidden />
            </button>
          )}
        </div>
      </div>
    </div>
  )
}
