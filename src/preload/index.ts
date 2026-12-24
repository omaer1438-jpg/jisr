import { contextBridge, ipcRenderer, webUtils, type IpcRendererEvent } from 'electron'
import type { JisrApi, JisrEvent } from '../shared/types'

// الجسر الوحيد بين الواجهة والعملية الرئيسية. لا يمر منه أي مفتاح API للواجهة:
// المفتاح يُرسل مرة واحدة عند إضافة الحساب، ويُحفظ مشفّرًا في العملية الرئيسية.

// اللغة لازم تنعرف قبل ما تتحمّل الواجهة، فتجي مع التشغيل.
const language = process.argv.includes('--jisr-language=en') ? 'en' : 'ar'

type Result = { ok: true; data: unknown } | { ok: false; error: string }

async function call<T>(channel: string, ...args: unknown[]): Promise<T> {
  const res = (await ipcRenderer.invoke(channel, ...args)) as Result
  if (!res.ok) throw new Error(res.error)
  return res.data as T
}

const api: JisrApi = {
  platform: process.platform,
  language,
  setLanguage: (to) => call('language:set', to),
  bootstrap: () => call('bootstrap'),
  profiles: {
    list: () => call('profiles:list'),
    add: (input) => call('profiles:add', input),
    update: (id, patch) => call('profiles:update', id, patch),
    remove: (id) => call('profiles:remove', id),
    refreshModels: (id) => call('profiles:refreshModels', id),
    addModel: (id, version) => call('profiles:addModel', id, version),
    removeModel: (id, model) => call('profiles:removeModel', id, model)
  },
  plans: {
    signIn: (input) => call('plans:signIn', input),
    ready: (provider) => call('plans:ready', provider),
    submitCode: (code) => call('plans:submitCode', code),
    cancel: () => call('plans:cancel'),
    refreshUsage: (id) => call('plans:refreshUsage', id)
  },
  plugins: {
    list: (id) => call('plugins:list', id),
    search: (id, query) => call('plugins:search', id, query),
    install: (id, plugin) => call('plugins:install', id, plugin),
    set: (id, plugin, action) => call('plugins:set', id, plugin, action),
    connect: (id, server) => call('plugins:connect', id, server)
  },
  voice: {
    status: () => call('voice:status'),
    download: () => call('voice:download'),
    cancel: () => call('voice:cancel'),
    say: (m) => call('voice:say', m),
    rest: () => call('voice:rest')
  },
  extras: {
    get: () => call('extras:get'),
    set: (key, on) => call('extras:set', key, on),
    addFolder: () => call('extras:addFolder'),
    removeFolder: (path) => call('extras:removeFolder', path),
    setVideoKey: (key) => call('extras:setVideoKey', key),
    setPlugin: (id, on) => call('extras:setPlugin', id, on),
    openPluginsFolder: () => call('extras:openPluginsFolder'),
    claudeScan: (from) => call('extras:claudeScan', from),
    claudeAdd: (parts) => call('extras:claudeAdd', parts),
    claudeCancel: () => call('extras:claudeCancel'),
    setPack: (id, on) => call('extras:setPack', id, on),
    removePack: (id) => call('extras:removePack', id),
    copyBridge: () => call('extras:copyBridge'),
    linkBridge: () => call('extras:linkBridge'),
    renewBridge: () => call('extras:renewBridge')
  },
  media: {
    save: (name) => call('media:save', name),
    keep: (bytes) => call('media:keep', bytes),
    discard: (name) => call('media:discard', name)
  },
  preview: {
    open: (code) => call('preview:open', code),
    save: (code, type) => call('preview:save', code, type)
  },
  approvals: {
    list: () => call('approvals:list'),
    answer: (id, answer) => call('approvals:answer', id, answer)
  },
  groups: {
    list: () => call('groups:list'),
    create: (name) => call('groups:create', name),
    rename: (id, name) => call('groups:rename', id, name),
    remove: (id) => call('groups:remove', id),
    setPrompt: (id, prompt) => call('groups:setPrompt', id, prompt),
    inbox: () => call('groups:inbox'),
    allowFolder: (id) => call('groups:allowFolder', id)
  },
  work: {
    folder: (threadId, name) => call('work:folder', threadId, name),
    level: (threadId, level, usual) => call('work:level', threadId, level, usual),
    usual: () => call('work:usual'),
    off: (threadId, off) => call('work:off', threadId, off),
    next: (threadId, profileId) => call('work:next', threadId, profileId),
    files: (threadId) => call('work:files', threadId),
    save: (threadId, name) => call('work:save', threadId, name),
    open: (threadId) => call('work:open', threadId)
  },
  threads: {
    list: (groupId, offset, limit) => call('threads:list', groupId, offset, limit),
    get: (id) => call('threads:get', id),
    create: (groupId) => call('threads:create', groupId),
    rename: (id, title) => call('threads:rename', id, title),
    remove: (id) => call('threads:remove', id),
    merge: (ids) => call('threads:merge', ids),
    search: (query) => call('threads:search', query),
    transcript: (id) => call('threads:transcript', id),
    pinned: () => call('threads:pinned'),
    pin: (id, on) => call('threads:pin', id, on),
    move: (id, groupId) => call('threads:move', id, groupId)
  },
  chat: {
    send: (input) => call('chat:send', input),
    retry: (input) => call('chat:retry', input),
    edit: (input) => call('chat:edit', input),
    stop: (threadId) => call('chat:stop', threadId),
    unsend: (threadId, id) => call('chat:unsend', threadId, id),
    sendWaiting: (threadId) => call('chat:sendWaiting', threadId)
  },
  duo: {
    start: (input) => call('duo:start', input),
    stop: (threadId) => call('duo:stop', threadId),
    estimate: (input) => call('duo:estimate', input)
  },
  settings: {
    set: (patch) => call('settings:set', patch)
  },
  routes: {
    set: (route) => call('routes:set', route)
  },
  commands: {
    set: (command) => call('commands:set', command),
    remove: (name) => call('commands:remove', name)
  },
  jobs: {
    list: () => call('jobs:list'),
    create: (input) => call('jobs:create', input),
    setStatus: (id, status) => call('jobs:setStatus', id, status),
    remove: (id) => call('jobs:remove', id)
  },
  imports: {
    pickFile: () => call('imports:pickFile'),
    scanDownloads: () => call('imports:scanDownloads')
  },
  files: {
    office: (bytes) => call('files:office', bytes),
    zip: async (file) => {
      // المسار يكفي ويوفّر الذاكرة. ملف بدون مسار (منسوخ من برنامج) ننقل بايتاته.
      const path = webUtils.getPathForFile(file)
      if (path) return call('files:zip', { name: file.name, path })
      if (file.size > 200 * 1024 * 1024) throw new Error(language === 'en' ? 'The ZIP is large. Save it on your PC and drag it from there.' : 'الملف المضغوط كبير. احفظه على جهازك واسحبه من هناك.')
      return call('files:zip', { name: file.name, bytes: new Uint8Array(await file.arrayBuffer()) })
    },
    importZip: (file) => call('files:importZip', file)
  },
  version: () => call('version'),
  openExternal: (url) => call('openExternal', url),
  onEvent: (listener) => {
    const wrapped = (_e: IpcRendererEvent, event: JisrEvent) => listener(event)
    ipcRenderer.on('jisr:event', wrapped)
    return () => {
      ipcRenderer.removeListener('jisr:event', wrapped)
    }
  }
}

contextBridge.exposeInMainWorld('jisr', api)
