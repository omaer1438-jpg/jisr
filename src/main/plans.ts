import type { ChildProcessWithoutNullStreams } from 'node:child_process'
import type { ModelInfo, PlanReady, PlanUsage, Profile, Provider } from '../shared/types'
import { acpAccount, acpModels, cancelAcpSignIn, closeAcp, forgetAcp, hasProgram, signInAcp, type AcpProvider } from './acp'
import { refreshModels } from './accounts'
import { cancelSignIn, claudeBusy, claudeHere, claudeModels, forgetAccount, hasClaude, installClaude, PLAN_MODELS, planAccount, planUsage, signIn, type PlanAccount } from './claudeCode'
import { cancelCodexSignIn, codexAccount, codexBusy, codexHere, codexModels, codexUsage, forgetCodex, hasCodex, installCodex, signInCodex } from './codex'
import { uuid } from './db'
import { providerName } from './context'
import { UserError } from './errors'
import { emit } from './events'
import { fastJobs } from './net'
import { killTree } from './tools/terminal'
import { getMeta, getProfile, getSettings, insertProfile, listProfiles, lostProgram, setMeta, setOwn, setPlanAccount, setPlanUsage, setSetting, setSignedOut } from './repo'

// ربط حسابات الاشتراك وقراءة استخدامها.

interface Official {
  has(): boolean
  /** فيه دخول من VS Code. برنامج Google وبرنامج Meta ما لهم إضافة نربطها. */
  here?(): boolean
  signIn(id: string, install: boolean): Promise<void>
  account(id: string): Promise<PlanAccount | null>
  models(id: string): Promise<{ models: ModelInfo[]; first: string }>
  /** entered: دخل فعلًا قبل ما نتراجع. */
  forget(id: string, entered: boolean): Promise<void>
  /** برنامج Google وبرنامج Meta ما يعطون جسر نسبة. */
  usage?(id: string): Promise<PlanUsage | null>
  /** ما رجع حساب بعد الدخول. */
  nobody: string
}

const onUrl = (url: string): void => emit({ type: 'planLogin', url })

const progress = (text: string): void => emit({ type: 'planLogin', progress: text })

const acp = (p: AcpProvider): Official => ({
  has: () => hasProgram(p),
  signIn: (id, install) =>
    signInAcp(p, id, { url: onUrl, hint: (progress) => emit({ type: 'planLogin', progress }), code: (code) => emit({ type: 'planLogin', code }) }, install),
  account: (id) => acpAccount(p, id).catch(() => null),
  models: (id) => {
    emit({ type: 'planLogin', progress: `سجّلت الدخول. يجيب نماذج ${providerName[p]}…${p === 'meta' ? ' ممكن ياخذ دقيقة أول مرة' : ''}` })
    return acpModels(p, id)
  },
  forget: (id, entered) => forgetAcp(p, id, entered),
  nobody: `ما اكتمل دخول ${providerName[p]}. جرّب مرة ثانية.`
})

/** كل مزوّد وبرنامجه الرسمي. */
const OFFICIAL: Record<Provider, Official> = {
  anthropic: {
    has: hasClaude,
    here: claudeHere,
    signIn: (id) => signIn(id, onUrl, (hint) => emit({ type: 'planLogin', hint })),
    account: planAccount,
    models: async (id) => {
      const c = await claudeModels(id).catch(() => null)
      return c ? { models: c.models, first: c.usual } : { models: PLAN_MODELS, first: PLAN_MODELS[0].id }
    },
    forget: forgetAccount,
    usage: planUsage,
    nobody: 'هذا الحساب ما فيه اشتراك Claude. سجّل بالحساب المشترك في Pro أو Max.'
  },
  openai: {
    has: hasCodex,
    here: codexHere,
    signIn: (id) => signInCodex(id, onUrl),
    account: codexAccount,
    models: codexModels,
    forget: forgetCodex,
    usage: codexUsage,
    nobody: 'ما وصلني حساب ChatGPT بعد الدخول. جرّب مرة ثانية.'
  },
  google: acp('google'),
  meta: acp('meta')
}

