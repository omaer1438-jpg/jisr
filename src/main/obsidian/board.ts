import { randomInt } from 'node:crypto'
import { decompressFromBase64 } from './lz'

// سبورات Excalidraw في Obsidian: نقرأها، ونضيف لها قسمًا جديدًا تحت اللي فيها. ما نغيّر ولا نمسح شيء موجود.

export type Color = 'yellow' | 'blue' | 'green' | 'pink' | 'purple' | 'gray'
export const COLORS: Record<Color, string> = { yellow: '#ffec99', blue: '#e3edff', green: '#d3f9d8', pink: '#ffc9c9', purple: '#eebefa', gray: '#e9ecef' }

export interface Note {
  title?: string
  text: string
  color?: Color
}
export interface Section {
  heading?: string
  notes: Note[]
  /** أسهم بين البطاقات، بترتيبها من صفر. */
  links?: [number, number][]
}

type El = Record<string, unknown> & { id: string; type: string; x: number; y: number; width: number; height: number; isDeleted?: boolean }
interface Scene {
  type: string
  version: number
  source: string
  elements: El[]
  appState: Record<string, unknown>
  files: Record<string, unknown>
}

/** Excalidraw يصغّر الصورة لحد 10% بس: أكبر من كذا ما تنقرأ لما تفتحها. */
export const MAX_W = 12_000
export const MAX_H = 7_000

const CARD_W = 380
const GAP = 40
const PAD = 20
const SIZE = 20
const LINE = 1.25
const CHARS = 30
const RLM = '\u200F'

// السياج اللي يقفل لازم يكون في سطر لحاله: نص فيه ``` داخل الرسمة ما يقطعها.
const DRAWING = /\n##? Drawing\n```(compressed-json|json)\n([\s\S]*?)\n?```(?=\n|$)/

export class BoardError extends Error {}

export function readScene(md: string): Scene {
  const m = DRAWING.exec(md.replace(/\r\n/g, '\n'))
  if (!m) throw new BoardError('This file is not an Excalidraw board.')
  try {
    const raw = m[1] === 'json' ? m[2] : decompressFromBase64(m[2])
    const s = JSON.parse(raw ?? '') as Scene
    if (!Array.isArray(s.elements)) throw new Error()
    return s
  } catch {
    throw new BoardError('This board could not be read.')
  }
}

const live = (s: Scene): El[] => s.elements.filter((e) => !e.isDeleted)

export function bounds(els: El[]): { minX: number; minY: number; maxX: number; maxY: number } | null {
  if (els.length === 0) return null
  let minX = Infinity
  let minY = Infinity
  let maxX = -Infinity
  let maxY = -Infinity
  const ok = (n: unknown): n is number => typeof n === 'number' && Number.isFinite(n)
  for (const e of els) {
    // عنصر ناقص (سواه برنامج ثاني بدون مقاس) ما يخرب الحساب: ناخذ اللي مضبوط منه بس.
    if (!ok(e.x) || !ok(e.y)) continue
    const pts = Array.isArray(e['points']) ? (e['points'] as unknown[]).filter((p): p is [number, number] => Array.isArray(p) && ok(p[0]) && ok(p[1])) : null
    const xs = pts?.length ? pts.map((p) => e.x + p[0]) : [e.x, e.x + (ok(e.width) ? e.width : 0)]
    const ys = pts?.length ? pts.map((p) => e.y + p[1]) : [e.y, e.y + (ok(e.height) ? e.height : 0)]
    minX = Math.min(minX, ...xs)
    maxX = Math.max(maxX, ...xs)
    minY = Math.min(minY, ...ys)
    maxY = Math.max(maxY, ...ys)
  }
  return minX === Infinity ? null : { minX, minY, maxX, maxY }
}

/** اللي مكتوب في السبورة، من فوق لتحت ومن اليمين لليسار. */
export function describe(md: string, limit = 6000): string {
  const s = readScene(md)
  const els = live(s)
  const b = bounds(els)
  // نص البطاقة الواحدة يطلع مع بعض: نرتب بمكان مجموعته، وبعدها من فوق لتحت داخلها.
  const spot = new Map<string, { y: number; x: number }>()
  for (const e of els) {
    const g = (e['groupIds'] as string[] | undefined)?.[0]
    if (!g) continue
    const s = spot.get(g)
    spot.set(g, { y: Math.min(s?.y ?? Infinity, e.y), x: Math.max(s?.x ?? -Infinity, e.x + e.width) })
  }
  const at = (e: El): { y: number; x: number } => spot.get((e['groupIds'] as string[] | undefined)?.[0] ?? '') ?? { y: e.y, x: e.x + e.width }
  const texts = els
    .filter((e) => e.type === 'text')
    .sort((a, b2) => Math.round(at(a).y / 40) - Math.round(at(b2).y / 40) || at(b2).x - at(a).x || a.y - b2.y)
    .map((e) => String(e['originalText'] ?? e['text'] ?? '').replaceAll(RLM, '').trim())
    .filter(Boolean)
  const size = b ? `${Math.round(b.maxX - b.minX)}×${Math.round(b.maxY - b.minY)}` : 'empty'
  let body = texts.join('\n---\n')
  if (body.length > limit) body = `${body.slice(0, limit)}\n…(cut)`
  return `${els.length} elements, size ${size} (limit ${MAX_W}×${MAX_H}).\n\n${body || '(no text)'}`
}

