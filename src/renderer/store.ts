import { create } from 'zustand'
import type {
  Extras,
  Approval,
  Command,
  Group,
  Job,
  JisrEvent,
  Message,
  Mode,
  Profile,
  Route,
  Run,
  Settings,
  ThreadDetail,
  ThreadSummary,
  WaitingMessage
} from '../shared/types'
import { attachmentText, splitAttachments, splitPicked, type Attachment } from '../shared/attachments'

export { ownWords, splitPicked } from '../shared/attachments'
import { startProblem, teamOf } from '../shared/team'
import { INBOX } from '../shared/types'

export type { Profile, Group, Message, Mode, Run, ThreadSummary } from '../shared/types'

export const api = window.jisr

export type View = 'main' | 'settings'
export type SettingsTab = 'accounts' | 'prompts' | 'schedule' | 'plugins' | 'language' | 'update'

export type Dialog =
  | null
  | { type: 'search'; attach?: boolean }
  | { type: 'merge' }
  | { type: 'account' }
  | { type: 'job' }
  | { type: 'work' }
  | { type: 'files' }
  | { type: 'text'; title: string; label: string; value: string; confirmLabel: string; multiline?: boolean; max: number; hint?: string; action: (value: string) => Promise<void> }
  | { type: 'confirm'; title: string; body: string; confirmLabel: string; danger?: boolean; action: () => Promise<void>; alt?: { label: string; action: () => Promise<void> }; onCancel?: () => void }

export interface Toast {
  id: number
  text: string
  tone: 'info' | 'error'
}

export const NEW_TITLE = 'محادثة جديدة'
const PAGE = 50
const UI_KEY = 'jisr.ui'

interface UiState {
  expanded: Record<string, boolean>
  activeThreadId: string | null
  mode: Mode
  /** لوحة الوكلاء على اليسار. */
  agentsOpen: boolean
}

function loadUi(): Partial<UiState> {
  try {
    return JSON.parse(localStorage.getItem(UI_KEY) ?? '{}') as Partial<UiState>
  } catch {
    return {}
  }
}

/** التصميم المفتوح في الشاشة الجانبية. at = رقم النسخة، null = آخر نسخة دائمًا. */
export interface Canvas {
  threadId: string
  key: string
  at: number | null
  /** النسخة اللي فتحتها: إذا تغيّر اسم التصميم وهو ينكتب، نلحقها. */
  ref?: string
}

/** جزء من التصميم أشّرت عليه، ينرسل مع رسالتك الجاية. */
export interface Picked {
  threadId: string
  title: string
  version: number
  selector: string
  tag: string
  text: string
  html: string
}

