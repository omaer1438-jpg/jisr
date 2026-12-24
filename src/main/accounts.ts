import { clean, teamProblem } from '../shared/team'
import type { AddProfileInput, ModelInfo, Profile, ProfilePatch, Provider, Route, Settings, TeamMember } from '../shared/types'
import { forgetAllowed } from './approvals'
import { forgetCodexApps } from './codexApps'
import { claudeModels, claudeVersion, forgetAccount, PLAN_ALIAS, PLAN_MODELS } from './claudeCode'
import { acpModels, forgetAcp, isAcp } from './acp'
import { codexModels, forgetCodex } from './codex'
import { UserError, ProviderStop } from './errors'
import { allowGoogleChat, allowMetaChat } from './net'
import { providerOf } from './providers'
import {
  deleteProfile,
  getProfile,
  getSettings,
  insertProfile,
  listProfiles,
  saveRoute,
  setOwn,
  setSetting,
  setTools,
  updateProfileRow
} from './repo'
import { uuid } from './db'
import { readKey, removeKey, saveKey } from './vault'

const KEY_PREFIX: Record<Provider, RegExp> = { anthropic: /^sk-ant-/, openai: /^sk-/, google: /^AIza[0-9A-Za-z_-]{30,}$/, meta: /^LLM_\d+_[0-9A-Za-z._-]{8,}$/ }
const KEY_HINT: Record<Provider, string> = {
  anthropic: 'هذا لا يبدو مفتاح Claude. مفاتيح Anthropic تبدأ بـ sk-ant-',
  openai: 'هذا لا يبدو مفتاح OpenAI. مفاتيحه تبدأ بـ sk-',
  google: 'هذا لا يبدو مفتاح Gemini. مفاتيح Google AI Studio تبدأ بـ AIza',
  meta: 'هذا لا يبدو مفتاح Muse. مفاتيح Meta تبدأ بـ LLM_'
}

/** عنوان Gemini يفتح بس وأنت حاط مفتاح Gemini. بتسجيل الدخول برنامج Google نفسه يتصل، مو جسر. */
export const syncGoogleChat = (): void => {
  allowGoogleChat(listProfiles().some((p) => p.kind === 'api' && p.provider === 'google'))
  allowMetaChat(listProfiles().some((p) => p.kind === 'api' && p.provider === 'meta'))
}

function asUserError(e: unknown): Error {
  if (e instanceof ProviderStop) return new UserError(`${e.message} جرّب بعد قليل.`)
  return e instanceof Error ? e : new Error(String(e))
}

/** يتحقق من المفتاح بطلب قائمة النماذج، ثم يحفظه مشفّرًا في الخزنة. */
export async function addProfile(input: AddProfileInput): Promise<Profile> {
  const provider = input?.provider
  if (provider !== 'anthropic' && provider !== 'openai' && provider !== 'google' && provider !== 'meta') throw new UserError('اختر المزوّد.')
  const name = String(input.name ?? '').replace(/\s+/g, ' ').trim()
  if (!name) throw new UserError('اكتب اسمًا للحساب، مثل: العمل أو شخصي.')
  if (name.length > 40) throw new UserError('اسم الحساب أطول من ٤٠ حرفًا.')
  const apiKey = String(input.apiKey ?? '').trim()
  if (!apiKey) throw new UserError('الصق مفتاح API.')
  if (/\s/.test(apiKey) || apiKey.length < 20 || apiKey.length > 400) throw new UserError('صيغة المفتاح غير صحيحة.')
  if (!KEY_PREFIX[provider].test(apiKey) || (provider === 'openai' && apiKey.startsWith('sk-ant-'))) {
    throw new UserError(KEY_HINT[provider])
  }

  let models
  try {
    // تضيف حساب Gemini بنفسك: نسمح بعنوانه عشان نتأكد من المفتاح.
    if (provider === 'google') allowGoogleChat(true)
    if (provider === 'meta') allowMetaChat(true)
    models = await (await providerOf(provider)).listModels(apiKey)
  } catch (e) {
    throw asUserError(e)
  } finally {
    syncGoogleChat()
  }
  if (models.length === 0) throw new UserError('المفتاح شغال، لكن ما لقيت نماذج محادثة متاحة له.')

  const id = uuid()
  await saveKey(id, apiKey)
  try {
    insertProfile({ id, name, provider, model: (await providerOf(provider)).defaultModel(models), models })
  } catch (e) {
    removeKey(id)
    throw e
  }
  syncGoogleChat()
  if (!getSettings().activeProfileId) setSetting('activeProfileId', id)
  return getProfile(id)!
}

