import { app, BrowserWindow, dialog, ipcMain, shell, type IpcMainInvokeEvent } from 'electron'
import { homedir } from 'node:os'
import { join } from 'node:path'
import type { Bootstrap, Command, DuoStartInput, NewJobInput, ProfilePatch, Route, Settings, WorkLevel } from '../shared/types'
import { answerApproval, listApprovals } from './approvals'
import { keepZip } from './archives'
import { addModel, addProfile, patchSettings, removeModel, refreshModels, removeProfile, setRoute, updateProfile } from './accounts'
import { anyBusy, cancelResume, edit, isBusy, retry, send, startWaiting, stopThread } from './chat'
import { dropWaiting, waitingIn } from './queue'
import { submitLoginCode } from './claudeCode'
import { isAcp, submitAcpCode } from './acp'
import { codexTools, setCodexApp } from './codexApps'
import { estimate, startDuo, stopDuo } from './duo'
import { UserError } from './errors'
import { emit, toast } from './events'
import { downloadsDir, importAny, scanDownloads, watchDownloads } from './importers'
import { createJob, setJobStatus } from './jobs'
import { discardUpload, mediaPath } from './media'
import {
  createGroup,
  allowGroupFolder,
  createThread,
  mergeThreads,
  moveThread,
  pinThread,
  removeGroup,
  removeThread,
  renameGroup,
  renameThread,
  search,
  setGroupPrompt,
  transcriptOf
} from './library'
import { extras, registerExtras } from './extras'
import { newFolder, setLevel, setNext, setWorkOff, useFolder, usualLevel, workOf } from './work'
import { language, saveLanguage } from './lang'
import { ALLOWED_HOSTS, fastJobs, GOOGLE_HOST, googleOpen, META_HOST, metaOpen } from './net'
import { officeText } from './office'
import { refreshPlanUsage, planReady, signInPlan, cancelPlanSignIn, linking } from './plans'
import { outputs, saveOutput, saveProject } from './outputs'
import { cancelVoiceDownload, downloadVoice, sayVoice, setupVoice, voiceStatus } from './voice'
import { stopEngine } from './voiceHost'
import { connectServer, installPlugin, planTools, searchStore, setPlugin } from './plugins'
import {
  deleteJob,
  getJobRow,
  getSettings,
  getThread,
  listCommands,
  inboxCount,
  listGroups,
  listPinned,
  listJobs,
  listMessages,
  listProfiles,
  listRoutes,
  listRuns,
  listThreads,
  removeCommand,
  setCommand,
  swapDefaults
} from './repo'

type Result = { ok: true; data: unknown } | { ok: false; error: string }

let trustedPrefix = ''

/** الطلبات مقبولة من صفحة جسر فقط. */
function trusted(event: IpcMainInvokeEvent): boolean {
  const url = event.senderFrame?.url ?? ''
  return trustedPrefix !== '' && url.startsWith(trustedPrefix)
}

function handle(channel: string, fn: (...args: never[]) => unknown): void {
  ipcMain.handle(channel, async (event, ...args: unknown[]): Promise<Result> => {
    if (!trusted(event)) return { ok: false, error: 'طلب غير مسموح.' }
    try {
      return { ok: true, data: await (fn as (...a: unknown[]) => unknown)(...args) }
    } catch (e) {
      if (e instanceof UserError) return { ok: false, error: e.message }
      console.error(`[ipc ${channel}]`, e)
      return { ok: false, error: 'حدث خطأ غير متوقع.' }
    }
  })
}

const str = (v: unknown): string => (typeof v === 'string' ? v : '')

function hosts(): string[] {
  const providers = new Set(listProfiles().filter((p) => p.kind === 'api').map((p) => p.provider))
  const used = ALLOWED_HOSTS.filter((h) => (h === 'api.anthropic.com' ? providers.has('anthropic') : providers.has('openai')))
  // نفس اللي يسمح به جدار جسر: تشوف كل اتصال يصير فعلًا.
  return [...used, ...(googleOpen() ? [GOOGLE_HOST] : []), ...(metaOpen() ? [META_HOST] : [])]
}

function bootstrap(): Bootstrap {
  return {
    profiles: listProfiles(),
    groups: listGroups(),
    settings: getSettings(),
    routes: listRoutes(),
    commands: listCommands(),
    jobs: listJobs(),
    hosts: hosts(),
    downloads: downloadsDir(),
    pluginsDir: join(homedir(), 'Jisr', 'plugins'),
    extras: extras()
  }
}

