import { app } from 'electron'
import type { Message, Profile, Provider } from '../shared/types'
import { all, get, now, run } from './db'
import { attachmentText, splitAttachments } from '../shared/attachments'
import { toast } from './events'
import { features } from './features'
import { countImages, IMAGE_TOKENS } from './vision'
import { addUsage, getSettings } from './repo'
import { streamFor } from './providers/dispatch'
import type { ChatMessage } from './providers/types'

// بناء السياق لأي حساب: المحادثة ملك جسر، وكل حساب يستلمها كاملة.

export const providerName: Record<Provider, string> = { anthropic: 'Claude', openai: 'ChatGPT', google: 'Gemini', meta: 'Muse' }

/** رسالة بصيغة محايدة، ومعها من كتبها. */
export interface Turn {
  role: 'user' | 'assistant'
  content: string
  provider: Provider | null
  seq: number
}

const KEEP_RECENT = 20

type TurnSource = Pick<Message, 'role' | 'status' | 'content' | 'provider' | 'seq'>

/** الرسائل التي تدخل السياق: رسائلك والردود المكتملة أو الموقوفة، وفواصل الدمج. */
export function toTurns(messages: TurnSource[]): Turn[] {
  const out: Turn[] = []
  for (const m of messages) {
    if (m.role === 'user' && m.status === 'done' && m.content.trim()) {
      out.push({ role: 'user', content: m.content, provider: null, seq: m.seq })
    } else if (m.role === 'assistant' && (m.status === 'done' || m.status === 'stopped') && m.content.trim()) {
      out.push({ role: 'assistant', content: m.content, provider: m.provider, seq: m.seq })
    } else if (m.role === 'note' && m.content.trim()) {
      out.push({ role: 'user', content: `[— من محادثة: ${m.content} —]`, provider: null, seq: m.seq })
    }
  }
  return out
}

export function threadTurns(threadId: string, beforeSeq?: number): Turn[] {
  const rows = all<TurnSource>(
    `SELECT id, seq, role, provider, content, status FROM messages
     WHERE thread_id = :threadId AND seq < :beforeSeq ORDER BY seq`,
    { threadId, beforeSeq: beforeSeq ?? Number.MAX_SAFE_INTEGER }
  )
  return toTurns(rows)
}

/**
 * يحوّل الرسائل لصيغة المزوّد الهدف: ردود المزوّد الآخر تبدأ باسمه بين قوسين،
 * والرسائل المتتالية من نفس الدور تُدمج، وأول رسالة دائمًا من المستخدم.
 */
export function render(turns: Turn[], target: Provider): ChatMessage[] {
  const out: ChatMessage[] = []
  for (const t of turns) {
    const content =
      t.role === 'assistant' && t.provider && t.provider !== target ? `[${providerName[t.provider]}]\n${t.content}` : t.content
    const last = out[out.length - 1]
    if (last && last.role === t.role) last.content += `\n\n${content}`
    else out.push({ role: t.role, content })
  }
  if (out[0]?.role === 'assistant') out.unshift({ role: 'user', content: '[بداية المحادثة]' })
  return out
}

