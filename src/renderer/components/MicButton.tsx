import { useCallback, useEffect, useRef, useState } from 'react'
import { Check, Mic, X } from 'lucide-react'
import { api, errorText, useStore } from '../store'
import { num, pct } from '../format'
import { record, warmUp, type Recording } from '../voice/dictation'
import { Waveform } from './Waveform'

const MAX_SECONDS = 10 * 60

type Phase = 'idle' | 'starting' | 'recording' | 'writing'

interface Props {
  /** بدأ التسجيل. */
  onStart: () => void
  /** كلامك لين الآن: يتحدث وأنت تتكلم. */
  onText: (text: string) => void
  /** انتهى. keep: خلّ اللي انكتب، وإلا رجّع الرسالة مثل ما كانت. */
  onEnd: (keep: boolean) => void
}

/** زر المايكروفون: كلامك ينكتب في مربع الرسالة وأنت تتكلم. لا يُرسل شيء حتى ترسله أنت. */
export function MicButton({ onStart, onText, onEnd }: Props) {
  const toast = useStore((s) => s.toast)
  const setDialog = useStore((s) => s.setDialog)
  const [phase, setPhase] = useState<Phase>('idle')
  const [seconds, setSeconds] = useState(0)
  const [levels, setLevels] = useState<readonly number[]>([])
  const [ready, setReady] = useState(true)
  const [download, setDownload] = useState<number | null>(null)
  const recording = useRef<Recording | null>(null)
  const alive = useRef(true)
  const near = useRef<ReturnType<typeof setTimeout>>(undefined)

  useEffect(() => {
    alive.current = true
    void api.voice.status().then((s) => alive.current && setDownload(s.received === null ? null : s.received / s.total))
    const off = api.onEvent((e) => {
      if (e.type === 'voice') setDownload(e.status.received === null ? null : e.status.received / e.status.total)
    })
    return () => {
      alive.current = false
      off()
      recording.current?.cancel()
      recording.current = null
    }
  }, [])

  const start = useCallback(async () => {
    const status = await api.voice.status()
    if (!status.ready) {
      setDialog({
        type: 'confirm',
        title: 'تجهيز الكلام إلى نص',
        body: `ينزّل جسر نموذج Whisper مرة وحدة (${num(Math.round(status.total / 1_000_000))} ميجابايت). بعدها يشتغل على جهازك بدون إنترنت وبدون تكلفة، وصوتك ما يطلع من جهازك.`,
        confirmLabel: 'نزّل',
        action: async () => {
          toast('بدأ التنزيل. كمّل شغلك، والزر يعرض التقدم.')
          void api.voice.download().then(
            () => toast('جهز. اضغط المايكروفون وتكلم.'),
            (e) => toast(errorText(e), 'error')
          )
        }
      })
      return
    }
    setPhase('starting')
    try {
      warmUp(status.fast)
      const r = await record((text) => alive.current && onText(text))
      if (!alive.current) return r.cancel()
      recording.current = r
      onStart()
      setLevels(r.levels)
      setReady(r.ready())
      setSeconds(0)
      setPhase('recording')
    } catch (e) {
      setPhase('idle')
      toast(errorText(e), 'error')
    }
  }, [onStart, onText, setDialog, toast])

  const finish = useCallback(async () => {
    const r = recording.current
    if (!r) return
    recording.current = null
    setPhase('writing')
    let keep = true
    try {
      const { text, missed } = await r.stop()
      if (text) onText(text)
      if (missed) toast('جزء من كلامك ما انكتب. راجع النص.', 'error')
      else if (!text) {
        keep = false
        toast('ما سمعت كلام. قرّب من المايكروفون وجرّب مرة ثانية.', 'error')
      }
    } catch (e) {
      keep = false
      toast(errorText(e), 'error')
    }
    onEnd(keep)
    if (alive.current) setPhase('idle')
  }, [onEnd, onText, toast])

  const cancel = useCallback(() => {
    recording.current?.cancel()
    recording.current = null
    onEnd(false)
    setPhase('idle')
  }, [onEnd])

  // الوقت، وهل النموذج جاهز، أثناء التسجيل.
  useEffect(() => {
    if (phase !== 'recording') return
    const began = Date.now()
    const t = setInterval(() => {
      const s = Math.floor((Date.now() - began) / 1000)
      setSeconds(s)
      setReady(recording.current?.ready() ?? true)
      if (s >= MAX_SECONDS) void finish()
    }, 250)
    return () => clearInterval(t)
  }, [phase, finish])

  // Ctrl+Shift+Space يبدأ وينهي، و Escape يلغي.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (useStore.getState().dialog) return
      if (e.code === 'Space' && e.ctrlKey && e.shiftKey && !e.repeat) {
        e.preventDefault()
        if (phase === 'idle' && download === null) void start()
        else if (phase === 'recording') void finish()
      } else if (e.key === 'Escape' && phase === 'recording') {
        e.preventDefault()
        cancel()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [phase, download, start, finish, cancel])

  if (phase === 'recording' || phase === 'writing') {
    const time = `${num(Math.floor(seconds / 60))}:${num(seconds % 60).padStart(2, '٠')}`
    return (
      <div className="voice-bar" data-writing={phase === 'writing'}>
        <button className="attach" aria-label="ألغِ التسجيل" title="إلغاء (Esc)" disabled={phase === 'writing'} onClick={cancel}>
          <X size={14} strokeWidth={1.75} aria-hidden />
        </button>
        <Waveform levels={levels} moving={phase === 'recording'} />
        {phase === 'writing' ? (
          <span role="status">يكتب…</span>
        ) : (
          <>
            {!ready && <span role="status" title="كمّل كلامك، بينكتب أول ما يجهز">يتجهز…</span>}
            <span role="timer" aria-label="مدة التسجيل">
              {time}
            </span>
          </>
        )}
        <button className="send" aria-label="خلصت، اكتب كلامي" title="خلصت (Ctrl+Shift+Space)" disabled={phase === 'writing'} onClick={() => void finish()}>
          <Check size={14} strokeWidth={1.75} aria-hidden />
        </button>
      </div>
    )
  }
  if (download !== null) {
    return (
      <span className="mic-live">
        <span role="status">ينزّل الصوت {pct(download * 100)}</span>
        <button className="attach" aria-label="أوقف التنزيل" title="أوقف التنزيل" onClick={() => void api.voice.cancel()}>
          <X size={18} strokeWidth={1.75} aria-hidden />
        </button>
      </span>
    )
  }
  return (
    <button
      className="attach"
      aria-label="تكلّم بدل الكتابة"
      title="تكلّم بدل الكتابة (Ctrl+Shift+Space)"
      disabled={phase === 'starting'}
      onPointerEnter={() => {
        // وقفت على الزر؟ النموذج يتجهز من الآن.
        near.current = setTimeout(() => void api.voice.status().then((s) => s.ready && alive.current && warmUp(s.fast)), 120)
      }}
      onPointerLeave={() => clearTimeout(near.current)}
      onClick={() => void start()}
    >
      <Mic size={18} strokeWidth={1.75} aria-hidden />
    </button>
  )
}
