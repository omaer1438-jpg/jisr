// تحويل محادثة من ملف التصدير الرسمي إلى صيغة جسر المحايدة.

export interface ImportedMessage {
  externalId: string
  role: 'user' | 'assistant'
  content: string
  model: string | null
  createdAt: number
}

export interface ImportedConversation {
  externalId: string
  title: string
  createdAt: number
  updatedAt: number
  /** مشروع claude.ai الذي فيه المحادثة. */
  projectId?: string
  messages: ImportedMessage[]
}

type Obj = Record<string, unknown>
const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v)
const str = (v: unknown): string => (typeof v === 'string' ? v : '')

function time(v: unknown, fallback: number): number {
  if (typeof v === 'number' && Number.isFinite(v)) return v < 1e12 ? Math.round(v * 1000) : Math.round(v)
  if (typeof v === 'string') {
    const t = Date.parse(v)
    if (!Number.isNaN(t)) return t
  }
  return fallback
}

const MAX_ATTACHMENT = 50_000

/* ───────── Claude: conversations.json ───────── */

export function looksLikeClaude(item: unknown): boolean {
  return isObj(item) && Array.isArray(item['chat_messages'])
}

export function fromClaude(item: unknown): ImportedConversation | null {
  if (!looksLikeClaude(item)) return null
  const c = item as Obj
  const id = str(c['uuid']) || str(c['id'])
  if (!id) return null
  const created = time(c['created_at'], Date.now())
  const messages: ImportedMessage[] = []
  let index = 0
  for (const raw of c['chat_messages'] as unknown[]) {
    index++
    if (!isObj(raw)) continue
    const sender = str(raw['sender'])
    const role = sender === 'human' ? 'user' : sender === 'assistant' ? 'assistant' : null
    if (!role) continue
    let text = ''
    if (Array.isArray(raw['content']) && raw['content'].length > 0) {
      text = (raw['content'] as unknown[])
        .filter((b): b is Obj => isObj(b) && b['type'] === 'text')
        .map((b) => str(b['text']))
        .join('\n\n')
    }
    if (!text.trim()) text = str(raw['text'])
    const extras: string[] = []
    for (const list of [raw['attachments'], raw['files']]) {
      if (!Array.isArray(list)) continue
      for (const f of list) {
        if (!isObj(f)) continue
        const name = str(f['file_name']) || 'ملف'
        const body = str(f['extracted_content']).trimEnd()
        if (body) {
          const cut = body.length > MAX_ATTACHMENT ? `${body.slice(0, MAX_ATTACHMENT)}\n[… بقية الملف لم تُستورد]` : body
          extras.push(`[مرفق: ${name}]\n${cut}`)
        } else {
          extras.push(`[مرفق: ${name}]`)
        }
      }
    }
    const content = [text.trim(), ...extras].filter(Boolean).join('\n\n')
    if (!content) continue
    messages.push({
      externalId: str(raw['uuid']) || `${id}:${index}`,
      role,
      content,
      model: null,
      createdAt: time(raw['created_at'], created)
    })
  }
  const firstUser = messages.find((m) => m.role === 'user')?.content ?? ''
  return {
    externalId: id,
    title: str(c['name']).trim() || shortTitle(firstUser),
    projectId: str(c['project_uuid']) || (isObj(c['project']) ? str(c['project']['uuid']) : '') || undefined,
    createdAt: created,
    updatedAt: time(c['updated_at'], created),
    messages
  }
}

/* ───────── ChatGPT: conversations.json ───────── */

export function looksLikeChatGPT(item: unknown): boolean {
  return isObj(item) && isObj(item['mapping'])
}

// علامات الاستشهاد الداخلية في تصدير ChatGPT (حروف من المنطقة الخاصة في يونيكود).
const CITATION = /[^]*/g
const PRIVATE_USE = /[-]/g
const OLD_CITATION = /【\d+(?::\d+)?†[^】]*】/g