function wrap(text: string, max = CHARS): string[] {
  const out: string[] = []
  for (const para of text.replace(/\r/g, '').split('\n')) {
    let line = ''
    for (const word of para.split(/\s+/).filter(Boolean)) {
      if (line && line.length + 1 + word.length > max) {
        out.push(line)
        line = word
      } else line = line ? `${line} ${word}` : word
    }
    out.push(line)
  }
  return out
}

const ID_CHARS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789'
const newId = (): string => Array.from({ length: 8 }, () => ID_CHARS[randomInt(ID_CHARS.length)]).join('')

function base(type: string, x: number, y: number, width: number, height: number, group: string): El {
  return {
    id: newId(),
    type,
    x,
    y,
    width,
    height,
    angle: 0,
    strokeColor: '#1e1e1e',
    backgroundColor: 'transparent',
    fillStyle: 'solid',
    strokeWidth: 1,
    strokeStyle: 'solid',
    roughness: 0,
    opacity: 100,
    groupIds: group ? [group] : [],
    frameId: null,
    roundness: null,
    seed: randomInt(1, 2 ** 31 - 1),
    version: 1,
    versionNonce: randomInt(1, 2 ** 31 - 1),
    isDeleted: false,
    boundElements: [],
    updated: Date.now(),
    link: null,
    locked: false
  }
}

function textEl(x: number, y: number, width: number, lines: string[], size: number, group: string): El {
  // علامة الاتجاه أول كل سطر، عشان العربي ينكتب من اليمين حتى لو بدأ السطر بكلمة إنجليزية.
  const body = lines.map((l) => RLM + l).join('\n')
  return {
    ...base('text', x, y, width, lines.length * size * LINE, group),
    text: body,
    originalText: body,
    rawText: body,
    fontSize: size,
    fontFamily: 2,
    textAlign: 'right',
    verticalAlign: 'top',
    containerId: null,
    lineHeight: LINE,
    autoResize: false
  }
}

/** يضيف القسم تحت اللي في السبورة، من اليمين لليسار. يرجع الملف الجديد. */
export function addSection(original: string, section: Section): { md: string; added: number } {
  const crlf = original.includes('\r\n')
  const md = crlf ? original.replace(/\r\n/g, '\n') : original
  const scene = readScene(md)
  const old = bounds(live(scene))
  const cols = Math.min(4, Math.max(1, section.notes.length))
  const width = cols * CARD_W + (cols - 1) * GAP
  // تحت اللي فيها، أو على يساره: اللي يخلي السبورة أصغر. السبورة تنقرأ من اليمين.
  const tries = old
    ? [
        { right: old.maxX, top: old.maxY + 200 },
        { right: old.minX - 200, top: old.minY }
      ]
    : [{ right: width, top: 0 }]
  let best: { fresh: El[]; ratio: number } | null = null
  for (const t of tries) {
    const fresh = layout(section, cols, width, t.right, t.top)
    const ratio = fill(bounds([...live(scene), ...fresh]))
    if (!best || ratio < best.ratio) best = { fresh, ratio }
  }
  const fresh = best?.fresh ?? []
  const numbers = (v: unknown): boolean => (typeof v === 'number' ? Number.isFinite(v) : Array.isArray(v) ? v.every(numbers) : true)
  if (!fresh.every((e) => ['x', 'y', 'width', 'height', 'points'].every((k) => numbers(e[k])))) throw new BoardError('Could not place the cards on this board.')
  // سبورة أكبر من الحد من قبل (وتشتغل عندك): المهم ما نكبّرها أكثر.
  if ((best?.ratio ?? 0) > Math.max(1, fill(old)) + 1e-9) {
    throw new BoardError(`This board would grow past ${MAX_W}×${MAX_H} and become unreadable when opened. Put this in a new board instead.`)
  }

  scene.elements = [...scene.elements, ...fresh]
  // نصوص السبورة تنحفظ مرتين: في قسم Text Elements وفي الرسمة. الإضافة تقرأ الأول.
  const notes = fresh
    .filter((e) => e.type === 'text')
    .map((e) => `${String(e['text'])} ^${e.id}\n\n`)
    .join('')
  // ` داخل النص يتكتب \u0060 (نفس المعنى في JSON) عشان ما يقفل السياج.
  let out = md.replace(DRAWING, () => `\n## Drawing\n\`\`\`json\n${JSON.stringify(scene).replace(/`/g, '\\u0060')}\n\`\`\``)
  const head = out.indexOf('## Text Elements\n')
  if (head >= 0) {
    const at = head + '## Text Elements\n'.length
    out = out.slice(0, at) + notes + out.slice(at)
  } else {
    out = out.replace(/\n%%\n## Drawing\n/, () => `\n## Text Elements\n${notes}%%\n## Drawing\n`)
  }
  return { md: crlf ? out.replace(/\n/g, '\r\n') : out, added: fresh.length }
}