export function updateProfile(id: string, patch: ProfilePatch): Profile {
  const p = getProfile(id)
  if (!p) throw new UserError('الحساب غير موجود.')
  const out: Parameters<typeof updateProfileRow>[1] = {}
  if (patch.name !== undefined) {
    const name = String(patch.name).replace(/\s+/g, ' ').trim()
    if (!name || name.length > 40) throw new UserError('اسم الحساب من ١ إلى ٤٠ حرفًا.')
    out.name = name
  }
  if (patch.model !== undefined) {
    const model = String(patch.model)
    if (!model || model.length > 120) throw new UserError('اختر نموذجًا.')
    if (p.models.length > 0 && !p.models.some((m) => m.id === model)) throw new UserError('هذا النموذج غير متاح لهذا المفتاح.')
    out.model = model
  }
  if (patch.effort !== undefined) {
    const model = p.models.find((m) => m.id === (out.model ?? p.model))
    if (patch.effort !== null && !model?.efforts?.includes(String(patch.effort))) throw new UserError('هذا المستوى غير متاح لهذا النموذج.')
    out.effort = patch.effort === null ? null : String(patch.effort)
  }
  for (const k of ['budgetDay', 'budgetWeek'] as const) {
    const v = patch[k]
    if (v === undefined) continue
    if (v === null) out[k] = null
    else {
      const n = Math.round(Number(v))
      if (!Number.isFinite(n) || n < 1 || n > 1e12) throw new UserError('السقف رقم موجب من الرموز.')
      out[k] = n
    }
  }
  if (patch.tools !== undefined) {
    if (p.kind !== 'plan') throw new UserError('الإضافات لحسابات الاشتراك فقط.')
    if (p.own && patch.tools === true) throw new UserError('هذا الحساب مربوط بدخول VS Code، وإضافاته تبقى هناك.')
    setTools(id, patch.tools === true)
  }
  updateProfileRow(id, out)
  return getProfile(id)!
}

/** إصداراتك اللي كتبتها تبقى مع كل تحديث للقائمة. */
const keepCustom = (p: Profile, fresh: ModelInfo[]): ModelInfo[] => [...fresh, ...p.models.filter((m) => m.custom && !fresh.some((x) => x.id === m.id))]

/** تكتب رقم الإصدار بنفسك. المزوّد يرفضه وقت الإرسال إذا ما هو متاح لك. */
export function addModel(id: string, raw: string): string {
  const p = getProfile(id)
  if (!p) throw new UserError('الحساب غير موجود.')
  const text = String(raw ?? '').trim()
  let model: ModelInfo | null
  if (p.provider === 'anthropic') {
    model = claudeVersion(text, /^claude-([a-z]+)-/.exec(p.model)?.[1] ?? 'opus')
    if (!model) throw new UserError('ما فهمت الإصدار. اكتبه مثل: opus 5.5 أو claude-opus-5-5')
    if (p.kind !== 'plan') model = { ...model, maxInput: null, efforts: undefined }
  } else {
    if (!/^[a-z][\w.:-]{2,79}$/i.test(text)) throw new UserError('اكتب معرّف النموذج كما يكتبه المزوّد، مثل: gpt-6.2-sol')
    model = { id: text, label: text, maxOutput: null, maxInput: null, custom: true, ...(p.models[0]?.efforts ? { efforts: p.models[0].efforts } : {}) }
  }
  const known = p.models.find((m) => m.id === model.id)
  if (known) return known.id
  updateProfileRow(id, { models: [...p.models, model] })
  return model.id
}

export function removeModel(id: string, modelId: string): void {
  const p = getProfile(id)
  if (!p) throw new UserError('الحساب غير موجود.')
  const models = p.models.filter((m) => !(m.custom && m.id === modelId))
  updateProfileRow(id, { models, ...(models.some((m) => m.id === p.model) ? {} : { model: models[0]?.id ?? p.model }) })
}

/** الحساب كما هو الحين: السؤال ياخذ ثواني، ويمكن غيّرت نموذجك أو أضفت إصدارًا أثناءه. */
function current(id: string): Profile {
  const p = getProfile(id)
  if (!p) throw new UserError('الحساب غير موجود.')
  return p
}