interface SignInInput {
  provider: Provider
  name?: string
  id?: string
  install?: boolean
  own?: boolean
}
interface Attempt {
  cancelled: boolean
  /** المثبّت الشغال الآن. */
  installer?: ChildProcessWithoutNullStreams
  /** معرّف الحساب الجديد وهو ينضاف. */
  id: string
}
let attempt: Attempt | null = null
let running: Promise<unknown> = Promise.resolve()

/** يلغي في أي مرحلة: التثبيت، أو المتصفح، أو بعد الدخول وهو يجيب النماذج. */
export function cancelPlanSignIn(): void {
  cancelSignIn()
  cancelCodexSignIn()
  cancelAcpSignIn()
  if (!attempt) return
  attempt.cancelled = true
  if (attempt.installer) killTree(attempt.installer)
  if (attempt.id) void closeAcp(attempt.id)
}

/** فيه تثبيت أو تسجيل دخول شغال الآن. */
export const linking = (): boolean => attempt !== null

export function planReady(provider: Provider): PlanReady {
  const o = OFFICIAL[provider]
  return { program: o.has(), own: !!o.here?.() && !listProfiles().some((p) => p.provider === provider && p.own) }
}

const STOPPED = 'ألغيت تسجيل الدخول.'

/** Claude Code و Codex: إذا مو على الجهاز، تنزل حزمتهم الرسمية أول (Gemini و Muse في acp.ts). true: ثبّته الآن. */
async function ensureProgram(provider: Provider, install: boolean, mine: Attempt): Promise<boolean> {
  if ((provider !== 'anthropic' && provider !== 'openai') || OFFICIAL[provider].has()) return false
  const name = provider === 'openai' ? 'Codex' : 'Claude Code'
  if (!install) throw new UserError(`ما لقيت ${name} على جهازك. جرّب مرة ثانية، وجسر يثبّته لك.`)
  try {
    await (provider === 'openai' ? installCodex : installClaude)(progress, (c) => (mine.installer = c))
  } catch (e) {
    throw mine.cancelled ? new UserError(STOPPED) : e
  } finally {
    mine.installer = undefined
    if (OFFICIAL[provider].has()) setMeta(installedKey(provider), String(Date.now()))
  }
  if (mine.cancelled) throw new UserError(STOPPED)
  progress('')
  return true
}

const installedKey = (provider: Provider): string => `installedAt:${provider}`
const triedKey = (provider: Provider): string => `triedAt:${provider}`
const FRESH_FOR = 14 * 24 * 3_600_000
const TRY_AGAIN = 24 * 3_600_000

/** البرنامج اللي ثبّته جسر ما يحدّثه أحد غيره (مع VS Code الإضافة تحدّثه): كل أسبوعين نحدّثه بهدوء، إلا وهو شغال. */
export async function refreshPrograms(): Promise<void> {
  for (const provider of ['anthropic', 'openai'] as const) {
    const at = Number(getMeta(installedKey(provider)) ?? 0)
    if (!at || Date.now() - at < FRESH_FOR || !listProfiles().some((p) => p.provider === provider && p.kind === 'plan')) continue
    // ما نجح التحديث؟ التنزيل كبير، فما نعيده إلا بعد يوم.
    if (Date.now() - Number(getMeta(triedKey(provider)) ?? 0) < TRY_AGAIN) continue
    if (provider === 'openai' ? codexBusy() : claudeBusy()) continue
    setMeta(triedKey(provider), String(Date.now()))
    await (provider === 'openai' ? installCodex : installClaude)(() => undefined).then(
      (ok) => ok && setMeta(installedKey(provider), String(Date.now())),
      () => undefined
    )
  }
}

/** يربط حسابًا جديدًا، أو يسجّل دخول حساب موجود من جديد. واحد في كل مرة: اللي قبله يتلغي وينظف وراه أول. */
export function signInPlan(input: SignInInput): Promise<Profile> {
  cancelPlanSignIn()
  const mine: Attempt = { cancelled: false, id: '' }
  attempt = mine
  const work = running.then(() => {
    if (mine.cancelled) throw new UserError(STOPPED)
    return link(input, mine)
  })
  running = work.catch(() => undefined).then(() => void (attempt === mine && (attempt = null)))
  return work
}

