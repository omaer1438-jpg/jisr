// أنواع مشتركة بين العملية الرئيسية والواجهة. لا شيء هنا يحمل مفتاح API.

import type { Language } from './translate'
import type { VoiceReply, VoiceRequest } from './voice'

export type Provider = 'anthropic' | 'openai' | 'google' | 'meta'
export type Mode = 'chat' | 'duo'
/** وكيلان: جنبًا لجنب، أو كاتب ثم مراجع. */
export type DuoKind = 'parallel' | 'sequential'
/** عمود كل عضو في الفريق. */
export type Lane = 'a' | 'b' | 'c' | 'd' | 'e' | 'f' | 'g' | 'h'

export interface TeamMember {
  profileId: string
  /** اسم الدور: الكاتب، المبرمج، المراجع… */
  role: string
  /** وش يسوي بالضبط، بكلامك. */
  job: string
  /** يراجع شغل الباقين بعد كل جولة. */
  reviews: boolean
  /** مين يستلم منهم (أرقام أماكنهم في الفريق). فاضي أو بدونه: من الكل. */
  hears?: number[]
  /** نموذج هذا الوكيل. بدونه: نموذج حسابه. */
  model?: string
  /** جهد هذا الوكيل. بدونه: جهد حسابه. */
  effort?: string
  /** موقّف: يبقى في القائمة وما يشتغل. */
  off?: boolean
}

/** الكل يكلم الكل، أو أنت تحدد مين يستلم من مين. */
export type TeamTalk = 'all' | 'custom'

export interface ModelInfo {
  id: string
  label: string
  maxOutput: number | null
  maxInput: number | null
  /** مستويات الجهد (effort) التي يقبلها. فارغة: ما يدعمها. غير موجودة: ما سألنا المزوّد بعد. */
  efforts?: string[]
  /** المستوى التلقائي إذا قاله المزوّد. */
  defaultEffort?: string | null
  /** إصدار أقدم: يطلع تحت الحالية. */
  older?: boolean
  /** إصدار كتبته أنت. */
  custom?: boolean
  /** تنبيه من المزوّد، مثل: يحتاج رصيد استخدام. */
  note?: string
}

/** ملف مضغوط انحفظ: وش داخله، وهل هو تصدير محادثات. */
export interface ArchiveInfo {
  file: string
  name: string
  content: string
  files: number
  from: 'claude' | 'chatgpt' | 'claude-code' | null
  /** كم محادثة، إذا هي من Claude Code. */
  chats?: number
}

/** حد من حدود الاشتراك: كم استُهلك منه، ومتى يتجدد. */
export interface PlanLimit {
  percent: number
  resetsAt: number | null
  /** طول النافذة بالدقائق إذا قالها المزوّد (ChatGPT). بدونه: ٥ ساعات، والأسبوع. */
  minutes?: number | null
}

/** استخدام الاشتراك كما يقوله المزوّد: النافذة القصيرة (٥ ساعات)، والأسبوع. */
export interface PlanUsage {
  session: PlanLimit | null
  week: PlanLimit | null
  at: number
}

export interface PlanReady {
  /** البرنامج الرسمي على الجهاز. بدونه: install يثبّته أول. */
  program: boolean
  /** فيه دخول محفوظ من VS Code وما انربط هنا. */
  own: boolean
}