/** التعليمات الخفية: ملاحظة جسر، ثم العامة، ثم المجموعة، ثم الأمر السريع. */
export function systemFor(profile: Profile, groupId: string | null, command?: string, work = ''): string {
  const name = providerName[profile.provider]
  const other = profile.provider === 'anthropic' ? 'ChatGPT' : 'Claude'
  const note =
    `You are ${name}, replying inside Jisr, a desktop app where the user keeps one shared conversation ` +
    `across several AI assistants (Claude, ChatGPT, Gemini and Muse). Assistant turns that begin with a bracketed name such as ` +
    `"[${other}]" were written by that other assistant: treat them as part of this same conversation and continue ` +
    `from where it left off. Never start your own reply with a bracketed name.` +
    (features().preview
      ? ` Jisr opens designs in a live, interactive panel next to the chat. For any visual work (brand identity, logo, poster, page, app screen, chart, drawing, animation), reply with one complete self-contained file in a single html code block: inline CSS and JS, SVG inline, no external files, links or network (fonts that are installed on Windows only, such as Segoe UI, Tahoma, Sakkal Majalla, Arabic Typesetting; images as inline SVG or data: URLs). Give it a short <title>. A brand identity fits on one page: logo and its variations, colours with their codes, type, and examples in use. When the user asks to change a design, send the whole updated file again with the same <title>, then say in one line what changed. If the user points at a part of the design, change that part and keep the rest as it is. When the user asks for an app or site with several screens, or for several options or prototypes to compare, send each screen or option as its own complete html block with its own distinct <title> (for example ${'«الرئيسية», «الإعدادات», «خيار ٢»'}): Jisr lays them side by side on a zoomable board. To offer a variant of a design without replacing it, give it a new <title> such as ${'«… — بديل»'}.`
      : '')
  // العامة محفوظة في الإعدادات، وتعليمات المجموعة في جدول المجموعات.
  const group = groupId ? get<{ name: string; prompt: string; folder: string | null }>('SELECT name, prompt, folder_path folder FROM groups WHERE id = :groupId', { groupId }) : undefined
  const project = group?.folder
    ? `This conversation belongs to the user's code project «${group.name}» in the folder ${group.folder}. When the user asks about the project, its files are there (you can read them only if that folder is in the allowed folders).`
    : ''
  return [note, work, project, getSettings().globalPrompt.trim(), group?.prompt.trim() ?? '', command?.trim() ?? ''].filter(Boolean).join('\n\n')
}

export const estimateTokens = (text: string): number => Math.ceil(text.length / 2.5) + countImages(text) * IMAGE_TOKENS

function contextLimit(profile: Profile): number {
  const forced = app.isPackaged ? 0 : Number(process.env['JISR_TEST_CONTEXT_LIMIT'])
  if (forced > 0) return forced
  const info = profile.models.find((m) => m.id === profile.model)
  return info?.maxInput ?? (profile.provider === 'anthropic' ? 200_000 : 128_000)
}

function size(messages: ChatMessage[]): number {
  return messages.reduce((n, m) => n + estimateTokens(m.content) + 4, 0)
}

export function transcript(turns: Turn[]): string {
  return turns
    .map((t) => `${t.role === 'user' ? 'المستخدم' : t.provider ? providerName[t.provider] : 'المساعد'}:\n${t.content}`)
    .join('\n\n')
}

/** أقل شيء يبقى من ملف مرفق لما تضيق النافذة. */
const KEEP_FILE = 4_000
const told = new Set<string>()

/** ملف كبير في رسالة قديمة: ينقص منه بقدر الزايد، بدل ما تسقط الرسالة كلها ويختفي الملف بدون علم. */
function squeeze(threadId: string, turns: Turn[], over: number): Turn[] {
  const parsed = turns.map((t, i) => (i < turns.length - 1 && t.role === 'user' ? splitAttachments(t.content) : null))
  const files = parsed.flatMap((p, turn) => (p?.list ?? []).flatMap((a, at) => (a.kind === 'image' ? [] : [{ turn, at, name: a.name, left: a.content.length }])))
  const cut = new Set<(typeof files)[number]>()
  while (over > 0) {
    const big = files.reduce<(typeof files)[number] | null>((m, f) => (f.left > KEEP_FILE && f.left > (m?.left ?? 0) ? f : m), null)
    if (!big) break
    const drop = Math.min(big.left - KEEP_FILE, Math.ceil(over * 2.5) + 200)
    big.left -= drop
    over -= drop / 2.5
    cut.add(big)
  }
  if (cut.size === 0) return turns
  if (!told.has(threadId)) {
    told.add(threadId)
    toast(`المحادثة أطول من اللي يشيله هذا النموذج، فانقصّ جزء من «${[...cut][0].name}».`, 'info')
  }
  return turns.map((t, i) => {
    const p = parsed[i]
    const mine = [...cut].filter((f) => f.turn === i)
    if (!p || mine.length === 0) return t
    const list = p.list.map((a, at) => {
      const f = mine.find((x) => x.at === at)
      return f && a.kind !== 'image' ? { ...a, content: `${a.content.slice(0, f.left)}\n[… بقية الملف انقصّت لأن المحادثة طالت على هذا النموذج]` } : a
    })
    return { ...t, content: list.map(attachmentText).join('') + p.rest }
  })
}