async function link(input: SignInInput, mine: Attempt): Promise<Profile> {
  const existing = input.id ? getProfile(input.id) : null
  if (input.id && existing?.kind !== 'plan') throw new UserError('الحساب غير موجود.')
  const provider = existing?.provider ?? input.provider
  const official = OFFICIAL[provider]
  const name = String(input.name ?? '').replace(/\s+/g, ' ').trim() || (input.own ? 'VS Code' : '')
  if (!existing) {
    if (!name) throw new UserError('اكتب اسمًا للحساب، مثل: الأول أو الثاني.')
    if (name.length > 40) throw new UserError('اسم الحساب أطول من ٤٠ حرفًا.')
    if (listProfiles().some((p) => p.name === name && p.provider === provider)) {
      throw new UserError(`عندك حساب ${providerName[provider]} بهذا الاسم. اختر اسمًا ثانيًا حتى تفرّق بينهما.`)
    }
    // برنامج Google يحفظ دخوله في مكان واحد على الجهاز: حساب ثانٍ يطلّع الأول.
    const other = provider === 'google' ? listProfiles().find((p) => p.provider === 'google' && p.kind === 'plan') : undefined
    if (other) throw new UserError(`برنامج Google يحفظ دخول حساب واحد بس، وعندك «${other.name}». احذفه أول، أو أضف الثاني بمفتاح.`)
    // أكثر من اشتراك من نفس المزوّد: مثل Claude، كل واحد بمجلده، وتنقل بينهم أنت (ما فيه تحويل تلقائي بينهم).
  }

  const own = existing ? existing.own : input.own === true
  const app = provider === 'openai' ? 'إضافة ChatGPT' : 'إضافة Claude Code'
  if (own && !existing && !planReady(provider).own) throw new UserError(`ما لقيت دخولًا جديدًا من ${app} في VS Code. سجّل دخولك هناك، ثم جرّب.`)
  const installed = await ensureProgram(provider, input.install === true, mine)

  const id = existing?.id ?? uuid()
  if (!existing) {
    mine.id = id
    if (own) setOwn(id, true)
  }
  const undo = async (entered = true): Promise<void> => {
    await official.forget(id, entered)
    if (existing) setSignedOut(id)
    else setOwn(id, false)
    emit({ type: 'profiles' })
  }
  try {
    // دخول VS Code موجود من قبل: ما نفتح صفحة ولا نغيّره. ونفس الشيء إذا الناقص كان البرنامج بس، والدخول باقي.
    const kept = own || (existing && official.has() && (installed || lostProgram(id)) && (await official.account(id).catch(() => null)))
    if (mine.cancelled) throw new UserError(STOPPED)
    if (!kept) await official.signIn(id, input.install === true)
  } catch (e) {
    if (!existing) await undo(false)
    throw e
  }
  const account = await (own ? official.account(id).catch(() => null) : official.account(id))
  if (own && existing && mine.cancelled) throw new UserError(STOPPED)
  if (!account) {
    await undo()
    throw new UserError(own ? `ما لقيت اشتراكًا مسجّل دخوله في ${app}. افتح VS Code وسجّل دخولك هناك، ثم جرّب.` : official.nobody)
  }
  // حساب VS Code يتبدّل من هناك: ما نطلّع حسابًا مربوطًا من قبل بسببه.
  const twin = listProfiles().find((p) => p.id !== id && !(existing && !own && p.own) && p.provider === provider && p.kind === 'plan' && p.hasKey && account.email && p.email === account.email)
  if (twin) {
    await undo()
    throw new UserError(
      own ? `حسابك في VS Code (${account.email}) مربوط هنا من قبل باسم «${twin.name}».` : `هذا نفس حساب «${twin.name}» (${account.email}). بدّل الحساب في ${provider === 'openai' ? 'chatgpt.com' : 'claude.ai'} أولًا، أو افتح الرابط في نافذة خاصة.`
    )
  }
  if (!existing) {
    let found
    try {
      found = await official.models(id)
    } catch (e) {
      await undo()
      throw mine.cancelled ? new UserError('ألغيت تسجيل الدخول.') : e
    }
    if (mine.cancelled) {
      await undo()
      throw new UserError('ألغيت تسجيل الدخول.')
    }
    insertProfile({ id, name, provider, model: found.first, models: found.models, kind: 'plan' })
  }
  setPlanAccount(id, account)
  if (!getSettings().activeProfileId) setSetting('activeProfileId', id)
  emit({ type: 'profiles' })
  void refreshPlanUsage(id)
  return getProfile(id)!
}