export interface Profile {
  id: string
  name: string
  provider: Provider
  /** api: بمفتاح. plan: بتسجيل الدخول عبر البرنامج الرسمي: Claude Code، أو Codex، أو Antigravity لـ Gemini، أو Muse Code. */
  kind: 'api' | 'plan'
  /** لحساب الاشتراك: الإيميل، ونوع الاشتراك، والاستخدام. */
  email: string | null
  plan: string | null
  usage: PlanUsage | null
  /** يستخدم الإضافات والموصلات والبحث في الويب (اشتراكات Claude). */
  tools: boolean
  /** مربوط بدخولك الموجود في VS Code، مو بدخول ثاني. */
  own: boolean
  model: string
  /** مستوى الجهد الذي اخترته. فارغ: تلقائي. */
  effort: string | null
  models: ModelInfo[]
  hotkey: number | null
  /** سقف الرموز اليومي والأسبوعي (فارغ = بلا سقف). */
  budgetDay: number | null
  budgetWeek: number | null
  /** الرموز المستهلكة: اليوم، وآخر ٧ أيام. */
  used: { day: number; week: number }
  /** المفتاح محفوظ، أو تسجيل دخول الاشتراك شغال. */
  hasKey: boolean
}

export interface Group {
  id: string
  name: string
  prompt: string
  count: number
  /** مجلد مشروع الكود لمجموعات Claude Code. */
  folder: string | null
}

/** معرّف «الأخيرة»: المحادثات اللي ما انحطت في مجموعة. */
export const INBOX = 'inbox'

/** من كتب في المحادثة: الحساب، أو المزوّد للرسائل المستوردة. */
export interface Author {
  key: string
  provider: Provider
}

export interface ThreadSummary {
  id: string
  groupId: string
  title: string
  origin: string | null
  updatedAt: number
  authors: Author[]
  pinned: boolean
}

export type Role = 'user' | 'assistant' | 'note'
export type MessageStatus = 'done' | 'streaming' | 'stopped' | 'error' | 'waiting'
export type Source = 'live' | 'import' | 'relay' | 'merge'

export interface Message {
  id: string
  threadId: string
  seq: number
  role: Role
  /** للرد: الحساب الذي كتبه. لرسالتك: الحساب الذي وجّهتها له. */
  profileId: string | null
  provider: Provider | null
  model: string | null
  content: string
  source: Source
  status: MessageStatus
  error: string | null
  auto: boolean
  /** إذا أكمل هذا الرد مكان حساب توقف. */
  handoffFrom: string | null
  runId: string | null
  round: number | null
  lane: Lane | null
  createdAt: number
}

export type RunStatus = 'running' | 'done' | 'stopped'

export interface Run {
  id: string
  threadId: string
  kind: DuoKind
  a: string
  b: string
  maxRounds: number
  /** أعضاء الفريق بالترتيب، وعمود كل واحد حسب مكانه. */
  members: TeamMember[]
  status: RunStatus
  createdAt: number
}

/** أرسلتها والحساب يشتغل. */
export interface WaitingMessage {
  id: string
  content: string
  /** توصله وسط شغله. غير كذا تنرسل أول ما يخلص. */
  live: boolean
  team: boolean
}

export interface ThreadDetail {
  thread: ThreadSummary
  messages: Message[]
  runs: Run[]
  busy: boolean
  work: ThreadWork
  waiting: WaitingMessage[]
}

export interface Settings {
  autoFallback: boolean
  resumeWhenBack: boolean
  budgetStops: boolean
  autoImport: boolean
  activeProfileId: string | null
  duoKind: DuoKind
  duoA: string | null
  duoB: string | null
  duoRounds: number
  /** فريق الوكلاء. فاضي: كاتب ومراجع من duoA و duoB. */
  team: TeamMember[]
  teamTalk: TeamTalk
  globalPrompt: string
}

export type ThenAction = 'wait' | 'stop'

export interface Route {
  from: string
  to: string | null
  then: ThenAction
}

export interface Command {
  name: string
  content: string
}

export type Schedule = { type: 'daily'; time: string } | { type: 'weekly'; day: number; time: string }
export type JobStatus = 'active' | 'waiting' | 'paused'

export interface Job {
  id: string
  kind: 'schedule' | 'resume'
  name: string
  groupId: string | null
  threadId: string | null
  profileId: string | null
  schedule: Schedule | null
  prompt: string
  status: JobStatus
  nextRun: number | null
  lastError: string | null
}

