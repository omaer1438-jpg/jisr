import type { DuoKind, Lane, Profile, Settings, TeamMember } from './types'

// فريق الوكلاء: من ١ إلى ٨، كل واحد له دور ومهمة وحساب ونموذج. الحساب الواحد يقدر يلعب أكثر من دور.
// الموقّف يبقى محفوظًا وما يشتغل.

export const LANES: Lane[] = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h']
export const MAX_MEMBERS = 8
/** كم وكيل يشتغل في نفس اللحظة إذا ذاكرة جهازك شبه مليانة. غير كذا كلهم. */
export const AT_ONCE_TIGHT = 3
export const MAX_ROUNDS = 6
export const MAX_ROLE = 40
export const MAX_JOB = 2_000

export const WRITER_JOB = 'اكتب الحل كاملًا، وطبّق ملاحظات المراجع.'
export const REVIEW_JOB = 'راجع شغل الفريق، وأعط ملاحظات محددة. إذا كل شيء تمام اكتب: موافق'

/** أدوار جاهزة تضيفها بضغطة. */
export const ROLES: Pick<TeamMember, 'role' | 'job' | 'reviews'>[] = [
  { role: 'المبرمج', job: 'ابنِ المنطق والبيانات والكود اللي ورا الواجهة.', reviews: false },
  { role: 'المصمم', job: 'صمّم الواجهة في ملف HTML واحد كامل يشتغل، وطبّق الملاحظات.', reviews: false },
  { role: 'الباحث', job: 'افحص المرفقات والمتطلبات، ولخّص للفريق المهم منها والناقص قبل ما يبدؤون.', reviews: false },
  { role: 'الكاتب', job: WRITER_JOB, reviews: false },
  { role: 'المختبِر', job: 'جرّب الشغل على حالات صعبة، واكتب كل مشكلة وخطواتها. إذا ما فيه مشاكل اكتب: موافق', reviews: true },
  { role: 'المراجع', job: REVIEW_JOB, reviews: true }
]

export interface Preset {
  id: string
  label: string
  kind: DuoKind
  members: Omit<TeamMember, 'profileId'>[]
}

export const PRESETS: Preset[] = [
  {
    id: 'review',
    label: 'كاتب ثم مراجع',
    kind: 'sequential',
    members: [
      { role: 'الكاتب', job: WRITER_JOB, reviews: false },
      { role: 'المراجع', job: REVIEW_JOB, reviews: true }
    ]
  },
  {
    id: 'build',
    label: 'مبرمج وواجهة ومراجع',
    kind: 'sequential',
    members: [
      { role: 'المبرمج', job: 'ابنِ المنطق والبيانات والكود اللي ورا الواجهة.', reviews: false },
      { role: 'الواجهة', job: 'ابنِ الواجهة والتصميم فوق شغل المبرمج، وطلّع ملف واحد كامل يشتغل.', reviews: false },
      { role: 'المراجع', job: 'راجع كل شيء: الأخطاء، والتصميم، وهل يطابق الطلب. أعط كل عضو ملاحظاته باسمه. إذا كل شيء تمام اكتب: موافق', reviews: true }
    ]
  },
  {
    id: 'design',
    label: 'مصمم ثم ناقد',
    kind: 'sequential',
    members: [
      { role: 'المصمم', job: 'صمّم المطلوب في ملف HTML واحد كامل، وطبّق ملاحظات الناقد.', reviews: false },
      { role: 'الناقد', job: 'انقد التصميم: الوضوح، والألوان، والخطوط، والمسافات، وهل يناسب الفكرة. ملاحظات محددة. إذا ممتاز اكتب: موافق', reviews: true }
    ]
  },
  {
    id: 'together',
    label: 'كلهم يشتغلون معًا',
    kind: 'parallel',
    members: [
      { role: 'المبرمج', job: 'ابنِ المنطق والبيانات والكود اللي ورا الواجهة.', reviews: false },
      { role: 'الواجهة', job: 'ابنِ الواجهة والتصميم.', reviews: false },
      { role: 'المختبِر', job: 'جهّز الاختبارات والحالات الصعبة، وجرّب الشغل أول بأول، واكتب كل مشكلة وخطواتها. إذا ما فيه مشاكل اكتب: موافق', reviews: true }
    ]
  },
  {
    id: 'side',
    label: 'جنبًا لجنب',
    kind: 'parallel',
    members: [
      { role: 'الأول', job: '', reviews: false },
      { role: 'الثاني', job: '', reviews: false }
    ]
  }
]

/** أول حسابين، من مزوّدين مختلفين إن أمكن. حساب واحد بس: يلعب الدورين. */
export function pickPair(profiles: Pick<Profile, 'id' | 'provider'>[]): [string, string] | null {
  const a = profiles[0]
  if (!a) return null
  const b = profiles.find((p) => p.provider !== a.provider) ?? profiles[1] ?? a
  return [a.id, b.id]
}

export function fromPreset(preset: Preset, profiles: Pick<Profile, 'id' | 'provider'>[], current: TeamMember[] = []): TeamMember[] {
  const pair = pickPair(profiles)
  if (!pair) return []
  return preset.members.map((m, i) => ({
    ...m,
    // يبقى الحساب والنموذج اللي اخترتهم لنفس المكان. الجديد: المنفذون يتناوبون، والمراجع من الحساب الثاني.
    ...(current[i] && profiles.some((p) => p.id === current[i].profileId)
      ? { profileId: current[i].profileId, ...(current[i].model ? { model: current[i].model } : {}), ...(current[i].effort ? { effort: current[i].effort } : {}) }
      : { profileId: m.reviews ? pair[1] : pair[i % 2] })
  }))
}