/** Claude يشغّل برنامجه كاملًا عشان يقرأ النسبة، فما نقرأها بعد كل رد: مرة كل هذا الوقت، وآخر رد ينحسب. */
const GAP = fastJobs ? 0 : 3 * 60_000
const later = new Map<string, NodeJS.Timeout>()

export function usageChanged(id: string): void {
  const p = getProfile(id)
  if (p && !OFFICIAL[p.provider].usage) return
  const wait = p?.provider === 'openai' ? 0 : (p?.usage?.at ?? 0) + GAP - Date.now()
  if (wait <= 0) return void refreshPlanUsage(id)
  if (later.has(id)) return
  const timer = setTimeout(() => {
    later.delete(id)
    void refreshPlanUsage(id)
  }, wait)
  timer.unref()
  later.set(id, timer)
}

const reading = new Map<string, Promise<boolean>>()

/** يقرأ نسبة الاستخدام من برنامج الاشتراك. طلب واحد لكل حساب في نفس الوقت. يرجع false إذا ما قدر. */
export function refreshPlanUsage(id: string): Promise<boolean> {
  const running = reading.get(id)
  if (running) return running
  const job = (async () => {
    const p = getProfile(id)
    const usage = await (p && OFFICIAL[p.provider].usage?.(id).catch(() => null))
    if (!usage || !getProfile(id)) return false
    setPlanUsage(id, usage)
    emit({ type: 'profiles' })
    return true
  })()
    .catch(() => false)
    .finally(() => reading.delete(id))
  reading.set(id, job)
  return job
}

/** كل تحديث للقائمة يشغّل برنامج المزوّد، فمرتين في اليوم تكفي. */
const MODELS_EVERY = 12 * 3_600_000

/** عند فتح جسر: يحدّث الحسابات التي قراءتها قديمة، واحدًا بعد الآخر. */
export async function refreshAllUsage(): Promise<void> {
  for (const p of listProfiles()) {
    // بدّلت حسابك في VS Code؟ يظهر هنا إيميل الحساب اللي يرد فعلًا.
    if (p.own) {
      const account = await OFFICIAL[p.provider].account(p.id).catch(() => null)
      if (account && (account.email !== p.email || account.plan !== p.plan || !p.hasKey)) {
        setPlanAccount(p.id, account)
        emit({ type: 'profiles' })
      }
    }
    // تنزل إصدارات جديدة: القائمة من برنامج المزوّد نفسه، بدون رسالة تنحسب.
    const key = `modelsAt:${p.id}`
    // إلا Muse: برنامجه ثقيل وقت التشغيل، فتحدّثها أنت من مربع النموذج.
    if (p.kind === 'plan' && p.provider !== 'meta' && p.hasKey && Date.now() - Number(getMeta(key) ?? 0) > MODELS_EVERY) {
      await refreshModels(p.id).then(
        () => {
          setMeta(key, String(Date.now()))
          emit({ type: 'profiles' })
        },
        () => undefined
      )
    }
    if (p.kind === 'plan' && p.hasKey && (!p.usage || Date.now() - p.usage.at > 5 * 60_000)) await refreshPlanUsage(p.id)
  }
}

/**
 * حدّك ينقص من تطبيقات ثانية أيضًا، فلما ترجع لجسر نقرأ من جديد أي رقم قديم.
 * قراءة ChatGPT خفيفة فتتحدث أسرع، وقراءة Claude تشغّل برنامجه كاملًا.
 */
export function refreshStaleUsage(): void {
  for (const p of listProfiles()) {
    const fresh = p.provider === 'openai' ? 60_000 : 5 * 60_000
    if (p.kind === 'plan' && p.hasKey && Date.now() - (p.usage?.at ?? 0) > fresh) void refreshPlanUsage(p.id)
  }
}
