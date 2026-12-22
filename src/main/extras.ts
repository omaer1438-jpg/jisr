import { existsSync } from 'node:fs'
import { BrowserWindow, dialog, shell } from 'electron'
import type { ClaudePart, Extras, FeatureKey } from '../shared/types'
import { forgetLibrary, listPacks, removePack, setPack } from './claudeLibrary'
import { addClaude, cancelClaude, claudeHome, scanClaude } from './claudePack'
import { bridgeState, copyBridgeCommand, linkClaudeCode, linkState, renewBridge, startBridge, stopBridge } from './bridge'
import { UserError } from './errors'
import { emit } from './events'
import { addFolder, features, FEATURES, folders, imageProfile, removeFolder, setFeature, VIDEO_KEY } from './features'
import { discardUpload, keepUpload, saveMediaAs } from './media'
import { allowGoogle } from './net'
import { listOwn, makePluginsDir, setOwn, stopOwn } from './ownPlugins'
import { openPreview, savePreviewAs } from './preview'
import { vaultPath } from './tools/obsidian'
import { stopCommands } from './tools/terminal'
import { checkVideoKey, stopVideos } from './tools/video'
import { hasKey, removeKey, saveKey } from './vault'

// شاشة «الإضافات»: حالة إضافات جسر وتغييرها.

export function extras(): Extras {
  const { plugins, broken } = listOwn()
  return { on: features(), folders: folders(), imageAccount: imageProfile()?.name ?? null, videoKey: hasKey(VIDEO_KEY), bridge: { ...bridgeState(), linked: linkState() }, plugins, broken, packs: listPacks(), claudeHere: existsSync(claudeHome()), vault: vaultPath() }
}

const syncGoogle = (): void => allowGoogle(features().video && hasKey(VIDEO_KEY))

export async function startExtras(): Promise<void> {
  syncGoogle()
  await startBridge()
  emit({ type: 'extras', extras: extras() })
}

export function stopExtras(): void {
  cancelClaude()
  stopBridge()
  stopVideos()
  stopOwn()
  stopCommands()
}

type Handle = (channel: string, fn: (...args: never[]) => unknown) => void

export function registerExtras(handle: Handle): void {
  const win = (): BrowserWindow => BrowserWindow.getAllWindows()[0]
  const str = (v: unknown): string => (typeof v === 'string' ? v : '')

  handle('extras:get', () => {
    forgetLibrary()
    return extras()
  })
  handle('extras:claudeScan', (from: never) => scanClaude(from === 'file' || from === 'folder' ? from : 'here', win()))
  handle('extras:claudeAdd', async (parts: never) => ({ lines: await addClaude(Array.isArray(parts) ? (parts as ClaudePart[]) : []), extras: extras() }))
  handle('extras:claudeCancel', () => cancelClaude())
  handle('extras:setPack', (id: never, on: never) => {
    setPack(str(id), on === true)
    return extras()
  })
  handle('extras:removePack', (id: never) => {
    removePack(str(id))
    return extras()
  })
  handle('extras:set', async (key: never, on: never) => {
    if (!FEATURES.includes(key as FeatureKey)) throw new UserError('طلب غير معروف.')
    setFeature(key as FeatureKey, on === true)
    if (key === 'video') syncGoogle()
    if (key === 'bridge') {
      if (on) await startBridge()
      else stopBridge()
    }
    return extras()
  })
  handle('extras:addFolder', async () => {
    const res = await dialog.showOpenDialog(win(), { title: 'اختر مجلدًا تسمح لحساباتك تشتغل فيه', properties: ['openDirectory'] })
    if (!res.canceled && res.filePaths[0]) addFolder(res.filePaths[0])
    return extras()
  })
  handle('extras:removeFolder', (path: never) => {
    removeFolder(str(path))
    return extras()
  })
  handle('extras:setVideoKey', async (raw: never) => {
    const key = str(raw).trim()
    if (!key) removeKey(VIDEO_KEY)
    else {
      if (!/^[\x21-\x7e]{20,200}$/.test(key)) throw new UserError('هذا ما يشبه مفتاح Google. انسخه كامل من aistudio.google.com.')
      allowGoogle(true)
      try {
        await checkVideoKey(key)
        await saveKey(VIDEO_KEY, key)
      } finally {
        syncGoogle()
      }
    }
    syncGoogle()
    return extras()
  })
  handle('extras:setPlugin', async (id: never, on: never) => {
    await setOwn(str(id), on === true)
    return extras()
  })
  handle('extras:openPluginsFolder', async () => {
    const failed = await shell.openPath(makePluginsDir())
    if (failed) throw new UserError('ما انفتح المجلد.')
  })
  handle('extras:copyBridge', async () => {
    await copyBridgeCommand()
    return extras()
  })
  handle('extras:linkBridge', async () => {
    await linkClaudeCode()
    return extras()
  })
  handle('extras:renewBridge', async () => {
    await renewBridge()
    emit({ type: 'extras', extras: extras() })
  })
  handle('media:save', (name: never) => saveMediaAs(win(), str(name)))
  handle('media:keep', (bytes: never) => keepUpload(bytes))
  handle('media:discard', (name: never) => discardUpload(str(name)))
  handle('preview:open', (code: never) => openPreview(code))
  handle('preview:save', (code: never, type: never) => savePreviewAs(win(), code, type === 'svg' ? 'svg' : 'html'))
}
