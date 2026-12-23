import { AsyncLocalStorage } from 'node:async_hooks'
import { existsSync, realpathSync, statSync } from 'node:fs'
import { homedir } from 'node:os'
import { join, parse, relative, sep, isAbsolute } from 'node:path'
import { app } from 'electron'
import type { FeatureKey } from '../shared/types'
import { UserError } from './errors'
import { getMeta, listProfiles, setMeta } from './repo'
import { hasKey } from './vault'

// مفاتيح تشغيل إضافات جسر، والمجلدات المسموحة.

export const FEATURES: FeatureKey[] = ['files', 'terminal', 'images', 'video', 'preview', 'bridge', 'obsidian']

function read<T>(key: string, fallback: T): T {
  try {
    return (JSON.parse(getMeta(key) ?? 'null') as T) ?? fallback
  } catch {
    return fallback
  }
}

export function features(): Record<FeatureKey, boolean> {
  const saved = read<Partial<Record<FeatureKey, boolean>>>('features', {})
  return Object.fromEntries(FEATURES.map((k) => [k, saved[k] !== false])) as Record<FeatureKey, boolean>
}

export function setFeature(key: FeatureKey, on: boolean): void {
  setMeta('features', JSON.stringify({ ...features(), [key]: on }))
}

/** داخل المجلد، أو هو نفسه. */
export function inside(root: string, path: string): boolean {
  const r = relative(root, path)
  return r === '' || (!isAbsolute(r) && r.split(sep)[0] !== '..')
}

/** ما يوصلها أي نموذج حتى لو سمحت بمجلد فوقها: بيانات جسر، وتسجيلات الدخول، ومجلد الإضافات (اللي فيه يشتغل كبرنامج). */
export const offLimits = (path: string): boolean => closed().some((d) => inside(d, path))

let cache: { at: number; list: string[] } | null = null
function closed(): string[] {
  // البحث يسأل عن آلاف الملفات، فما نعيد قراءة القرص مع كل ملف.
  if (cache && Date.now() - cache.at < 5_000) return cache.list
  const home = homedir()
  const list = [app.getPath('userData'), pluginsDir(), claudeDir(), ...['.ssh', '.claude', '.codex', '.aws', '.gnupg', '.azure', '.kube'].map((d) => join(home, d))].map((d) =>
    existsSync(d) ? realpathSync.native(d) : d
  )
  cache = { at: Date.now(), list }
  return list
}

export const pluginsDir = (): string => join(homedir(), 'Jisr', 'plugins')
/** مكتبتك من Claude. تنقرأ بأداتها فقط، وما يعدّلها أي نموذج. */
export const claudeDir = (): string => join(homedir(), 'Jisr', 'claude')

/** المجلدات المسموحة الموجودة الآن. */
export const folders = (): string[] => {
  const here = workspace()
  const list = read<string[]>('folders', []).filter((f) => existsSync(f))
  return here && existsSync(here) ? [here, ...list.filter((f) => f !== here)] : list
}

const current = new AsyncLocalStorage<string>()
/** مجلد شغل المحادثة اللي تشتغل أدواتها الآن. هو الأول بين المجلدات المسموحة. */
export const workspace = (): string | null => current.getStore() ?? null
export const inWorkspace = <T>(folder: string | null, use: () => T): T => (folder ? current.run(folder, use) : use())

/** مجلد يصلح نفتحه للحسابات؟ يرجع مساره الحقيقي. */
export function checkFolder(path: string): string {
  if (!statSync(path).isDirectory()) throw new UserError('اختر مجلدًا.')
  const real = realpathSync.native(path)
  if (real === parse(real).root) throw new UserError('هذا القرص كامل. اختر مجلدًا داخله.')
  if (inside(real, realpathSync.native(homedir()))) throw new UserError('هذا المجلد فيه كل ملفاتك الشخصية. اختر مجلد المشروع نفسه.')
  if (offLimits(real)) throw new UserError('هذا المجلد فيه بيانات دخول أو بيانات جسر، فما ينفتح لأي حساب.')
  return real
}

export function addFolder(path: string): void {
  const real = checkFolder(path)
  if (!folders().includes(real)) setMeta('folders', JSON.stringify([...folders(), real]))
}

export function removeFolder(path: string): void {
  setMeta('folders', JSON.stringify(read<string[]>('folders', []).filter((f) => f !== path)))
}

/** حساب الصور: أول حساب ChatGPT بمفتاح. */
export const imageProfile = () => listProfiles().find((p) => p.provider === 'openai' && p.kind === 'api' && p.hasKey) ?? null

/** مفتاح Google محفوظ في الخزنة باسم ثابت، لأنه مو حساب محادثة. */
export const VIDEO_KEY = '00000000-0000-4000-a000-000000676f6f'
export const videoReady = (): boolean => features().video && hasKey(VIDEO_KEY)