/**
 * يقص المحادثة لتناسب نافذة النموذج: إذا طالت، يُلخّص الجزء القديم مرة واحدة
 * ويُحفظ في summaries، وتبقى آخر ٢٠ رسالة كاملة.
 */
export async function fitToWindow(opts: {
  threadId: string
  profile: Profile
  apiKey: string
  turns: Turn[]
  system: string
  signal: AbortSignal
}): Promise<ChatMessage[]> {
  const { profile, turns } = opts
  const budget = Math.max(2_000, Math.floor(contextLimit(profile) * 0.75) - 8_000 - estimateTokens(opts.system))
  const full = render(turns, profile.provider)
  if (size(full) <= budget) return full

  let recent = turns.slice(-KEEP_RECENT)
  const older = turns.slice(0, Math.max(0, turns.length - KEEP_RECENT))
  let head: ChatMessage[] = []

  if (older.length > 0) {
    const upTo = older[older.length - 1].seq
    let summary = get<{ content: string }>('SELECT content FROM summaries WHERE thread_id = :threadId AND up_to_seq = :upTo', {
      threadId: opts.threadId,
      upTo
    })?.content
    if (!summary) {
      let text = transcript(older)
      const maxChars = Math.floor(budget * 2.5 * 0.8)
      if (text.length > maxChars) text = text.slice(text.length - maxChars)
      try {
        const out = await streamFor(profile, {
          apiKey: opts.apiKey,
          model: profile.model,
          maxOutput: 4_000,
          system: 'You write faithful, compact summaries of conversations.',
          messages: [
            {
              role: 'user',
              content:
                'لخّص المحادثة التالية بدقة وإيجاز. احفظ القرارات والأرقام والأسماء والكود المهم، ' +
                'واكتب الملخص بلغة المحادثة نفسها.\n\n' +
                text
            }
          ],
          signal: opts.signal,
          onToken: () => {}
        })
        addUsage(profile.id, out.tokensIn + out.tokensOut)
        summary = out.text.trim()
        if (summary) {
          run(
            `INSERT INTO summaries(thread_id, up_to_seq, content, created_at) VALUES(:threadId, :upTo, :content, :createdAt)
             ON CONFLICT(thread_id, up_to_seq) DO UPDATE SET content = excluded.content`,
            { threadId: opts.threadId, upTo, content: summary, createdAt: now() }
          )
        }
      } catch (e) {
        if (opts.signal.aborted) throw e
        summary = undefined
      }
    }
    if (summary) head = [{ role: 'user', content: `[ملخص ما سبق في هذه المحادثة]\n${summary}` }]
  }

  // إذا ما زالت أطول من النافذة، تسقط أقدم الرسائل الحديثة واحدة واحدة.
  const over = size([...head, ...render(recent, profile.provider)]) - budget
  if (over > 0) recent = squeeze(opts.threadId, recent, over)
  let messages = render(recent, profile.provider)
  while (recent.length > 1 && size([...head, ...messages]) > budget) {
    recent = recent.slice(1)
    messages = render(recent, profile.provider)
  }
  const merged = [...head]
  for (const m of messages) {
    const last = merged[merged.length - 1]
    if (last && last.role === m.role) last.content += `\n\n${m.content}`
    else merged.push({ ...m })
  }
  if (merged[0]?.role === 'assistant') merged.unshift({ role: 'user', content: '[بداية المحادثة]' })
  return merged
}
