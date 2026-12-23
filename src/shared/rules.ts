import type { Profile } from './types'

type Side = Pick<Profile, 'id' | 'provider' | 'kind'>

/**
 * من يكمل مكان من تلقائيًا إذا خلص حدّه: مزوّد ثانٍ، أو نفس المزوّد بطريقة دفع ثانية (اشتراك ← مفتاح).
 * بين حسابين من نفس المزوّد والنوع: تختاره بديلًا، بس ما ينتقل الشغل إلا بضغطتك (التلقائي التفاف على حد الاشتراك).
 */
export const canTakeOver = (from: Side, to: Side): boolean =>
  from.id !== to.id && (from.provider !== to.provider || from.kind !== to.kind)

/** الحسابات اللي تقدر تكمّل عليها بضغطة: بديلك المختار أولًا، ثم اللي ينتقل لها الشغل تلقائيًا، ثم الباقي، واللي وقف قبل شوي آخرهم. */
export function takeOvers<P extends Side & Pick<Profile, 'hasKey'>>(from: Side, all: P[], chosen: string | null, stopped: string | null = null): P[] {
  const rank = (p: P): number => (p.id === stopped ? 3 : p.id === chosen ? 0 : canTakeOver(from, p) ? 1 : 2)
  return all.filter((p) => p.id !== from.id && p.hasKey).sort((a, b) => rank(a) - rank(b))
}

/**
 * الجهد لهذا الحساب: المستويات التي يقبلها نموذجه، واختيارك منها، واللي ينرسل فعلًا.
 * اختيار ما يقبله النموذج الحالي يرجع تلقائيًا.
 */
export function effortOf(p: Pick<Profile, 'model' | 'models' | 'effort'>): { levels: string[]; chosen: string | null; usual: string | null } {
  const m = p.models.find((x) => x.id === p.model)
  const levels = m?.efforts ?? []
  return { levels, chosen: p.effort && levels.includes(p.effort) ? p.effort : null, usual: m?.defaultEffort ?? null }
}

/** الحساب بنموذج وجهد يخصّون وكيلًا واحدًا. نموذج انشال من القائمة: يرجع لنموذج الحساب. */
export function withOwn<P extends Pick<Profile, 'model' | 'models' | 'effort'>>(p: P, own?: { model?: string; effort?: string }): P {
  const model = own?.model && p.models.some((m) => m.id === own.model) ? own.model : p.model
  return { ...p, model, effort: own?.effort ?? p.effort }
}

/** أسماء أدوات جسر كما تقرأها. */
const TITLES: Record<string, string> = {
  list_files: 'عرض الملفات',
  read_file: 'قراءة ملف',
  search_files: 'البحث في الملفات',
  write_file: 'كتابة ملف',
  edit_file: 'تعديل ملف',
  zip_list: 'ملفات المضغوط',
  zip_read: 'قراءة ملف من المضغوط',
  zip_search: 'البحث في المضغوط',
  zip_look: 'مشاهدة صور المضغوط',
  zip_extract: 'فك المضغوط',
  git_info: 'Git',
  run_command: 'الطرفية',
  generate_image: 'توليد صورة',
  generate_video: 'توليد فيديو',
  read_skill: 'تعليمات إضافة',
  use_skill: 'سكيل',
  find_app_tools: 'البحث في تطبيقاتك',
  use_app_tool: 'تطبيق',
  jisr_ask: 'سؤال حساب في جسر',
  jisr_post: 'الكتابة في محادثات جسر',
  board_list: 'سبورات Obsidian',
  board_read: 'قراءة سبورة Obsidian',
  board_add: 'الكتابة في سبورة Obsidian'
}

/** ‎mcp__claude_ai_Gmail__send_message ← «Gmail · send message» */
export function toolLabel(name: string): string {
  const m = /^mcp__(.+?)__(.+)$/.exec(name)
  if (!m) return name
  if (m[1] === 'jisr') return TITLES[m[2]] ?? m[2].replace(/^gpt_/, '').replace('__', ' · ').replace(/_/g, ' ')
  const server = m[1].replace(/^claude_ai_/, '').replace(/^plugin_[^_]+_/, '')
  return `${server} · ${m[2]}`.replace(/_/g, ' ')
}