export async function refreshModels(id: string): Promise<Profile> {
  const p = getProfile(id)
  if (!p) throw new UserError('الحساب غير موجود.')
  if (p.kind === 'plan' && p.provider !== 'anthropic') {
    if (!p.hasKey) throw new UserError('سجّل دخول هذا الحساب أولًا.')
    const { models, first } = await (isAcp(p.provider) ? acpModels(p.provider, id) : codexModels(id))
    const now = current(id)
    const list = keepCustom(now, models)
    updateProfileRow(id, list.some((m) => m.id === now.model) ? { models: list } : { models: list, model: first })
    return getProfile(id)!
  }
  if (p.kind === 'plan') {
    const found = await claudeModels(id).catch(() => null)
    // ما قدر يسأل: يبقى اللي عنده، إلا القائمة القديمة بدون أرقام.
    const now = current(id)
    const models = keepCustom(now, found?.models ?? (now.models.some((m) => /\d/.test(m.id)) ? now.models : PLAN_MODELS))
    const model = found?.aliases[now.model] ?? PLAN_ALIAS[now.model] ?? now.model
    updateProfileRow(id, { models, model: models.some((m) => m.id === model) ? model : (found?.usual ?? models[0].id) })
    return getProfile(id)!
  }
  const key = await readKey(id)
  if (!key) throw new UserError('ما فيه مفتاح محفوظ لهذا الحساب.')
  let models
  try {
    models = await (await providerOf(p.provider)).listModels(key)
  } catch (e) {
    throw asUserError(e)
  }
  const first = (await providerOf(p.provider)).defaultModel(models)
  const now = current(id)
  models = keepCustom(now, models)
  const patch: Parameters<typeof updateProfileRow>[1] = { models }
  if (!models.some((m) => m.id === now.model)) patch.model = first
  updateProfileRow(id, patch)
  return getProfile(id)!
}

export async function removeProfile(id: string): Promise<void> {
  const p = getProfile(id)
  if (!p) return
  deleteProfile(id)
  if (p.kind === 'plan') {
    forgetAllowed(id)
    forgetCodexApps(id)
    await (isAcp(p.provider) ? forgetAcp(p.provider, id) : p.provider === 'openai' ? forgetCodex(id) : forgetAccount(id))
    setOwn(id, false)
  } else removeKey(id)
  syncGoogleChat()
}

/** البديل لكل حساب. من نفس المزوّد والنوع مسموح، بس ينتقل بضغطتك (شف canTakeOver في chat.ts). */
export function setRoute(route: Route): void {
  const from = getProfile(String(route?.from))
  if (!from) throw new UserError('الحساب غير موجود.')
  let to: string | null = null
  if (route.to) {
    const target = getProfile(String(route.to))
    if (!target) throw new UserError('البديل غير موجود.')
    if (target.id === from.id) throw new UserError('اختر حسابًا ثانيًا غير نفسه.')
    to = target.id
  }
  const then = route.then === 'stop' ? 'stop' : 'wait'
  saveRoute({ from: from.id, to, then })
}

const BOOL_KEYS = ['autoFallback', 'resumeWhenBack', 'budgetStops', 'autoImport'] as const

export function patchSettings(patch: Partial<Settings>): Settings {
  const p = (patch ?? {}) as Record<string, unknown>
  for (const k of BOOL_KEYS) {
    if (k in p) {
      if (typeof p[k] !== 'boolean') throw new UserError('قيمة غير صالحة.')
      setSetting(k, p[k] as boolean)
    }
  }
  if ('activeProfileId' in p) {
    const id = p['activeProfileId']
    if (id !== null && !getProfile(String(id))) throw new UserError('الحساب غير موجود.')
    setSetting('activeProfileId', id === null ? null : String(id))
  }
  for (const k of ['duoA', 'duoB'] as const) {
    if (k in p) {
      const id = p[k]
      if (id !== null && !getProfile(String(id))) throw new UserError('الحساب غير موجود.')
      setSetting(k, id === null ? null : String(id))
    }
  }
  if ('duoKind' in p) {
    if (p['duoKind'] !== 'parallel' && p['duoKind'] !== 'sequential') throw new UserError('قيمة غير صالحة.')
    setSetting('duoKind', p['duoKind'])
  }
  if ('duoRounds' in p) {
    const n = Math.round(Number(p['duoRounds']))
    if (!Number.isFinite(n) || n < 1 || n > 6) throw new UserError('حد الجولات من ١ إلى ٦.')
    setSetting('duoRounds', n)
  }
  if ('teamTalk' in p) {
    if (p['teamTalk'] !== 'all' && p['teamTalk'] !== 'custom') throw new UserError('قيمة غير صالحة.')
    setSetting('teamTalk', p['teamTalk'])
  }
  if ('team' in p && Array.isArray(p['team']) && p['team'].length === 0) setSetting('team', [])
  else if ('team' in p) {
    const problem = teamProblem(p['team'])
    if (problem) throw new UserError(problem)
    const team = (p['team'] as TeamMember[]).map(clean)
    if (team.some((m) => !getProfile(m.profileId))) throw new UserError('الحساب غير موجود.')
    setSetting('team', team)
  }
  if ('globalPrompt' in p) {
    const text = String(p['globalPrompt'] ?? '')
    if (text.length > 20_000) throw new UserError('التعليمات أطول من الحد.')
    setSetting('globalPrompt', text)
  }
  return getSettings()
}

export function profilesWithoutSecrets(): Profile[] {
  return listProfiles()
}