const COMMAND_NAME = /^[^\s/]{1,40}$/

export function registerIpc(rendererPrefix: string): void {
  trustedPrefix = rendererPrefix
  setupVoice((url) => url.startsWith(rendererPrefix))
  const win = () => BrowserWindow.getAllWindows()[0]

  handle('bootstrap', () => bootstrap())
  registerExtras(handle)

  handle('profiles:list', () => listProfiles())
  handle('profiles:add', async (input: never) => {
    const p = await addProfile(input)
    emit({ type: 'profiles' })
    return p
  })
  handle('profiles:update', (id: never, patch: never) => updateProfile(str(id), (patch ?? {}) as ProfilePatch))
  handle('profiles:remove', async (id: never) => {
    await removeProfile(str(id))
    emit({ type: 'jobs' })
  })
  handle('profiles:refreshModels', (id: never) => refreshModels(str(id)))
  handle('profiles:addModel', (id: never, version: never) => {
    const model = addModel(str(id), str(version))
    emit({ type: 'profiles' })
    return model
  })
  handle('profiles:removeModel', (id: never, model: never) => {
    removeModel(str(id), str(model))
    emit({ type: 'profiles' })
  })

  handle('plans:signIn', (input: never) => {
    const i = (input ?? {}) as Record<string, unknown>
    const provider = str(i['provider'])
    return signInPlan({
      provider: provider === 'openai' || isAcp(provider) ? provider : 'anthropic',
      name: str(i['name']),
      id: str(i['id']) || undefined,
      install: i['install'] === true,
      own: i['own'] === true
    })
  })
  handle('plans:ready', (provider: never) => planReady(isAcp(str(provider)) || str(provider) === 'openai' ? provider : 'anthropic'))
  handle('plans:submitCode', (code: never) => {
    const c = str(code).trim()
    if (!c || c.length > 2_000 || /\s/.test(c)) throw new UserError('الصق الرمز كما هو من صفحة الدخول.')
    if (!submitAcpCode(c)) submitLoginCode(c)
  })
  handle('plans:cancel', () => {
    cancelPlanSignIn()
  })
  handle('plans:refreshUsage', async (id: never) => {
    const p = listProfiles().find((x) => x.id === str(id))
    if (p?.kind === 'plan' && !(await refreshPlanUsage(p.id))) throw new UserError('ما قدرت أقرأ الاستخدام الآن. الرقم اللي قدامك من آخر قراءة.')
  })

  const gpt = (id: string): boolean => listProfiles().find((x) => x.id === id)?.provider === 'openai'
  handle('plugins:list', (id: never) => (gpt(str(id)) ? codexTools(str(id)) : planTools(str(id))))
  handle('plugins:search', (id: never, q: never) => searchStore(str(id), str(q).slice(0, 80)))
  handle('plugins:install', (id: never, plugin: never) => installPlugin(str(id), str(plugin)))
  handle('plugins:set', (id: never, plugin: never, action: never) => {
    if (action !== 'enable' && action !== 'disable' && action !== 'uninstall') throw new UserError('طلب غير معروف.')
    if (gpt(str(id))) {
      if (action === 'uninstall') throw new UserError('احذفها من ChatGPT نفسه.')
      return setCodexApp(str(id), str(plugin), action === 'enable')
    }
    return setPlugin(str(id), str(plugin), action)
  })
  handle('plugins:connect', (id: never, server: never) => connectServer(str(id), str(server)))
  handle('voice:status', () => voiceStatus())
  handle('voice:download', () => downloadVoice())
  handle('voice:cancel', () => cancelVoiceDownload())
  handle('voice:say', (m: never) => sayVoice(m))
  handle('voice:rest', () => stopEngine())
  handle('approvals:list', () => listApprovals())
  handle('approvals:answer', (id: never, answer: never) => {
    answerApproval(str(id), answer === 'always' || answer === 'once' || answer === 'full' ? answer : 'deny')
  })

  handle('groups:list', () => listGroups())
  handle('groups:create', (name: never) => createGroup(name))
  handle('groups:rename', (id: never, name: never) => renameGroup(str(id), name))
  handle('groups:remove', (id: never) => {
    removeGroup(str(id))
    emit({ type: 'jobs' })
  })
  handle('groups:setPrompt', (id: never, prompt: never) => setGroupPrompt(str(id), prompt))
  handle('groups:inbox', () => inboxCount())
  handle('groups:allowFolder', (id: never) => {
    allowGroupFolder(str(id))
    emit({ type: 'extras', extras: extras() })
  })

  handle('threads:list', (groupId: never, offset: never, limit: never) =>
    listThreads(str(groupId), Math.max(0, Number(offset) || 0), Math.min(200, Math.max(1, Number(limit) || 50)))
  )
  handle('threads:get', (id: never) => {
    const thread = getThread(str(id))
    if (!thread) throw new UserError('المحادثة غير موجودة.')
    return { thread, messages: listMessages(thread.id), runs: listRuns(thread.id), busy: isBusy(thread.id), work: workOf(thread.id), waiting: waitingIn(thread.id) }
  })
  handle('work:folder', async (id: never, name: never) => {
    if (typeof name === 'string') newFolder(str(id), name)
    else {
      const w = win()
      const opts = { title: 'اختر مجلد مشروعك', properties: ['openDirectory' as const, 'createDirectory' as const] }
      const res = w ? await dialog.showOpenDialog(w, opts) : await dialog.showOpenDialog(opts)
      if (res.canceled || !res.filePaths[0]) return null
      useFolder(str(id), res.filePaths[0])
    }
    return workOf(str(id))
  })
  handle('work:level', (id: never, level: never, usual: never) => {
    setLevel(str(id), str(level) as WorkLevel, usual === true)
    return workOf(str(id))
  })
  handle('work:usual', () => usualLevel())
  handle('work:off', (id: never, off: never) => {
    setWorkOff(str(id), off === true)
    return workOf(str(id))
  })
  handle('work:next', (id: never, profileId: never) => {
    setNext(str(id), str(profileId) || null)
    return workOf(str(id))
  })
  handle('work:files', (id: never) => outputs(str(id)))
  handle('work:save', (id: never, name: never) => (name === undefined ? saveProject(str(id)) : saveOutput(str(id), str(name))))
  handle('work:open', async (id: never) => {
    const { folder, ready } = workOf(str(id))
    if (!folder || !ready) throw new UserError('المجلد ما انعمل للحين. ينعمل أول ما يبدأ حساب يبني.')
    const problem = await shell.openPath(folder)
    if (problem) throw new UserError('ما انفتح المجلد.')
  })
  handle('threads:create', (groupId: never) => createThread(str(groupId)))
  handle('threads:rename', (id: never, title: never) => renameThread(str(id), title))
  handle('threads:remove', (id: never) => {
    removeThread(str(id))
    emit({ type: 'jobs' })
  })
  handle('threads:merge', (ids: never) => mergeThreads(ids))
  handle('threads:search', (q: never) => search(q))
  handle('threads:transcript', (id: never) => transcriptOf(str(id)))
  handle('threads:pinned', () => listPinned())
  handle('threads:pin', (id: never, on: never) => pinThread(str(id), on === true))
  handle('threads:move', (id: never, groupId: never) => moveThread(str(id), str(groupId)))

  handle('chat:send', (input: never) => {
    const i = (input ?? {}) as Record<string, unknown>
    send({ threadId: str(i['threadId']), text: str(i['text']), before: str(i['before']), profileId: str(i['profileId']) })
  })
  handle('chat:retry', (input: never) => {
    const i = (input ?? {}) as Record<string, unknown>
    retry({ threadId: str(i['threadId']), profileId: str(i['profileId']), replace: str(i['replace']) || undefined })
  })
  handle('chat:edit', (input: never) => {
    const i = (input ?? {}) as Record<string, unknown>
    edit({ id: str(i['id']), text: str(i['text']), before: str(i['before']), profileId: str(i['profileId']) })
  })
  handle('chat:stop', (threadId: never) => stopThread(str(threadId)))
  handle('chat:unsend', (threadId: never, id: never) => {
    const w = dropWaiting(str(threadId), str(id))
    return w && { text: w.text, before: w.before }
  })
  handle('chat:sendWaiting', (threadId: never) => void startWaiting(str(threadId)))

  handle('duo:start', (input: never) => startDuo((input ?? {}) as DuoStartInput))
  handle('duo:stop', (threadId: never) => stopDuo(str(threadId)))
  handle('duo:estimate', (input: never) => {
    const i = (input ?? {}) as Record<string, unknown>
    const members = Array.isArray(i['members']) ? (i['members'] as unknown[]).slice(0, 8).map((m) => ({ reviews: !!(m as Record<string, unknown>)?.['reviews'] })) : []
    return estimate({ threadId: str(i['threadId']), text: str(i['text']), members, rounds: Number(i['rounds']), kind: i['kind'] === 'parallel' ? 'parallel' : 'sequential' })
  })

  handle('settings:set', (patch: never) => {
    const before = getSettings()
    const after = patchSettings((patch ?? {}) as Partial<Settings>)
    if (before.autoImport !== after.autoImport) {
      watchDownloads(after.autoImport)
      if (after.autoImport) void scanDownloads()
    }
    return after
  })
  handle('routes:set', (route: never) => {
    setRoute((route ?? {}) as Route)
    return listRoutes()
  })
  handle('commands:set', (command: never) => {
    const c = (command ?? {}) as Command
    const name = str(c.name).trim().replace(/^\//, '')
    if (!COMMAND_NAME.test(name)) throw new UserError('اسم الأمر كلمة واحدة بدون مسافات، حتى ٤٠ حرفًا.')
    const content = str(c.content).trim()
    if (!content) throw new UserError('اكتب ماذا يفعل الأمر.')
    if (content.length > 20_000) throw new UserError('نص الأمر أطول من الحد.')
    setCommand(name, content)
    return listCommands()
  })
  handle('commands:remove', (name: never) => {
    removeCommand(str(name))
    return listCommands()
  })

  handle('jobs:list', () => listJobs())
  handle('jobs:create', (input: never) => {
    createJob((input ?? {}) as NewJobInput)
    return listJobs()
  })
  handle('jobs:setStatus', (id: never, status: never) => {
    setJobStatus(str(id), status === 'paused' ? 'paused' : 'active')
    return listJobs()
  })
  handle('jobs:remove', (id: never) => {
    const job = getJobRow(str(id))
    // إلغاء «التكملة»: بطاقة الانتظار في المحادثة تتحول لسجل عادي.
    if (job?.kind === 'resume' && job.threadId) cancelResume(job.threadId)
    deleteJob(str(id))
    return listJobs()
  })

  handle('imports:pickFile', async () => {
    const w = win()
    const opts = {
      title: 'اختر ملف التصدير من Claude أو ChatGPT',
      defaultPath: downloadsDir(),
      properties: ['openFile' as const],
      filters: [{ name: 'تصدير المحادثات', extensions: ['zip', 'json'] }]
    }
    const res = w ? await dialog.showOpenDialog(w, opts) : await dialog.showOpenDialog(opts)
    if (res.canceled || !res.filePaths[0]) return null
    const { results, text } = await importAny(res.filePaths[0])
    toast(text)
    return results
  })
  handle('imports:scanDownloads', () => scanDownloads())

  handle('files:office', (bytes: never) => officeText(bytes))
  handle('files:zip', (from: never) => {
    const f = (from ?? {}) as Record<string, unknown>
    return keepZip({ name: str(f['name']).slice(0, 200) || 'ملف.zip', ...(typeof f['path'] === 'string' ? { path: f['path'] } : { bytes: f['bytes'] as Uint8Array }) })
  })
  handle('files:importZip', async (file: never) => {
    toast((await importAny(mediaPath(str(file)))).text)
    await discardUpload(str(file))
  })

  handle('version', () => app.getVersion())
  handle('language:set', (to: never) => {
    if (to !== 'ar' && to !== 'en') throw new UserError('طلب غير معروف.')
    if (to === language) return
    if (anyBusy()) throw new UserError('فيه رد شغال. انتظره أو أوقفه، ثم غيّر اللغة.')
    if (linking()) throw new UserError('فيه حساب ينربط الآن. كمّله أو ألغه، ثم غيّر اللغة.')
    swapDefaults(to)
    saveLanguage(to)
    // الاختبارات تقفل وتفتح بنفسها.
    if (app.isPackaged || !fastJobs) app.relaunch()
    setTimeout(() => app.quit(), 100)
  })

  handle('openExternal', async (url: never) => {
    let u: URL
    try {
      u = new URL(str(url))
    } catch {
      throw new UserError('رابط غير صالح.')
    }
    if (u.protocol !== 'https:' && u.protocol !== 'http:') throw new UserError('يُفتح في المتصفح روابط الويب فقط.')
    await shell.openExternal(u.href)
  })
}
