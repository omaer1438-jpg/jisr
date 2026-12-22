import type { Profile, Provider } from '../shared/types'
import { refreshModels } from './accounts'
import { cancelSignIn, claudeModels, forgetAccount, PLAN_MODELS, planAccount, planUsage, signIn } from './claudeCode'
import { cancelCodexSignIn, codexAccount, codexModels, codexUsage, forgetCodex, signInCodex } from './codex'
import { uuid } from './db'
import { UserError } from './errors'
import { emit } from './events'
import { fastJobs } from './net'
import { getMeta, getProfile, getSettings, insertProfile, listProfiles, setMeta, setPlanAccount, setPlanUsage, setSetting, setSignedOut } from './repo'

// ربط حسابات الاشتراك وقراءة استخدامها.

/** يربط حسابًا جديدًا، أو يسجّل دخول حساب موجود من جديد. */
export async function signInPlan(input: { provider: Provider; name?: string; id?: string }): Promise<Profile> {
  const existing = input.id ? getProfile(input.id) : null
  if (input.id && existing?.kind !== 'plan') throw new UserError('الحساب غير موجود.')
  const provider = existing?.provider ?? input.provider
  const gpt = provider === 'openai'
  const name = String(input.name ?? '').replace(/\s+/g, ' ').trim()
  if (!existing) {
    if (!name) throw new UserError('اكتب اسمًا للحساب، مثل: الأول أو الثاني.')
    if (name.length > 40) throw new UserError('اسم الحساب أطول من ٤٠ حرفًا.')
    if (listProfiles().some((p) => p.name === name && p.provider === provider)) {
      throw new UserError(`عندك حساب ${gpt ? 'ChatGPT' : 'Claude'} بهذا الاسم. اختر اسمًا ثانيًا حتى تفرّق بينهما.`)
    }
    // أكثر من اشتراك من نفس المزوّد: مثل Claude، كل واحد بمجلده، وتنقل بينهم أنت (ما فيه تحويل تلقائي بينهم).
  }

  const id = existing?.id ?? uuid()
  const undo = async (): Promise<void> => {
    await (gpt ? forgetCodex(id) : forgetAccount(id))
    if (existing) setSignedOut(id)
    emit({ type: 'profiles' })
  }
  const onUrl = (url: string): void => emit({ type: 'planLogin', url })
  // تسجيل دخول سابق تُرك مفتوحًا عند أي مزوّد: يُلغى ويبدأ الجديد.
  cancelSignIn()
  cancelCodexSignIn()
  try {
    if (gpt) await signInCodex(id, onUrl)
    else await signIn(id, onUrl, (hint) => emit({ type: 'planLogin', hint }))
  } catch (e) {
    if (!existing) await undo()
    throw e
  }
  const account = await (gpt ? codexAccount(id) : planAccount(id))
  if (!account) {
    await undo()
    throw new UserError(gpt ? 'ما وصلني حساب ChatGPT بعد الدخول. جرّب مرة ثانية.' : 'هذا الحساب ما فيه اشتراك Claude. سجّل بالحساب المشترك في Pro أو Max.')
  }
  const twin = listProfiles().find((p) => p.id !== id && p.provider === provider && p.kind === 'plan' && p.hasKey && account.email && p.email === account.email)
  if (twin) {
    await undo()
    throw new UserError(
      `هذا نفس حساب «${twin.name}» (${account.email}). بدّل الحساب في ${gpt ? 'chatgpt.com' : 'claude.ai'} أولًا، أو افتح الرابط في نافذة خاصة.`
    )
  }
  if (!existing) {
    let found = { models: PLAN_MODELS, first: PLAN_MODELS[0].id }
    if (gpt) {
      try {
        found = await codexModels(id)
      } catch (e) {
        await undo()
        throw e
      }
    } else {
      const c = await claudeModels(id).catch(() => null)
      if (c) found = { models: c.models, first: c.usual }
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
    const usage = await (getProfile(id)?.provider === 'openai' ? codexUsage(id) : planUsage(id)).catch(() => null)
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
    if (p.kind === 'plan' && p.hasKey && Date.now() - Number(getMeta(key) ?? 0) > MODELS_EVERY) {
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
