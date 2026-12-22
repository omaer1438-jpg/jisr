import { isValidElement, memo, type ReactNode } from 'react'
import ReactMarkdown, { defaultUrlTransform, type Components } from 'react-markdown'
import remarkGfm from 'remark-gfm'
import { api, errorText, useStore } from '../store'
import { CodeBlock, Live, MEDIA, MediaView, ReplyId } from './Media'

// ردود النماذج بصيغة Markdown. لا يُعرض أي HTML خام، والروابط تُفتح في المتصفح.

function openLink(href: string | undefined): void {
  if (!href) return
  void api.openExternal(href).catch((e) => useStore.getState().toast(errorText(e), 'error'))
}

const components: Components = {
  a: ({ href, children }) => (
    <a
      href={href}
      onClick={(e) => {
        e.preventDefault()
        openLink(href)
      }}
      title={href}
    >
      {children}
    </a>
  ),
  img: ({ alt, src }) =>
    typeof src === 'string' && MEDIA.test(src) ? (
      <MediaView src={src} about={alt ?? ''} />
    ) : (
      <a
        href={typeof src === 'string' ? src : undefined}
        onClick={(e) => {
          e.preventDefault()
          openLink(typeof src === 'string' ? src : undefined)
        }}
      >
        [صورة{alt ? `: ${alt}` : ''}]
      </a>
    ),
  p: ({ children }) => <p dir="auto">{children}</p>,
  li: ({ children }) => <li dir="auto">{children}</li>,
  h1: ({ children }) => <h3 dir="auto">{children}</h3>,
  h2: ({ children }) => <h3 dir="auto">{children}</h3>,
  h3: ({ children }) => <h4 dir="auto">{children}</h4>,
  h4: ({ children }) => <h4 dir="auto">{children}</h4>,
  blockquote: ({ children }) => <blockquote dir="auto">{children}</blockquote>,
  td: ({ children }) => <td dir="auto">{children}</td>,
  th: ({ children }) => <th dir="auto">{children}</th>,
  pre: ({ children }) => {
    const { className, children: code } = isValidElement<{ className?: string; children?: ReactNode }>(children) ? children.props : {}
    return (
      <CodeBlock lang={/language-(\w+)/.exec(className ?? '')?.[1]?.toLowerCase() ?? ''} code={typeof code === 'string' ? code : ''}>
        {children}
      </CodeBlock>
    )
  },
  code: ({ className, children }) => (
    <code className={className} dir="ltr">
      {children as ReactNode}
    </code>
  ),
  table: ({ children }) => (
    <div className="md-table">
      <table>{children}</table>
    </div>
  )
}

/**
 * الرد وهو ينكتب: الفقرات المكتملة ما تنعاد، وبس آخر فقرة تتحدث. بدونها الرد الطويل يُحسب كله من أوله مع كل كلمة.
 * نقسم عند سطر فاضي بعده بداية فقرة عادية: مو داخل كود، ولا وسط قائمة أو اقتباس.
 */
export function chunks(text: string): string[] {
  const out: string[] = []
  let from = 0
  let fence = ''
  let blank = false
  let at = 0
  for (const line of text.split('\n')) {
    const mark = /^ {0,3}(`{3,}|~{3,})/.exec(line)?.[1]
    if (!fence && blank && from < at && /^[^\s\d>|+*[-]/.test(line)) {
      out.push(text.slice(from, at))
      from = at
    }
    if (mark && !fence) fence = mark
    else if (fence && mark && mark.startsWith(fence) && line.trim() === mark) fence = ''
    blank = !line.trim()
    at += line.length + 1
  }
  out.push(text.slice(from))
  return out
}

const Part = memo(function Part({ text }: { text: string }) {
  return (
    <ReactMarkdown remarkPlugins={[remarkGfm]} components={components} urlTransform={(url) => (MEDIA.test(url) ? url : defaultUrlTransform(url))} skipHtml>
      {text}
    </ReactMarkdown>
  )
})

export const Markdown = memo(function Markdown({ text, live, id }: { text: string; live?: boolean; id?: string }) {
  return (
    <ReplyId value={id ?? ''}>
      <Live value={!!live}>
        <div className="md">{live ? chunks(text).map((part, i) => <Part key={i} text={part} />) : <Part text={text} />}</div>
      </Live>
    </ReplyId>
  )
})
