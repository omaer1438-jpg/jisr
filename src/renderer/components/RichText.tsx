import { Fragment, useMemo, type ReactNode } from 'react'
import { Crosshair } from 'lucide-react'
import { splitAttachments } from '../../shared/attachments'
import { findMentions } from '../../shared/mentions'
import { providerColor } from '../format'
import { num } from '../format'
import { splitPicked, useStore } from '../store'
import { SentAttachments } from './Attachments'

/** نص الرسالة، مع تلوين ‎@Claude و‎@ChatGPT و‎@اسم الحساب بلون المزوّد. */
export function RichText({ text }: { text: string }) {
  const profiles = useStore((s) => s.profiles)
  const parts: ReactNode[] = []
  let last = 0
  for (const m of findMentions(text, profiles.map((p) => p.name))) {
    const at = m.index
    const provider = m.provider ?? profiles.find((p) => p.name === m.name)!.provider
    if (at > last) parts.push(text.slice(last, at))
    parts.push(
      <bdi key={at} dir={m.provider ? 'ltr' : 'auto'} className="mention" style={{ color: providerColor[provider] }}>
        {text.slice(at, at + m.length)}
      </bdi>
    )
    last = at + m.length
  }
  if (last < text.length) parts.push(text.slice(last))
  return <Fragment>{parts}</Fragment>
}

/** رسالتك: المرفقات فوق، وبعدها كلامك. */
export function UserText({ text }: { text: string }) {
  const { list, rest } = useMemo(() => splitAttachments(text), [text])
  return (
    <>
      {list.length > 0 && <SentAttachments list={list} above={!!rest} />}
      {rest && <Said text={rest} />}
    </>
  )
}

/** إذا أشّرت على جزء من تصميم، يطلع سطر صغير بدل الكود اللي انرسل معها. */
function Said({ text }: { text: string }) {
  const p = splitPicked(text)
  if (!p) return <RichText text={text} />
  return (
    <>
      <span className="msg-picked">
        <Crosshair size={13} strokeWidth={1.75} aria-hidden />
        <span>
          أشّرت على <bdi dir="ltr">{p.selector.split(' > ').at(-1)}</bdi>
          {p.text && ` «${p.text.slice(0, 40)}»`} في «{p.title}» · نسخة {num(p.version)}
        </span>
      </span>
      <RichText text={p.rest} />
    </>
  )
}