/** كم تملأ من الحد: فوق 1 يعني أكبر منه. */
const fill = (b: ReturnType<typeof bounds>): number => (b ? Math.max((b.maxX - b.minX) / MAX_W, (b.maxY - b.minY) / MAX_H) : 0)

function layout(section: Section, cols: number, width: number, right: number, top: number): El[] {
  let y = top
  const fresh: El[] = []

  if (section.heading?.trim()) {
    const lines = wrap(section.heading.trim(), Math.max(CHARS, Math.floor(width / 20)))
    const h = textEl(right - width, y, width, lines, 36, '')
    fresh.push(h)
    y += h.height + GAP
  }

  const cards: El[] = []
  for (let row = 0; row * cols < section.notes.length; row++) {
    let tallest = 0
    for (let col = 0; col < cols; col++) {
      const note = section.notes[row * cols + col]
      if (!note) break
      const group = newId()
      const x = right - (col + 1) * CARD_W - col * GAP
      const parts: El[] = []
      let ty = y + PAD
      if (note.title?.trim()) {
        const t = textEl(x + PAD, ty, CARD_W - 2 * PAD, wrap(note.title.trim(), CHARS - 6), 26, group)
        parts.push(t)
        ty += t.height + 10
      }
      if (note.text.trim()) {
        const t = textEl(x + PAD, ty, CARD_W - 2 * PAD, wrap(note.text.trim()), SIZE, group)
        parts.push(t)
        ty += t.height
      }
      const height = Math.max(90, ty - y + PAD)
      const card = { ...base('rectangle', x, y, CARD_W, height, group), backgroundColor: COLORS[note.color ?? 'yellow'] ?? COLORS.yellow, roundness: { type: 3 } }
      cards.push(card)
      fresh.push(card, ...parts)
      tallest = Math.max(tallest, height)
    }
    y += tallest + GAP
  }

  for (const [a, b] of section.links ?? []) {
    const from = cards[a]
    const to = cards[b]
    if (!from || !to || a === b) continue
    const fc = { x: from.x + from.width / 2, y: from.y + from.height / 2 }
    const tc = { x: to.x + to.width / 2, y: to.y + to.height / 2 }
    const across = Math.abs(tc.x - fc.x) >= Math.abs(tc.y - fc.y)
    const s = across ? { x: tc.x < fc.x ? from.x : from.x + from.width, y: fc.y } : { x: fc.x, y: tc.y > fc.y ? from.y + from.height : from.y }
    const e = across ? { x: tc.x < fc.x ? to.x + to.width : to.x, y: tc.y } : { x: tc.x, y: tc.y > fc.y ? to.y : to.y + to.height }
    fresh.push({
      ...base('arrow', s.x, s.y, Math.abs(e.x - s.x), Math.abs(e.y - s.y), ''),
      strokeColor: '#5b6178',
      strokeWidth: 2,
      roundness: { type: 2 },
      points: [
        [0, 0],
        [e.x - s.x, e.y - s.y]
      ],
      lastCommittedPoint: null,
      startBinding: null,
      endBinding: null,
      startArrowhead: null,
      endArrowhead: 'arrow',
      elbowed: false
    })
  }
  return fresh
}

/** سبورة فاضية بنفس شكل اللي تسويها الإضافة. */
export function emptyBoard(): string {
  const scene: Scene = {
    type: 'excalidraw',
    version: 2,
    source: 'https://github.com/zsviczian/obsidian-excalidraw-plugin',
    elements: [],
    appState: { theme: 'dark', viewBackgroundColor: '#ffffff', currentItemFontFamily: 2, gridSize: null },
    files: {}
  }
  return [
    '---',
    '',
    'excalidraw-plugin: parsed',
    'tags: [excalidraw]',
    '',
    '---',
    "==⚠  Switch to EXCALIDRAW VIEW in the MORE OPTIONS menu of this document. ⚠== You can decompress Drawing data with the command palette: 'Decompress current Excalidraw file'. For more info check in plugin settings under 'Saving'",
    '',
    '',
    '# Excalidraw Data',
    '',
    '## Text Elements',
    '%%',
    '## Drawing',
    '```json',
    JSON.stringify(scene),
    '```',
    '%%',
    ''
  ].join('\n')
}