function partsText(parts: unknown[]): string {
  const out: string[] = []
  for (const p of parts) {
    if (typeof p === 'string') out.push(p)
    else if (isObj(p)) {
      const type = str(p['content_type'])
      if (type === 'image_asset_pointer') out.push('[صورة]')
      else if (type === 'audio_transcription') out.push(str(p['text']))
      else if (typeof p['text'] === 'string') out.push(p['text'] as string)
    }
  }
  return out.join('\n').replace(CITATION, '').replace(OLD_CITATION, '').replace(PRIVATE_USE, '')
}

export function fromChatGPT(item: unknown): ImportedConversation | null {
  if (!looksLikeChatGPT(item)) return null
  const c = item as Obj
  const id = str(c['conversation_id']) || str(c['id'])
  if (!id) return null
  const mapping = c['mapping'] as Record<string, unknown>
  const created = time(c['create_time'], Date.now())

  // الفرع الظاهر في المحادثة: من current_node صعودًا إلى الجذر.
  const chain: Obj[] = []
  let nodeId = str(c['current_node'])
  if (!nodeId || !isObj(mapping[nodeId])) {
    // بدون current_node: آخر عقدة بدون أبناء.
    const leaves = Object.values(mapping).filter((n) => isObj(n) && (!Array.isArray(n['children']) || n['children'].length === 0))
    nodeId = isObj(leaves[leaves.length - 1]) ? str((leaves[leaves.length - 1] as Obj)['id']) : ''
  }
  const seen = new Set<string>()
  while (nodeId && isObj(mapping[nodeId]) && !seen.has(nodeId)) {
    seen.add(nodeId)
    const node = mapping[nodeId] as Obj
    chain.push(node)
    nodeId = str(node['parent'])
  }
  chain.reverse()

  const messages: ImportedMessage[] = []
  for (const node of chain) {
    const m = node['message']
    if (!isObj(m)) continue
    const author = isObj(m['author']) ? str(m['author']['role']) : ''
    if (author !== 'user' && author !== 'assistant') continue
    const meta = isObj(m['metadata']) ? m['metadata'] : {}
    if (meta['is_visually_hidden_from_conversation'] === true) continue
    const recipient = str(m['recipient'])
    if (recipient && recipient !== 'all') continue
    const content = isObj(m['content']) ? m['content'] : {}
    const type = str(content['content_type'])
    if (type !== 'text' && type !== 'multimodal_text') continue
    const text = Array.isArray(content['parts']) ? partsText(content['parts']).trim() : ''
    if (!text) continue
    messages.push({
      externalId: str(m['id']) || str(node['id']),
      role: author,
      content: text,
      model: str(meta['model_slug']) || null,
      createdAt: time(m['create_time'], created)
    })
  }
  const firstUser = messages.find((m) => m.role === 'user')?.content ?? ''
  return {
    externalId: id,
    title: str(c['title']).trim() || shortTitle(firstUser),
    createdAt: created,
    updatedAt: time(c['update_time'], created),
    messages
  }
}

export function shortTitle(text: string): string {
  const line = text.trim().split('\n')[0].trim()
  if (!line) return 'محادثة مستوردة'
  return line.length > 60 ? `${line.slice(0, 60)}…` : line
}

/* ───────── Claude: مشاريع claude.ai ───────── */

export interface ImportedProject {
  id: string
  name: string
  prompt: string
  docs: { name: string; content: string }[]
}

export function claudeProject(item: unknown): ImportedProject | null {
  if (!isObj(item) || item['is_starter_project'] === true) return null
  const id = str(item['uuid'])
  const name = str(item['name']).replace(/\s+/g, ' ').trim().slice(0, 60)
  if (!id || !name) return null
  const docs = (Array.isArray(item['docs']) ? item['docs'] : []).filter(isObj).map((d) => ({ name: str(d['filename']) || 'ملف', content: str(d['content']) }))
  return { id, name, prompt: str(item['prompt_template']).trim(), docs: docs.filter((d) => d.content.trim()) }
}

/* ───────── Claude Code: ملف ‎.jsonl لكل محادثة ───────── */

