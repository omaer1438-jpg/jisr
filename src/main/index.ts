import { app, BrowserWindow, Menu, nativeTheme, session } from 'electron'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { stopAll } from './chat'
import { stopClaudeCode, sweepClaude } from './claudeCode'
import { stopAcp } from './acp'
import { stopCodex } from './codex'
import { closeDatabase, openDatabase } from './db'
import { scanDownloads, watchDownloads } from './importers'
import { registerIpc } from './ipc'
import { language } from './lang'
import { syncGoogleChat } from './accounts'
import { startScheduler, stopScheduler } from './jobs'
import { fastJobs } from './net'
import { removeEmptyThreads } from './library'
import { stopInstalls } from './official'
import { refreshAllUsage, refreshPrograms, refreshStaleUsage } from './plans'
import { getSettings, insertGroup, listGroups, settleInterrupted } from './repo'
import { seedDemo } from './seed'
import { registerSchemes } from './voice'
import { startExtras, stopExtras } from './extras'
import { serveMedia, sweepUploads } from './media'
import { servePreview } from './preview'

// الواجهة لا تتصل بأي عنوان خارجي. الاتصال بالمزوّدين من العملية الرئيسية فقط،
// وعبر قائمة السماح في net.ts.
const devUrl = !app.isPackaged ? process.env['ELECTRON_RENDERER_URL'] : undefined
const indexFile = join(__dirname, '../renderer/index.html')

function blockRendererNetwork(): void {
  const devOrigin = devUrl ? new URL(devUrl).origin : null
  session.defaultSession.webRequest.onBeforeRequest((details, callback) => {
    const url = details.url
    if (url.startsWith('http://') || url.startsWith('https://') || url.startsWith('ws://') || url.startsWith('wss://')) {
      const origin = new URL(url.replace(/^ws/, 'http')).origin
      callback({ cancel: origin !== devOrigin })
      return
    }
    callback({})
  })
}

function createWindow(): void {
  const win = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 1024,
    minHeight: 680,
    show: false,
    title: 'جسر',
    backgroundColor: '#0F1115',
    icon: join(__dirname, '../../resources/icon.png'),
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      nodeIntegration: false,
      additionalArguments: [`--jisr-language=${language}`],
      sandbox: true,
      // ما فيه مدقق إملائي للعربي، وتشغيله ياخذ رام بلا فايدة.
      spellcheck: false
    }
  })

  win.once('ready-to-show', () => win.show())
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  win.webContents.on('will-navigate', (event) => event.preventDefault())

  if (devUrl) {
    win.webContents.on('before-input-event', (_event, input) => {
      if (input.type === 'keyDown' && input.key === 'F12') win.webContents.toggleDevTools()
    })
    win.loadURL(devUrl)
  } else {
    win.loadFile(indexFile)
  }
}

registerSchemes()

if (!app.requestSingleInstanceLock()) {
  app.quit()
} else {
  app.on('second-instance', () => {
    const win = BrowserWindow.getAllWindows()[0]
    if (win) {
      if (win.isMinimized()) win.restore()
      win.focus()
    }
  })

  app.whenReady().then(async () => {
    nativeTheme.themeSource = 'dark'
    Menu.setApplicationMenu(null)
    blockRendererNetwork()

    openDatabase()
    await seedDemo()
    removeEmptyThreads()
    sweepUploads()
    sweepClaude()
    settleInterrupted()
    if (listGroups().length === 0) insertGroup('عام')
    syncGoogleChat()

    registerIpc(devUrl ? `${new URL(devUrl).origin}/` : pathToFileURL(indexFile).href)
    serveMedia()
    servePreview()
    void startExtras()
    createWindow()
    startScheduler(fastJobs ? 300 : 10_000)

    if (getSettings().autoImport) {
      watchDownloads(true)
      // فحص أول بعد ما تفتح النافذة، حتى لا يؤخر التشغيل.
      setTimeout(() => void scanDownloads(), 4_000)
    }

    setTimeout(() => {
      void refreshAllUsage()
      // بعد فتح جسر: كل ما رجعت له، وكل ٣ دقائق وهو قدامك. في الخلفية لا شيء.
      if (fastJobs) return
      setTimeout(() => void refreshPrograms(), 3 * 60_000).unref()
      setInterval(() => void refreshPrograms(), 3_600_000).unref()
      app.on('browser-window-focus', refreshStaleUsage)
      setInterval(() => BrowserWindow.getFocusedWindow() && refreshStaleUsage(), 3 * 60_000).unref()
    }, 2_000)

    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0) createWindow()
    })
  })

  app.on('before-quit', () => {
    stopAll()
    stopClaudeCode()
    stopCodex()
    stopAcp()
    stopInstalls()
    stopExtras()
    stopScheduler()
    watchDownloads(false)
  })

  app.on('will-quit', () => closeDatabase())

  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') app.quit()
  })
}