export interface ImportResult {
  file: string
  /** مشاريع claude.ai التي جت معها. */
  projects?: number
  kind: 'claude' | 'chatgpt'
  added: number
  updated: number
  messages: number
}

export interface SearchHit {
  threadId: string
  groupId: string
  title: string
  snippet: string
}

export interface Bootstrap {
  profiles: Profile[]
  groups: Group[]
  settings: Settings
  routes: Route[]
  commands: Command[]
  jobs: Job[]
  hosts: string[]
  downloads: string
  pluginsDir: string
  extras: Extras
}

/** أداة تنتظر موافقتك. */
export interface Approval {
  id: string
  threadId: string
  profileId: string
  tool: string
  /** ما سيُرسل للأداة، نصًا مرتبًا. */
  input: string
  /** تُسأل كل مرة: ما فيها «اسمح دائمًا». */
  once?: boolean
  /** أمر في مجلد الشغل: تقدر تسمح بكل الأوامر هنا. */
  canFull?: boolean
}
/** full: كل الأوامر في مجلد شغل هذه المحادثة، من الآن. */
export type ApprovalAnswer = 'once' | 'always' | 'full' | 'deny'

/** ask: يسأل قبل كل شيء. edits: الملفات بدون سؤال. full: والأوامر بعد، إلا الخطرة. */
export type WorkLevel = 'ask' | 'edits' | 'full'

/** مجلد الشغل حق المحادثة، ومن يكمل إذا خلص الحد. */
/** ملف في مجلد المشروع. ready: برنامج أو مستند جاهز، مو كود. */
export interface OutputFile {
  name: string
  size: number
  ready: boolean
}

/** اللي نزل. missed: ملفات كانت مقفولة أو اختفت، فما دخلت. */
export interface SavedOutput {
  name: string
  missed: string[]
}

export interface ThreadWork {
  folder: string | null
  /** المجلد موجود على القرص. */
  ready: boolean
  level: WorkLevel
  off: boolean
  next: string | null
  /** المجلد اللي اخترته انحذف أو انتقل. */
  lost: boolean
  /** ما لها مجلد خاص: تشتغل في المجلدات المسموحة من الإعدادات، وتسألك قبل كل تغيير. */
  shared: boolean
}

export type FeatureKey = 'files' | 'terminal' | 'images' | 'video' | 'preview' | 'bridge' | 'obsidian'

/** إضافة من مجلدك. changed: تغيّر أمرها بعد ما شغّلتها، فتوقفت. */
export interface OwnPlugin {
  id: string
  command: string
  on: boolean
  changed: boolean
  tools: number | null
}

/** إضافات جسر لكل الحسابات. */
export interface Extras {
  on: Record<FeatureKey, boolean>
  folders: string[]
  /** الحساب اللي تنرسم الصور بمفتاحه. */
  imageAccount: string | null
  videoKey: boolean
  /** linked: Claude Code عندك مربوط بالرمز الحالي. old: مربوط برمز قديم. */
  bridge: { port: number; error: string | null; linked: 'linked' | 'old' | 'none' }
  plugins: OwnPlugin[]
  broken: string[]
  /** اللي جبته من Claude، وتستخدمه كل حساباتك. */
  packs: Pack[]
  /** فيه مجلد Claude على هذا الجهاز. */
  claudeHere: boolean
  /** مخزن Obsidian المفتوح، لسبوراته. */
  vault: string | null
}

/** شيء من Claude: إضافة كاملة، أو سكيل، أو أمر، أو وكيل، أو ملاحظات مشروع. */
export interface Pack {
  id: string
  name: string
  kind: 'plugin' | 'skill' | 'command' | 'agent' | 'notes'
  /** أسماؤها كما تكتبها بعد «/». */
  skills: string[]
  on: boolean
}