/** الفريق كما هو محفوظ، أو كاتب ومراجع من إعدادات الوكيلين القديمة. */
export function teamOf(s: Pick<Settings, 'team' | 'duoA' | 'duoB' | 'duoKind'>, profiles: Pick<Profile, 'id' | 'provider'>[]): TeamMember[] {
  const have = new Set(profiles.map((p) => p.id))
  const saved = without(s.team ?? [], (m) => !have.has(m.profileId))
  if (saved.length >= 1) return saved
  const pair = s.duoA && s.duoB && have.has(s.duoA) && have.has(s.duoB) ? ([s.duoA, s.duoB] as const) : pickPair(profiles)
  if (!pair) return []
  const preset = PRESETS.find((p) => p.id === (s.duoKind === 'parallel' ? 'side' : 'review'))!
  return preset.members.map((m, i) => ({ ...m, profileId: pair[i] }))
}

/** يتأكد من بيانات الفريق القادم من الواجهة. يرجّع رسالة الخطأ أو null. */
export function teamProblem(members: unknown): string | null {
  if (!Array.isArray(members) || members.length < 1) return 'خل في الفريق وكيلًا واحدًا على الأقل.'
  if (members.length > MAX_MEMBERS) return 'الفريق حده ٨ وكلاء.'
  for (const m of members as Record<string, unknown>[]) {
    if (!m || typeof m !== 'object' || typeof m['profileId'] !== 'string' || typeof m['role'] !== 'string' || typeof m['job'] !== 'string' || typeof m['reviews'] !== 'boolean')
      return 'بيانات الفريق ناقصة.'
    if (m['role'].length > MAX_ROLE) return 'اسم الدور طويل.'
    if (m['job'].length > MAX_JOB) return 'وصف المهمة طويل.'
    if ((m['model'] !== undefined && (typeof m['model'] !== 'string' || m['model'].length > 200)) || (m['effort'] !== undefined && (typeof m['effort'] !== 'string' || m['effort'].length > 40))) return 'بيانات الفريق ناقصة.'
    if (m['off'] !== undefined && typeof m['off'] !== 'boolean') return 'بيانات الفريق ناقصة.'
    if (m['hears'] !== undefined && (!Array.isArray(m['hears']) || m['hears'].some((x) => !Number.isInteger(x) || x < 0 || x >= members.length))) return 'بيانات الفريق ناقصة.'
  }
  return null
}

/** اللي يشتغلون فعلًا: بدون الموقّفين، وكل واحد يبقى يستلم من نفس الناس. */
export function activeTeam(members: TeamMember[]): TeamMember[] {
  return without(members, (m) => !!m.off)
}

/** بدون اللي ينطبق عليهم الشرط. الباقين يستلمون من نفس الناس، ورقم ما له صاحب ينشال. */
export function without(members: TeamMember[], gone: (m: TeamMember) => boolean): TeamMember[] {
  let list = members.map((m) => (m.hears ? { ...m, hears: m.hears.filter((x) => x < members.length) } : m))
  for (let i = members.length - 1; i >= 0; i--) if (gone(members[i])) list = withoutMember(list, i)
  return list
}

/** وش يمنع البدء، أو null. */
export function startProblem(members: TeamMember[], kind: DuoKind = 'sequential'): string | null {
  const on = activeTeam(members)
  if (on.length === 0) return 'كل الوكلاء موقّفين. شغّل واحدًا على الأقل.'
  // معًا: كل واحد يبدأ مهمته من أول لحظة، حتى المراجع. بالترتيب: المراجع ينتظر شغل أحد.
  if (kind === 'sequential' && on.every((m) => m.reviews)) return 'لازم وكيل واحد على الأقل يشتغل، مو كلهم مراجعين.'
  return null
}

export const clean = (m: TeamMember, i: number): TeamMember => ({
  profileId: m.profileId,
  role: m.role.replace(/\s+/g, ' ').trim() || `الوكيل ${i + 1}`,
  job: m.job.trim(),
  reviews: m.reviews,
  ...(m.model ? { model: m.model } : {}),
  ...(m.effort ? { effort: m.effort } : {}),
  ...(m.off ? { off: true } : {}),
  ...(m.hears ? { hears: [...new Set(m.hears)].filter((x) => x !== i).sort() } : {})
})

/** هل العضو i يستلم من العضو j؟ */
export const hears = (members: Pick<TeamMember, 'hears'>[], i: number, j: number, talk: 'all' | 'custom' = 'all'): boolean =>
  i !== j && (talk === 'all' || !members[i].hears || members[i].hears!.includes(j))

/** شيل عضو، والباقين يبقون يستلمون من نفس الناس. */
export function withoutMember(members: TeamMember[], gone: number): TeamMember[] {
  return members
    .filter((_, i) => i !== gone)
    .map((m) => (m.hears ? { ...m, hears: m.hears.filter((x) => x !== gone).map((x) => (x > gone ? x - 1 : x)) } : m))
}

/** كم طلب بالأكثر. معًا: كلهم كل جولة. بالترتيب: كل جولة للمنفذين، والمراجعون بعد كل جولة إلا الأخيرة (ومرة على الأقل). */
export function requestsFor(members: Pick<TeamMember, 'reviews'>[], rounds: number, kind: DuoKind = 'sequential'): number {
  const workers = members.filter((m) => !m.reviews).length
  const reviewers = members.length - workers
  if (reviewers === 0) return workers
  if (kind === 'parallel') return rounds * members.length
  return rounds * workers + Math.max(1, rounds - 1) * reviewers
}
