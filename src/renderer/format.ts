import type { Message, PlanLimit, Profile, Provider } from '../shared/types'

const arabicDigits = new Intl.NumberFormat('ar-u-nu-arab', { useGrouping: false })
const arabicGrouped = new Intl.NumberFormat('ar-u-nu-arab')
const compact = new Intl.NumberFormat('ar-u-nu-arab', { notation: 'compact', maximumFractionDigits: 1 })

/** رقم بالأرقام العربية: 42 ← ٤٢ */
export const num = (n: number): string => arabicDigits.format(n)

/** رقم بفواصل الآلاف: 12500 ← ١٢٬٥٠٠ */
export const grouped = (n: number): string => arabicGrouped.format(n)

/** نسبة مئوية: 42 ← ٤٢٪ */
export const pct = (n: number): string => `${num(Math.round(n))}٪`

/** عدد رموز مختصر: 12500 ← ١٢٫٥ ألف */
export const tokens = (n: number): string => compact.format(n)

export const providerName: Record<Provider, string> = {
  anthropic: 'Claude',
  openai: 'ChatGPT',
  google: 'Gemini',
  meta: 'Muse'
}

export const providerColor: Record<Provider, string> = {
  anthropic: 'var(--claude)',
  openai: 'var(--chatgpt)',
  google: 'var(--gemini)',
  meta: 'var(--muse)'
}

/** «Claude · العمل» */
export const profileLabel = (p: Profile): string => `${providerName[p.provider]} · ${p.name}`

/** اسم كاتب الرد: الحساب إن وُجد، وإلا المزوّد (للمستورد أو لحساب محذوف). */
export function authorLabel(m: Message, profiles: Profile[]): string {
  const p = m.profileId ? profiles.find((x) => x.id === m.profileId) : undefined
  if (p) return profileLabel(p)
  const name = m.provider ? providerName[m.provider] : 'مساعد'
  if (m.source === 'import' || (m.source === 'merge' && !m.profileId)) return `${name} · مستورد`
  return name
}

export const authorColor = (m: Message): string => (m.provider ? providerColor[m.provider] : 'var(--text-muted)')

/** نسبة حد الاشتراك الآن: النافذة التي تجدد وقتها تبدأ من صفر. */
export const limitPct = (l: PlanLimit | null | undefined): number =>
  !l || (l.resetsAt !== null && l.resetsAt <= Date.now()) ? 0 : l.percent

const clock = new Intl.DateTimeFormat('ar-u-nu-arab', { hour: 'numeric', minute: '2-digit' })
const weekday = new Intl.DateTimeFormat('ar-u-nu-arab', { weekday: 'long', hour: 'numeric', minute: '2-digit' })

/** «يتجدد ٣:٤٠ م» أو «يتجدد الأحد ٩:٠٠ ص». */
export function resetText(l: PlanLimit | null): string {
  if (!l?.resetsAt || l.resetsAt <= Date.now()) return ''
  const at = new Date(l.resetsAt)
  const today = at.toDateString() === new Date().toDateString()
  return `يتجدد ${(today ? clock : weekday).format(at)}`
}

const PLAN_NAMES: Record<string, string> = { prolite: 'Pro Lite', promax: 'Pro Max' }
/** pro ← Pro */
export const planName = (plan: string): string => PLAN_NAMES[plan] ?? (plan.charAt(0).toUpperCase() + plan.slice(1)).replace(/_/g, ' ')

/** اسم نافذة الاستخدام حسب طولها: «٥ ساعات» أو «الأسبوع» أو «الشهر». */
export function windowName(l: PlanLimit | null | undefined, usual: string): string {
  const m = l?.minutes
  if (!m) return usual
  if (m < 24 * 60) {
    const h = Math.max(1, Math.round(m / 60))
    return h === 1 ? 'ساعة' : h === 2 ? 'ساعتين' : `${num(h)} ${h <= 10 ? 'ساعات' : 'ساعة'}`
  }
  const d = Math.round(m / (24 * 60))
  return d === 1 ? 'اليوم' : d === 7 ? 'الأسبوع' : d >= 28 && d <= 31 ? 'الشهر' : `${num(d)} ${d <= 10 ? 'أيام' : 'يومًا'}`
}

/** تطبيق ChatGPT الرسمي يعرض الباقي من الحد، وتطبيق Claude يعرض المستخدم. جسر يعرض مثلهما، بالكلمة. */
export const limitWord = (p: Profile): string => (p.provider === 'openai' ? 'باقي' : 'مستخدم')

/** نسبة الحد كما يعرضها التطبيق الرسمي لهذا الحساب. */
export const shownPct = (p: Profile, l: PlanLimit | null | undefined): number =>
  !l ? 0 : p.provider === 'openai' ? 100 - limitPct(l) : limitPct(l)

/** متى انقرأت النسبة: «٥:٤٦ ص». */
export const readAt = (at: number): string => (new Date(at).toDateString() === new Date().toDateString() ? clock : weekday).format(at)

const EFFORTS: Record<string, string> = {
  none: 'بدون تفكير',
  minimal: 'أقل شيء',
  low: 'خفيف',
  medium: 'متوسط',
  high: 'عالي',
  xhigh: 'أعلى',
  max: 'أقصى',
  ultra: 'فائق',
  persistent: 'مستمر'
}
/** high ← عالي. ومستوى جديد ما نعرفه يطلع باسمه. */
export const effortName = (level: string): string => EFFORTS[level] ?? level

/** الحلقتان: الداخلية اليوم (أو نافذة ٥ ساعات للاشتراك)، والخارجية الأسبوع. صفر إذا بلا سقف. */
export function usagePct(p: Profile): { day: number; week: number } {
  if (p.kind === 'plan') return { day: shownPct(p, p.usage?.session), week: shownPct(p, p.usage?.week) }
  const ratio = (used: number, cap: number | null) => (cap ? Math.min(100, (used / cap) * 100) : 0)
  return { day: ratio(p.used.day, p.budgetDay), week: ratio(p.used.week, p.budgetWeek) }
}

export function usageText(p: Profile): string {
  const u = usagePct(p)
  if (p.kind === 'plan' && !p.hasKey) return 'يحتاج تسجيل دخول'
  // برنامج Gemini وبرنامج Muse ما يعطون نسبة: نعرض الرموز اللي عدّها جسر.
  if (p.kind === 'plan' && (p.provider === 'anthropic' || p.provider === 'openai')) {
    if (!p.usage) return 'اشتراك'
    const { session, week } = p.usage
    // ChatGPT قد يعطي نافذة واحدة فقط، فنعرض الموجود.
    if (p.provider === 'openai') {
      const parts = [session && `${windowName(session, '٥ ساعات')} ${pct(u.day)}`, week && `${windowName(week, 'الأسبوع')} ${pct(u.week)}`]
      const text = parts.filter(Boolean).join(' · ')
      return text ? `باقي: ${text}` : 'اشتراك'
    }
    return `مستخدم: ٥ ساعات ${pct(u.day)} · الأسبوع ${pct(u.week)}`
  }
  const day = p.budgetDay ? pct(u.day) : `${tokens(p.used.day)} رمز`
  const week = p.budgetWeek ? pct(u.week) : `${tokens(p.used.week)} رمز`
  return `اليوم ${day} · الأسبوع ${week}`
}