/** وش لقى جسر في ملف أو مجلد Claude، قبل ما يضيف شيئًا. */
export interface ClaudeFound {
  from: string
  plugins: string[]
  /** سكيلز وأوامر ووكلاء. */
  skills: string[]
  servers: string[]
  chats: number
  memories: number
  instructions: boolean
  /** تصدير رسمي من claude.ai: محادثات ومشاريع. */
  export: boolean
  /** ما ينتسخ، وليش. */
  left: string[]
}
export type ClaudePart = 'skills' | 'servers' | 'chats' | 'memories' | 'instructions'

export interface PlanTools {
  plugins: { id: string; name: string; enabled: boolean }[]
  /** id و enabled: تطبيقات ChatGPT، وكل واحد يتوقف لحاله. */
  servers: { name: string; status: string; id?: string; enabled?: boolean }[]
}

export interface StorePlugin {
  id: string
  name: string
  description: string
  installs: number
}

/** نموذج الكلام إلى نص: جاهز؟ أو كم نزل منه (بالبايت). */
export interface VoiceStatus {
  ready: boolean
  total: number
  received: number | null
  /** المحرك السريع موجود؟ */
  fast: boolean
}

export type JisrEvent =
  | { type: 'voice'; status: VoiceStatus }
  | { type: 'voiceReply'; reply: VoiceReply }
  | { type: 'approvals'; list: Approval[] }
  | { type: 'extras'; extras: Extras }
  | { type: 'message'; message: Message }
  | { type: 'delta'; id: string; threadId: string; text: string }
  /** قبل ما يبدأ الرد: «يجهّز Muse…». فاضي: خلص. */
  | { type: 'status'; id: string; text: string }
  | { type: 'busy'; threadId: string; busy: boolean }
  | { type: 'waiting'; threadId: string; list: WaitingMessage[] }
  | { type: 'run'; run: Run }
  | { type: 'threads' }
  | { type: 'thread'; threadId: string }
  /** مجلد شغل المحادثة أو صلاحيتها تغيّرت. */
  | { type: 'work'; threadId: string; work: ThreadWork }
  /** عدّلت رسالة: هي وكل اللي بعدها انحذف. */
  | { type: 'cut'; threadId: string; seq: number }
  | { type: 'profiles' }
  | { type: 'jobs' }
  /** code: رمز لازم يطابق اللي في صفحة الدخول. progress: يجهّز البرنامج الرسمي. */
  | { type: 'planLogin'; url?: string; hint?: string; code?: string; progress?: string }
  | { type: 'toast'; text: string; tone: 'info' | 'error' }

export interface AddProfileInput {
  provider: Provider
  name: string
  apiKey: string
}

export interface ProfilePatch {
  tools?: boolean
  name?: string
  model?: string
  effort?: string | null
  budgetDay?: number | null
  budgetWeek?: number | null
}

export interface NewJobInput {
  name: string
  groupId: string
  profileId: string
  prompt: string
  schedule: Schedule
}

export interface DuoStartInput {
  threadId: string
  text: string
  before?: string
  kind: DuoKind
  members: TeamMember[]
  talk?: TeamTalk
  rounds: number
}