/** يكتب وصف الجزء قبل رسالتك، عشان يعرف الحساب وش تقصد بالضبط. */
export function pickedText(p: Picked): string {
  // سطر واحد، عشان ينقرأ من جديد إذا رجّعت الرسالة.
  const text = p.text.replace(/\s+/g, ' ').trim()
  const code = p.html.replace(/```/g, '`​``')
  return `[أشير إلى جزء من التصميم «${p.title}» (نسخة ${p.version})]\nالعنصر: ${p.selector}${text ? `\nنصه: ${text}` : ''}\n\`\`\`html\n${code}\n\`\`\`\n\n`
}

interface State {
  ready: boolean
  view: View
  tab: SettingsTab
  profiles: Profile[]
  groups: Group[]
  settings: Settings | null
  routes: Route[]
  commands: Command[]
  jobs: Job[]
  hosts: string[]
  downloads: string
  pluginsDir: string
  extras: Extras | null

  threads: Record<string, ThreadSummary[]>
  /** المحادثات المثبتة من كل المجموعات. */
  pinned: ThreadSummary[]
  inboxCount: number
  expanded: Record<string, boolean>
  activeThreadId: string | null
  detail: ThreadDetail | null
  busy: Record<string, boolean>
  mode: Mode
  dialog: Dialog
  toasts: Toast[]
  approvals: Approval[]
  /** ما كتبته ولم ترسله بعد، لكل محادثة: يبقى لو رحت للإعدادات أو لمحادثة ثانية ورجعت. */
  drafts: Record<string, string>
  /** رد ما بدأ يكتب: وش يسوي الحين. */
  notes: Record<string, string>
  /** مرفقات الرسالة الجاية، لكل محادثة. */
  attachments: Record<string, Attachment[]>
  /** كم مرفق ينقرأ الحين. */
  attaching: number
  canvas: Canvas | null
  /** آخر رد قفلت شاشته بنفسك: ما تنفتح له لحالها مرة ثانية. */
  canvasDismissed: string | null
  picked: Picked | null
  /** الصبورة مفتوحة لهذي المحادثة. */
  board: string | null
  /** محادثة تبي تصاميمها الجديدة تنفتح على الصبورة بدل الشاشة الجانبية. */
  boardFor: string | null
  agentsOpen: boolean

  /** يفتح لوحة الوكلاء، ومعها وضع الفريق. */
  setAgentsOpen: (on: boolean) => void
  openBoard: (threadId: string | null) => void
  openCanvas: (canvas: Canvas | null, dismissedFor?: string | null) => void
  setPicked: (p: Picked | null) => void
  init: () => Promise<void>
  setDraft: (threadId: string, text: string) => void
  toast: (text: string, tone?: 'info' | 'error') => void
  dismissToast: (id: number) => void
  setView: (view: View, tab?: SettingsTab) => void
  setDialog: (dialog: Dialog) => void
  setMode: (mode: Mode) => void
  setActiveProfile: (id: string) => void
  patchSettings: (patch: Partial<Settings>) => Promise<void>
  toggleGroup: (id: string) => void
  loadThreads: (groupId: string, more?: boolean) => Promise<void>
  refreshLists: () => Promise<void>
  refreshProfiles: () => Promise<void>
  refreshJobs: () => Promise<void>
  openThread: (id: string) => Promise<void>
  /** محادثة جديدة: في «الأخيرة»، أو في المجموعة المعطاة. */
  newThread: (groupId?: string) => Promise<void>
  moveThread: (id: string, groupId: string) => Promise<void>
  pinThread: (id: string, on: boolean) => Promise<void>
  deleteThread: (id: string) => Promise<void>
  send: (text: string) => Promise<boolean>
  stop: () => Promise<void>
  /** يشيل رسالة تنتظر ويرجّعها لمربع الكتابة. */
  unsend: (id: string) => Promise<void>
  sendWaiting: () => Promise<void>
  retry: (profileId: string, replace?: string) => Promise<boolean>
  /** «أكمل على …»: الحساب الثاني يرد، ورسائلك الجاية تروح له. */
  continueOn: (profileId: string) => Promise<void>
  /** ضغطت «أكمل على …»: يصير حسابك المختار أول ما ينجح رده. */
  moving: { threadId: string; profileId: string } | null
  editMessage: (m: Message, before: string, text: string) => Promise<boolean>
}

/** خطأ من العملية الرئيسية رسالته جاهزة بالعربية. */
export const errorText = (e: unknown): string => (e instanceof Error ? e.message : String(e))

let toastId = 0
let refreshTimer: ReturnType<typeof setTimeout> | null = null

function saveUi(s: Pick<State, 'expanded' | 'activeThreadId' | 'mode' | 'agentsOpen'>): void {
  try {
    localStorage.setItem(UI_KEY, JSON.stringify({ expanded: s.expanded, activeThreadId: s.activeThreadId, mode: s.mode, agentsOpen: s.agentsOpen }))
  } catch {
    // التخزين المحلي غير متاح: لا بأس.
  }
}

/** تغيير اللغة يقفل جسر ويفتحه: اللي كتبته وما أرسلته يرجع مكانه. */
const DRAFTS_KEY = 'jisr.drafts'

export function keepDrafts(drafts: Record<string, string> | null): void {
  if (drafts) localStorage.setItem(DRAFTS_KEY, JSON.stringify(drafts))
  else localStorage.removeItem(DRAFTS_KEY)
}

function savedDrafts(): Record<string, string> {
  try {
    return JSON.parse(localStorage.getItem(DRAFTS_KEY) ?? '{}') as Record<string, string>
  } catch {
    return {}
  } finally {
    keepDrafts(null)
  }
}

function upsert(list: Message[], m: Message): Message[] {
  const i = list.findIndex((x) => x.id === m.id)
  if (i >= 0) {
    const next = list.slice()
    next[i] = m
    return next
  }
  const next = [...list, m]
  next.sort((a, b) => a.seq - b.seq)
  return next
}

function upsertRun(list: Run[], r: Run): Run[] {
  const i = list.findIndex((x) => x.id === r.id)
  if (i >= 0) {
    const next = list.slice()
    next[i] = r
    return next
  }
  return [...list, r]
}

export const useStore = create<State>((set, get) => ({
  ready: false,
  view: 'main',
  tab: 'accounts',
  profiles: [],
  groups: [],
  settings: null,
  routes: [],
  commands: [],
  jobs: [],
  hosts: [],
  downloads: '',
  pluginsDir: '',
  extras: null,
  threads: {},
  pinned: [],
  inboxCount: 0,
  expanded: {},
  activeThreadId: null,
  detail: null,
  busy: {},
  mode: 'chat',
  dialog: null,
  toasts: [],
  approvals: [],
  drafts: savedDrafts(),
  notes: {},
  attachments: {},
  attaching: 0,
  canvas: null,
  canvasDismissed: null,
  picked: null,
  moving: null,
  board: null,
  boardFor: localStorage.getItem('jisr.boardFor'),
  agentsOpen: true,

  setAgentsOpen: (on) => {
    // مكانها نفس مكان شاشة التصميم والصبورة.
    set((s) => ({ agentsOpen: on, ...(on ? { mode: 'duo' as const, canvas: null, board: null, canvasDismissed: s.detail?.messages.at(-1)?.id ?? s.canvasDismissed } : {}) }))
    saveUi(get())
  },

  openBoard: (threadId) => {
    if (threadId) localStorage.setItem('jisr.boardFor', threadId)
    else localStorage.removeItem('jisr.boardFor')
    set((s) => ({ board: threadId, boardFor: threadId, canvas: threadId ? null : s.canvas }))
  },

  openCanvas: (canvas, dismissedFor) => set((s) => ({ canvas, board: canvas ? null : s.board, canvasDismissed: dismissedFor === undefined ? s.canvasDismissed : dismissedFor, picked: canvas ? s.picked : null })),
  setPicked: (picked) => set({ picked }),

  init: async () => {
    api.onEvent((e) => handleEvent(e, set, get))
    const boot = await api.bootstrap()
    const ui = loadUi()
    set({
      profiles: boot.profiles,
      groups: boot.groups,
      settings: boot.settings,
      routes: boot.routes,
      commands: boot.commands,
      jobs: boot.jobs,
      hosts: boot.hosts,
      downloads: boot.downloads,
      pluginsDir: boot.pluginsDir,
      extras: boot.extras,
      mode: ui.mode === 'duo' ? 'duo' : 'chat',
      agentsOpen: ui.agentsOpen !== false,
      expanded: ui.expanded ?? {}
    })

    // المحادثة الأخيرة، أو الأحدث في أول مجموعة فيها محادثات.
    let target: ThreadSummary | null = null
    if (ui.activeThreadId) {
      try {
        target = (await api.threads.get(ui.activeThreadId)).thread
      } catch {
        target = null
      }
    }
    // المحادثة الفاضية تنحذف عند التشغيل، واللي كتبته فيها يرجع في محادثة جديدة.
    for (const [id, text] of Object.entries(get().drafts)) {
      if (!id || !text.trim() || (await api.threads.get(id).catch(() => null))) continue
      const t = await api.threads.create(INBOX)
      set((s) => ({ drafts: { ...s.drafts, [t.id]: text, [id]: '' } }))
      if (id === ui.activeThreadId) target = t
    }
    if (!target) {
      for (const g of boot.groups) {
        if (g.count > 0) {
          target = (await api.threads.list(g.id, 0, 1))[0] ?? null
          if (target) break
        }
      }
    }
    if (!target) target = await api.threads.create(INBOX)
    if (target.groupId !== INBOX) set({ expanded: { ...get().expanded, [target.groupId]: true } })
    await get().refreshLists()
    if (target) await get().openThread(target.id)
    set({ ready: true, approvals: await api.approvals.list() })
  },

  setDraft: (threadId, text) => set((s) => ({ drafts: { ...s.drafts, [threadId]: text } })),

  toast: (text, tone = 'info') => {
    const id = ++toastId
    set((s) => ({ toasts: [...s.toasts.slice(-2), { id, text, tone }] }))
    setTimeout(() => get().dismissToast(id), tone === 'error' ? 7000 : 5000)
  },

  dismissToast: (id) => set((s) => ({ toasts: s.toasts.filter((t) => t.id !== id) })),

  setView: (view, tab) => set((s) => ({ view, tab: tab ?? s.tab })),

  setDialog: (dialog) => {
    const old = get().dialog
    set({ dialog })
    // انقفلت أو حلّت مكانها نافذة ثانية: اللي ينتظر جوابها ما يبقى معلّق.
    if (old?.type === 'confirm' && old !== dialog) old.onCancel?.()
  },

  setMode: (mode) => {
    set({ mode })
    saveUi(get())
  },

  setActiveProfile: (id) => {
    const s = get().settings
    if (!s || s.activeProfileId === id) return
    set({ settings: { ...s, activeProfileId: id }, moving: null })
    void api.settings.set({ activeProfileId: id }).catch((e) => get().toast(errorText(e), 'error'))
  },

  patchSettings: async (patch) => {
    const before = get().settings
    if (before) set({ settings: { ...before, ...patch } })
    try {
      set({ settings: await api.settings.set(patch) })
    } catch (e) {
      if (before) set({ settings: before })
      get().toast(errorText(e), 'error')
    }
  },

  toggleGroup: (id) => {
    const open = !get().expanded[id]
    set((s) => ({ expanded: { ...s.expanded, [id]: open } }))
    saveUi(get())
    if (open) void get().loadThreads(id)
  },

  loadThreads: async (groupId, more = false) => {
    const current = get().threads[groupId] ?? []
    const offset = more ? current.length : 0
    const limit = more ? PAGE : Math.max(PAGE, current.length)
    const page = await api.threads.list(groupId, offset, limit)
    set((s) => ({ threads: { ...s.threads, [groupId]: more ? [...current, ...page] : page } }))
  },

  refreshLists: async () => {
    const [groups, inboxCount, pinned] = await Promise.all([api.groups.list(), api.groups.inbox(), api.threads.pinned()])
    set({ groups, inboxCount, pinned })
    const ids = new Set(groups.map((g) => g.id))
    const open = Object.keys(get().expanded).filter((id) => get().expanded[id] && ids.has(id))
    // «الأخيرة» دايم مفتوحة.
    await Promise.all([INBOX, ...open].map((id) => get().loadThreads(id)))
    const active = get().activeThreadId
    // ممكن تفتح محادثة ثانية وأنا أقرأ: اللي وصل يخص القديمة، فما يلمس المفتوحة.
    const still = (): boolean => get().activeThreadId === active && get().detail?.thread.id === active
    if (active && still()) {
      try {
        const fresh = await api.threads.get(active)
        if (still()) set({ detail: { ...get().detail!, thread: fresh.thread } })
      } catch {
        // حُذفت المحادثة المفتوحة.
        if (still()) set({ activeThreadId: null, detail: null })
      }
    }
  },

  refreshProfiles: async () => {
    const before = get().settings
    const [profiles, boot] = await Promise.all([api.profiles.list(), api.bootstrap()])
    // غيّرت الحساب أو إعدادًا وأنا أقرأ: اللي وصل قديم، نقرأ من جديد.
    if (get().settings !== before) return get().refreshProfiles()
    set({ profiles, routes: boot.routes, hosts: boot.hosts, settings: boot.settings })
  },

  refreshJobs: async () => set({ jobs: await api.jobs.list() }),

  openThread: async (id) => {
    set((s) => ({ activeThreadId: id, view: 'main', ...(s.canvas?.threadId === id ? {} : { canvas: null, picked: null }), ...(s.board === id ? {} : { board: null }) }))
    saveUi(get())
    try {
      const detail = await api.threads.get(id)
      if (get().activeThreadId !== id) return
      set((s) => ({
        detail,
        busy: { ...s.busy, [id]: detail.busy },
        expanded: { ...s.expanded, [detail.thread.groupId]: true }
      }))
      if (!(get().threads[detail.thread.groupId] ?? []).some((t) => t.id === id)) await get().loadThreads(detail.thread.groupId)
      saveUi(get())
    } catch (e) {
      get().toast(errorText(e), 'error')
    }
  },

  newThread: async (groupId = INBOX) => {
    const { detail } = get()
    set({ view: 'main' })
    // محادثة جديدة فاضية مفتوحة أصلًا: لا تكرّرها، بس تنتقل للمكان المطلوب.
    if (detail && detail.thread.title === NEW_TITLE && detail.messages.length === 0) {
      set({ mode: 'chat' })
      saveUi(get())
      if (detail.thread.groupId !== groupId) await get().moveThread(detail.thread.id, groupId)
      return
    }
    try {
      const t = await api.threads.create(groupId)
      const fresh = await api.threads.get(t.id)
      set((s) => ({
        threads: { ...s.threads, [groupId]: [t, ...(s.threads[groupId] ?? [])] },
        groups: s.groups.map((g) => (g.id === groupId ? { ...g, count: g.count + 1 } : g)),
        inboxCount: groupId === INBOX ? s.inboxCount + 1 : s.inboxCount,
        expanded: groupId === INBOX ? s.expanded : { ...s.expanded, [groupId]: true },
        activeThreadId: t.id,
        detail: fresh,
        mode: 'chat'
      }))
      saveUi(get())
    } catch (e) {
      get().toast(errorText(e), 'error')
    }
  },

  moveThread: async (id, groupId) => {
    try {
      await api.threads.move(id, groupId)
      if (groupId !== INBOX) set((s) => ({ expanded: { ...s.expanded, [groupId]: true } }))
      saveUi(get())
      await get().refreshLists()
    } catch (e) {
      get().toast(errorText(e), 'error')
    }
  },

  pinThread: async (id, on) => {
    try {
      await api.threads.pin(id, on)
      await get().refreshLists()
    } catch (e) {
      get().toast(errorText(e), 'error')
    }
  },

  deleteThread: async (id) => {
    const thread = get().detail?.thread.id === id ? get().detail!.thread : null
    await api.threads.remove(id)
    if (thread) set({ activeThreadId: null, detail: null })
    await get().refreshLists()
    if (!thread) return
    // تفتح التالية في نفس المجموعة، أو في «الأخيرة»، أو محادثة جديدة.
    const next = (await api.threads.list(thread.groupId, 0, 1))[0] ?? (await api.threads.list(INBOX, 0, 1))[0]
    if (next) await get().openThread(next.id)
    else await get().newThread(thread.groupId)
    await get().refreshLists()
  },

  send: async (text) => {
    const s = get()
    let threadId = s.activeThreadId
    const key = threadId ?? ''
    const attached = s.attachments[key] ?? []
    try {
      if (!threadId) {
        const t = await api.threads.create(INBOX)
        await get().openThread(t.id)
        threadId = t.id
      }
      const picked = s.picked?.threadId === threadId ? s.picked : null
      const before = attached.map(attachmentText).join('') + (picked ? pickedText(picked) : '')
      if (s.mode === 'duo') {
        const st = s.settings
        const members = st ? teamOf(st, s.profiles) : []
        if (!st || members.length === 0) throw new Error('أضف حسابًا من الإعدادات أولًا.')
        const problem = startProblem(members, st.duoKind)
        if (problem) throw new Error(problem)
        await api.duo.start({ threadId, text, before, kind: st.duoKind, members, talk: st.teamTalk, rounds: st.duoRounds })
      } else {
        // ضغطت «أكمل على …» وهو يشتغل: رسالتك له هو.
        const profileId = s.moving?.threadId === threadId ? s.moving.profileId : s.settings?.activeProfileId
        if (!profileId) throw new Error(s.profiles.length ? 'اختر الحساب الذي يرد.' : 'أضف حسابًا من الإعدادات أولًا.')
        await api.chat.send({ threadId, text, before, profileId })
      }
      if (picked) set({ picked: null })
      if (attached.length) set((x) => ({ attachments: { ...x.attachments, [key]: (x.attachments[key] ?? []).filter((a) => !attached.includes(a)) } }))
      return true
    } catch (e) {
      get().toast(errorText(e), 'error')
      return false
    }
  },

  stop: async () => {
    const id = get().activeThreadId
    if (id) await api.chat.stop(id)
  },

  unsend: async (id) => {
    const threadId = get().activeThreadId
    if (!threadId) return
    try {
      const back = await api.chat.unsend(threadId, id)
      if (!back) return get().toast('وصلت خلاص.')
      const { list, rest } = splitAttachments(back.before)
      const part = splitPicked(rest)
      if (part && get().picked) get().toast('الجزء اللي كنت مأشر عليه في هذي الرسالة ما رجع، لأنك مأشر على جزء ثاني الآن.')
      set((s) => ({
        ...(part && !s.picked ? { picked: { ...part, threadId, tag: '' } } : {}),
        drafts: { ...s.drafts, [threadId]: [back.text, s.drafts[threadId] ?? ''].filter((t) => t.trim()).join('\n') },
        attachments: list.length ? { ...s.attachments, [threadId]: [...list, ...(s.attachments[threadId] ?? [])] } : s.attachments
      }))
    } catch (e) {
      get().toast(errorText(e), 'error')
    }
  },

  sendWaiting: async () => {
    const threadId = get().activeThreadId
    if (threadId) await api.chat.sendWaiting(threadId).catch((e) => get().toast(errorText(e), 'error'))
  },

  editMessage: async (m, before, text) => {
    const profileId = get().settings?.activeProfileId ?? ''
    try {
      await api.chat.edit({ id: m.id, text, before, profileId })
      return true
    } catch (e) {
      get().toast(errorText(e), 'error')
      return false
    }
  },

  retry: async (profileId, replace) => {
    const id = get().activeThreadId
    if (!id) return false
    try {
      await api.chat.retry({ threadId: id, profileId, replace })
      return true
    } catch (e) {
      get().toast(errorText(e), 'error')
      return false
    }
  },

  continueOn: async (profileId) => {
    const threadId = get().activeThreadId
    if (!threadId) return
    // قبل الطلب: لو وقف الحساب على طول يوصل خبره قبل ما يرجع الجواب.
    set({ moving: { threadId, profileId } })
    if (!(await get().retry(profileId))) set({ moving: null })
  }
}))

type Set = (partial: Partial<State> | ((s: State) => Partial<State>)) => void

function handleEvent(e: JisrEvent, set: Set, get: () => State): void {
  switch (e.type) {
    case 'message': {
      const d = get().detail
      const go = get().moving
      if (go && e.message.threadId === go.threadId && e.message.role === 'assistant' && e.message.status !== 'streaming' && e.message.profileId === go.profileId) {
        set({ moving: null })
        if (e.message.status === 'done') get().setActiveProfile(go.profileId)
      }
      if (d && d.thread.id === e.message.threadId) set({ detail: { ...d, messages: upsert(d.messages, e.message) } })
      return
    }
    case 'cut': {
      const d = get().detail
      if (!d || d.thread.id !== e.threadId) return
      const gone = new Set(d.messages.filter((m) => m.seq >= e.seq).map((m) => m.runId))
      set({ detail: { ...d, messages: d.messages.filter((m) => m.seq < e.seq), runs: d.runs.filter((r) => !gone.has(r.id)) } })
      return
    }
    case 'delta': {
      const d = get().detail
      if (!d || d.thread.id !== e.threadId) return
      const i = d.messages.findIndex((m) => m.id === e.id)
      if (i < 0) return
      const messages = d.messages.slice()
      messages[i] = { ...messages[i], content: messages[i].content + e.text }
      set({ detail: { ...d, messages } })
      return
    }
    case 'status':
      return set((s) => ({ notes: { ...s.notes, [e.id]: e.text } }))
    case 'busy':
      set((s) => ({ busy: { ...s.busy, [e.threadId]: e.busy } }))
      return
    case 'waiting': {
      const d = get().detail
      if (d && d.thread.id === e.threadId) set({ detail: { ...d, waiting: e.list } })
      return
    }
    case 'run': {
      const d = get().detail
      if (d && d.thread.id === e.run.threadId) set({ detail: { ...d, runs: upsertRun(d.runs, e.run) } })
      return
    }
    case 'thread': {
      const d = get().detail
      if (d && d.thread.id === e.threadId) {
        void api.threads.get(e.threadId).then((detail) => {
          if (get().activeThreadId === e.threadId) set({ detail })
        })
      }
      return
    }
    case 'work': {
      const d = get().detail
      if (d && d.thread.id === e.threadId) set({ detail: { ...d, work: e.work } })
      return
    }
    case 'threads':
      // تحديثات كثيرة متتالية (الاستيراد مثلًا) تُجمع في تحديث واحد.
      if (refreshTimer) clearTimeout(refreshTimer)
      refreshTimer = setTimeout(() => {
        refreshTimer = null
        void get().refreshLists()
      }, 150)
      return
    case 'profiles':
      void get().refreshProfiles()
      return
    case 'extras':
      set({ extras: e.extras })
      return
    case 'approvals':
      set({ approvals: e.list })
      return
    case 'jobs':
      void get().refreshJobs()
      return
    case 'toast':
      get().toast(e.text, e.tone)
  }
}

/** الحسابات التي ردّت في المحادثة، بترتيب أول ظهور. */
export function participants(list: Message[] | undefined): string[] {
  const seen: string[] = []
  for (const m of list ?? []) {
    if (m.role !== 'assistant' || m.status === 'error' || m.status === 'waiting') continue
    const key = m.profileId ?? `import:${m.provider}`
    if (!seen.includes(key)) seen.push(key)
  }
  return seen
}
