import type { ModelInfo, PlanUsage, Profile, Provider } from '../shared/types'
import { acpAccount, acpModels, cancelAcpSignIn, closeAcp, forgetAcp, signInAcp, type AcpProvider } from './acp'
import { refreshModels } from './accounts'
import { cancelSignIn, claudeModels, forgetAccount, PLAN_MODELS, planAccount, planUsage, signIn, type PlanAccount } from './claudeCode'
import { cancelCodexSignIn, codexAccount, codexModels, codexUsage, forgetCodex, signInCodex } from './codex'
import { uuid } from './db'
import { providerName } from './context'
import { UserError } from './errors'
import { emit } from './events'
import { fastJobs } from './net'
import { getMeta, getProfile, getSettings, insertProfile, listProfiles, setMeta, setPlanAccount, setPlanUsage, setSetting, setSignedOut } from './repo'

// ربط حسابات الاشتراك وقراءة استخدامها.

interface Official {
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

const acp = (p: AcpProvider): Official => ({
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
}
interface Attempt {
  cancelled: boolean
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
  if (attempt.id) void closeAcp(attempt.id)
}

/** يربط حسابًا جديدًا، أو يسجّل دخول حساب موجود من جديد. واحد في كل مرة: اللي قبله يتلغي وينظف وراه أول. */
export function signInPlan(input: SignInInput): Promise<Profile> {
  cancelPlanSignIn()
  const mine: Attempt = { cancelled: false, id: '' }
  attempt = mine
  const work = running.then(() => {
    if (mine.cancelled) throw new UserError('ألغيت تسجيل الدخول.')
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
  const name = String(input.name ?? '').replace(/\s+/g, ' ').trim()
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

  const id = existing?.id ?? uuid()
  if (!existing) mine.id = id
  const undo = async (entered = true): Promise<void> => {
    await official.forget(id, entered)
    if (existing) setSignedOut(id)
    emit({ type: 'profiles' })
  }
  try {
    await official.signIn(id, input.install === true)
  } catch (e) {
    if (!existing) await undo(false)
    throw e
  }
  const account = await official.account(id)
  if (!account) {
    await undo()
    throw new UserError(official.nobody)
  }
  const twin = listProfiles().find((p) => p.id !== id && p.provider === provider && p.kind === 'plan' && p.hasKey && account.email && p.email === account.email)
  if (twin) {
    await undo()
    throw new UserError(
      `هذا نفس حساب «${twin.name}» (${account.email}). بدّل الحساب في ${provider === 'openai' ? 'chatgpt.com' : 'claude.ai'} أولًا، أو افتح الرابط في نافذة خاصة.`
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