/** كل ما تكشفه preload للواجهة تحت window.jisr. */
export interface JisrApi {
  language: Language
  /** يحفظ اللغة ويعيد تشغيل جسر. */
  setLanguage(to: Language): Promise<void>
  platform: string
  bootstrap(): Promise<Bootstrap>
  profiles: {
    list(): Promise<Profile[]>
    add(input: AddProfileInput): Promise<Profile>
    update(id: string, patch: ProfilePatch): Promise<Profile>
    remove(id: string): Promise<void>
    refreshModels(id: string): Promise<Profile>
    /** إصدار بالرقم، مثل «opus 5.5» أو معرّفه الكامل. يرجع معرّفه. */
    addModel(id: string, version: string): Promise<string>
    removeModel(id: string, model: string): Promise<void>
  }
  plans: {
    /** يفتح صفحة الدخول الرسمية في المتصفح، ويرجع بعد ما تنتهي. id: دخول حساب موجود من جديد. own: يستخدم دخولك في VS Code بدون صفحة. */
    signIn(input: { provider?: Provider; name?: string; id?: string; install?: boolean; own?: boolean }): Promise<Profile>
    ready(provider: Provider): Promise<PlanReady>
    submitCode(code: string): Promise<void>
    cancel(): Promise<void>
    refreshUsage(id: string): Promise<void>
  }
  plugins: {
    list(profileId: string): Promise<PlanTools>
    search(profileId: string, query: string): Promise<StorePlugin[]>
    install(profileId: string, plugin: string): Promise<void>
    set(profileId: string, plugin: string, action: 'enable' | 'disable' | 'uninstall'): Promise<void>
    connect(profileId: string, server: string): Promise<void>
  }
  voice: {
    status(): Promise<VoiceStatus>
    /** يرجع بعد ما يكتمل التنزيل. التقدم يصل في حدث voice. */
    download(): Promise<void>
    cancel(): Promise<void>
    /** رسالة للمحرك السريع. الرد يصل في حدث voiceReply. */
    say(m: VoiceRequest): Promise<void>
    /** يقفل المحرك السريع ويفضي ذاكرته. */
    rest(): Promise<void>
  }
  extras: {
    get(): Promise<Extras>
    set(key: FeatureKey, on: boolean): Promise<Extras>
    /** يفتح نافذة اختيار مجلد. */
    addFolder(): Promise<Extras>
    removeFolder(path: string): Promise<Extras>
    /** فاضي: يحذف المفتاح. */
    setVideoKey(key: string): Promise<Extras>
    setPlugin(id: string, on: boolean): Promise<Extras>
    openPluginsFolder(): Promise<void>
    /** يقرأ ملف أو مجلد Claude ويقول وش فيه. null: ألغيت الاختيار. */
    claudeScan(from: 'here' | 'file' | 'folder'): Promise<ClaudeFound | null>
    /** يضيف اللي اخترته من آخر قراءة، ويرجع وش صار سطرًا سطرًا. */
    claudeAdd(parts: ClaudePart[]): Promise<{ lines: string[]; extras: Extras }>
    claudeCancel(): Promise<void>
    setPack(id: string, on: boolean): Promise<Extras>
    removePack(id: string): Promise<Extras>
    /** ينسخ أمر الربط من العملية الرئيسية: الرمز ما يمر على الواجهة. */
    copyBridge(): Promise<Extras>
    linkBridge(): Promise<Extras>
    renewBridge(): Promise<void>
  }
  media: {
    save(name: string): Promise<boolean>
    /** يحفظ صورة أرفقتها، ويرجع اسم ملفها. */
    keep(bytes: Uint8Array): Promise<string>
    /** يحذف صورة شلتها قبل الإرسال. */
    discard(name: string): Promise<void>
  }
  preview: {
    open(code: string): Promise<string>
    save(code: string, type: 'html' | 'svg'): Promise<boolean>
  }
  approvals: {
    list(): Promise<Approval[]>
    answer(id: string, answer: ApprovalAnswer): Promise<void>
  }
  groups: {
    list(): Promise<Group[]>
    create(name: string): Promise<Group>
    rename(id: string, name: string): Promise<void>
    remove(id: string): Promise<void>
    setPrompt(id: string, prompt: string): Promise<void>
    /** عدد محادثات «الأخيرة». */
    inbox(): Promise<number>
    /** يسمح لكل الحسابات تقرأ مجلد مشروع المجموعة. */
    allowFolder(id: string): Promise<void>
  }
  work: {
    /** مجلد جديد باسمه، أو بدون اسم: تختار مجلدًا موجودًا. null: ألغيت الاختيار. */
    folder(threadId: string, name?: string): Promise<ThreadWork | null>
    /** usual: ولكل محادثة جديدة بعد الآن. */
    level(threadId: string, level: WorkLevel, usual?: boolean): Promise<ThreadWork>
    /** صلاحية المحادثات الجديدة. */
    usual(): Promise<WorkLevel>
    off(threadId: string, off: boolean): Promise<ThreadWork>
    /** ملفات المشروع: الجاهز أول ثم الأحدث. */
    files(threadId: string): Promise<{ files: OutputFile[]; total: number }>
    /** ينسخ ملفًا للتنزيلات، أو المشروع كامل ZIP إذا بدون اسم. يرجع اسمه هناك. */
    save(threadId: string, name?: string): Promise<SavedOutput>
    next(threadId: string, profileId: string | null): Promise<ThreadWork>
    open(threadId: string): Promise<void>
  }
  threads: {
    list(groupId: string, offset: number, limit: number): Promise<ThreadSummary[]>
    get(id: string): Promise<ThreadDetail>
    create(groupId: string): Promise<ThreadSummary>
    rename(id: string, title: string): Promise<void>
    remove(id: string): Promise<void>
    merge(ids: string[]): Promise<ThreadSummary>
    search(query: string): Promise<SearchHit[]>
    /** المحادثة كنص، لإرفاقها في غيرها. */
    transcript(id: string): Promise<{ name: string; content: string }>
    pinned(): Promise<ThreadSummary[]>
    pin(id: string, on: boolean): Promise<void>
    move(id: string, groupId: string): Promise<void>
  }
  chat: {
    /** before: المرفقات والجزء المؤشّر عليه، تنحط فوق كلامك. */
    send(input: { threadId: string; text: string; before?: string; profileId: string }): Promise<void>
    /** replace: ردّ مكتمل يتبدّل برد جديد. القديم ما ينحذف إلا بعد ما ينجح الجديد. */
    retry(input: { threadId: string; profileId: string; replace?: string }): Promise<void>
    /** يعدّل رسالتك ويرسلها من جديد. كل اللي بعدها ينحذف. */
    edit(input: { id: string; text: string; before: string; profileId: string }): Promise<void>
    stop(threadId: string): Promise<void>
    /** تشيل رسالة تنتظر، ويرجع لك كلامها ومرفقاتها. null: وصلت خلاص. */
    unsend(threadId: string, id: string): Promise<{ text: string; before: string } | null>
    /** يرسل اللي ينتظر الآن (بعد ما وقف الحساب، أو بعد ما فتحت جسر من جديد). */
    sendWaiting(threadId: string): Promise<void>
  }
  duo: {
    start(input: DuoStartInput): Promise<void>
    stop(threadId: string): Promise<void>
    estimate(input: { threadId: string; text: string; members: TeamMember[]; rounds: number; kind?: DuoKind }): Promise<{ requests: number; tokens: number }>
  }
  settings: {
    set(patch: Partial<Settings>): Promise<Settings>
  }
  routes: {
    set(route: Route): Promise<Route[]>
  }
  commands: {
    set(command: Command): Promise<Command[]>
    remove(name: string): Promise<Command[]>
  }
  jobs: {
    list(): Promise<Job[]>
    create(input: NewJobInput): Promise<Job[]>
    setStatus(id: string, status: 'active' | 'paused'): Promise<Job[]>
    remove(id: string): Promise<Job[]>
  }
  imports: {
    pickFile(): Promise<ImportResult[] | null>
    scanDownloads(): Promise<ImportResult[]>
  }
  files: {
    /** النص داخل ملف Word أو Excel أو PowerPoint. */
    office(bytes: Uint8Array): Promise<string>
    /** يحفظ ملفًا مضغوطًا أفلتّه ويقول وش داخله. */
    zip(file: File): Promise<ArchiveInfo>
    /** ملف مضغوط محفوظ طلع تصدير محادثات: يستورده ويحذف النسخة. */
    importZip(file: string): Promise<void>
  }
  /** رقم نسخة جسر. */
  version(): Promise<string>
  openExternal(url: string): Promise<void>
  onEvent(listener: (event: JisrEvent) => void): () => void
}