/** رسائلك من مشاريع claude.ai توصل ملفوفة بوسوم: نطلع كلامك منها. */
function spokenIn(wake: string): string {
  const plain: Record<string, string> = { lt: '<', gt: '>', quot: '"', amp: '&' }
  return [...wake.matchAll(/<message [^>]*\bfrom="human"[^>]*>([\s\S]*?)<\/message>/g)]
    .map((m) => m[1].replace(/<attachment [\s\S]*?(<\/attachment>|\/>)/g, '').replace(/&(?:#(\d{1,6})|(lt|gt|quot|amp));/g, (_, n: string, k: string) => (n ? String.fromCodePoint(Number(n)) : plain[k])).trim())
    .filter(Boolean)
    .join('\n\n')
}

/** كلامك وكلام Claude فقط. نتائج الأدوات والتفكير والرسائل الداخلية تبقى في الأصل. */
export class CodeChat {
  cwd = ''
  private title = ''
  private named = ''
  private readonly list: ImportedMessage[] = []

  line(raw: string): void {
    // أغلب حجم الملف سجلات داخلية: نتجاوزها بدون ما نفكها.
    if (!/"type":"(user|assistant|ai-title|custom-title|summary)"|"role":"assistant"/.test(raw.length > 4_000 ? raw.slice(0, 2_000) + raw.slice(-2_000) : raw)) return
    let o: Obj
    try {
      const j: unknown = JSON.parse(raw)
      if (!isObj(j)) return
      o = j
    } catch {
      return
    }
    if (o['type'] === 'custom-title') this.named = str(o['customTitle'])
    else if (o['type'] === 'ai-title') this.title = str(o['aiTitle'])
    else if (o['type'] === 'summary') this.title ||= str(o['summary'])
    if (o['type'] !== 'user' && o['type'] !== 'assistant') return
    this.cwd ||= str(o['cwd'])
    const origin = o['origin']
    if (o['isSidechain'] || o['isMeta'] || o['isCompactSummary'] || o['isApiErrorMessage'] || (isObj(origin) && origin['kind'] !== 'human')) return
    const m = isObj(o['message']) ? o['message'] : {}
    const content = m['content']
    let text = typeof content === 'string' ? content : Array.isArray(content) ? content.filter((b): b is Obj => isObj(b) && b['type'] === 'text').map((b) => str(b['text'])).join('\n\n') : ''
    if (o['type'] === 'user') {
      const image = Array.isArray(content) && content.some((b) => isObj(b) && b['type'] === 'image')
      text = text.replace(/<(system-reminder|ide_opened_file|ide_selection|local-command-stdout|local-command-caveat|command-message|command-args)>[\s\S]*?<\/\1>/g, '').replace(/<\/?command-name>/g, '')
      // مرفق مكتوب بمساره الكامل: يكفي اسمه. والمقاطعة ليست كلامًا.
      text = text.replace(/@"[^"\n]*[\\/]([^"\\/\n]+)"/g, '[ملف: $1]').replace(/^\[Request interrupted by user[^\]]*\]$/gm, '')
      text = text.replace(/<wake [\s\S]*?<\/wake>/g, spokenIn)
      if (image) text = `[صورة]\n${text}`
    }
    text = text.trim().slice(0, 200_000)
    const id = str(o['uuid'])
    if (!text || !id) return
    const last = this.list[this.list.length - 1]
    // رد واحد ينكتب على دفعات بين الأدوات: نجمعها.
    if (o['type'] === 'assistant' && last?.role === 'assistant') last.content += `\n\n${text}`
    else this.list.push({ externalId: id, role: o['type'], content: text, model: o['type'] === 'assistant' ? str(m['model']) || null : null, createdAt: time(o['timestamp'], Date.now()) })
  }

  done(id: string): ImportedConversation | null {
    const first = this.list.find((m) => m.role === 'user')
    if (!first) return null
    const plain = (s: string): string => s.replace(/@"[^"]*("|$)|\[(صورة|ملف: [^\]]*)\]/g, ' ').replace(/\s+/g, ' ').trim()
    const spoken = this.list.find((m) => m.role === 'user' && plain(m.content))
    return {
      externalId: id,
      title: plain([this.named, this.title].find((t) => t && !t.includes('<wake ')) ?? '').slice(0, 120) || shortTitle(spoken ? plain(spoken.content) : first.content),
      createdAt: this.list[0].createdAt,
      updatedAt: this.list[this.list.length - 1].createdAt,
      messages: this.list
    }
  }
}
