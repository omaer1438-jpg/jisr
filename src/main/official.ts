import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process'
import { existsSync, readdirSync, statSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import { UserError } from './errors'
import { BASIC_ENV } from './mcp'
import { getMeta, setMeta } from './repo'
import { killTree } from './tools/terminal'

// البرامج الرسمية (Claude Code و Codex و Antigravity و Muse Code): تنزيلها من الشركة نفسها بضغطة منك، وفحص توقيعها.

const MINUTE = 60_000

export interface Vendor {
  program: string
  company: string
  signer: RegExp
  size: string
}

/** الأساسيات والبروكسي بس: مفاتيحك الثانية على الجهاز (OpenAI و GitHub وغيرها) ما توصل لهم. */
export const basics = (): NodeJS.ProcessEnv =>
  Object.fromEntries(Object.entries(process.env).filter(([k]) => BASIC_ENV.test(k) || /^((https?|all|no)_proxy|ssl_cert_(file|dir)|os|number_of_processors|public|allusersprofile|commonprogramfiles|programw6432|processor_architew6432)$/i.test(k)))

const children = new Set<ChildProcessWithoutNullStreams>()

export function stopInstalls(): void {
  for (const c of children) killTree(c)
}

type Track = (c: ChildProcessWithoutNullStreams) => void

const POWERSHELL = ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command']

/** missing: البرنامج مو على الجهاز. */
function run(file: string, args: string[], env: NodeJS.ProcessEnv, timeout: number, track?: Track): Promise<{ code: number | null; out: string; missing: boolean }> {
  return new Promise((resolve) => {
    const child = spawn(file, args, { env, windowsHide: true, stdio: 'pipe' })
    children.add(child)
    track?.(child)
    let out = ''
    const add = (d: string): void => void (out = (out + d).slice(-20_000))
    child.stdout.setEncoding('utf8').on('data', add)
    child.stderr.setEncoding('utf8').on('data', add)
    child.stdin.on('error', () => undefined)
    child.stdin.end()
    const timer = setTimeout(() => killTree(child), timeout)
    const end = (code: number | null, missing = false): void => {
      clearTimeout(timer)
      children.delete(child)
      resolve({ code, out, missing })
    }
    child.on('close', (code) => end(code))
    child.on('error', (e: NodeJS.ErrnoException) => end(null, e.code === 'ENOENT'))
  })
}

const powershell = (command: string, env: NodeJS.ProcessEnv, timeout: number, track?: Track): ReturnType<typeof run> =>
  run('powershell.exe', [...POWERSHELL, command], env, timeout, track)

/** قبل أول تشغيل لكل نسخة: لازم يكون موقّعًا من الشركة نفسها. */
export async function trusted(v: Vendor, file: string): Promise<void> {
  if (checked(file)) return
  const mark = signedMark(file)
  const { code, out } = await powershell(
    "$s = Get-AuthenticodeSignature -LiteralPath $env:JISR_FILE; Write-Output ($s.Status.ToString() + '|' + $s.SignerCertificate.Subject)",
    { ...basics(), JISR_FILE: file },
    2 * MINUTE
  )
  if (code !== 0) throw new UserError(`ما قدرت أفحص توقيع برنامج ${v.program}. جرّب مرة ثانية.`)
  const [status, subject] = [out.split('|')[0].trim(), out.slice(out.indexOf('|') + 1)]
  if (status !== 'Valid' || !v.signer.test(subject)) {
    throw new UserError(`برنامج ${v.program} على جهازك ما قدرت أتأكد أنه من ${v.company}، فما شغّلته. احذفه وثبّته من جديد.`)
  }
  setMeta(signedKey(file), mark)
}

/** البرنامج اللي ثبّته winget: من مجلد الحزمة نفسه، لأن PATH الجديد ما يوصل لجسر وهو شغال. */
export function wingetFile(id: string, name: RegExp): string | undefined {
  const packages = join(process.env['LOCALAPPDATA'] ?? join(homedir(), 'AppData', 'Local'), 'Microsoft', 'WinGet', 'Packages')
  if (!existsSync(packages)) return undefined
  for (const d of readdirSync(packages)) {
    if (!d.startsWith(`${id}_`)) continue
    const file = readdirSync(join(packages, d)).find((f) => name.test(f))
    if (file) return join(packages, d, file)
  }
  return undefined
}

/** جابه winget (جسر أو أنت): ينفحص توقيعه قبل ما يشتغل. */
export const fromWinget = (file: string): boolean => /[\\/]Microsoft[\\/]WinGet[\\/]/i.test(file)

const signedKey = (file: string): string => `signed:${file}`
const signedMark = (file: string): string => {
  const { mtimeMs, size } = statSync(file)
  return `${mtimeMs}|${size}`
}
/** انفحص هذا الملف بعينه من قبل وطلع سليمًا. */
export const checked = (file: string): boolean => getMeta(signedKey(file)) === signedMark(file)

const sizeOf = (dir: string): number => {
  try {
    return readdirSync(dir, { withFileTypes: true }).reduce((n, f) => n + (f.isFile() ? statSync(join(dir, f.name)).size : 0), 0)
  } catch {
    return 0
  }
}

/** winget ينزّل في مجلد مؤقت باسم الحزمة ورقم نسختها. */
const wingetSize = (id: string): number => {
  const temp = join(tmpdir(), 'WinGet')
  if (!existsSync(temp)) return 0
  return readdirSync(temp).reduce((n, d) => n + (d.startsWith(`${id}.`) ? sizeOf(join(temp, d)) : 0), 0)
}

/** نفس ملف الشركة، وwinget يفحص بصمته. بدون الحزم الجانبية: ما نحتاجها، وتطلب صلاحية المسؤول. */
const WINGET = ['--exact', '--source', 'winget', '--silent', '--skip-dependencies', '--disable-interactivity', '--accept-source-agreements', '--accept-package-agreements']

/** «ما فيه نسخة أحدث» عند winget: 0x8A15002B. */
const NO_UPDATE = 0x8a15002b

/** winget: معرّف الحزمة الرسمية. أو script: أمر مثبّت الشركة كما هو (ما له حزمة)، و from: مجلد تنزيله، عشان تشوف كم نزل. */
export interface Installer {
  winget?: string
  script?: string
  from?: string
  env?: NodeJS.ProcessEnv
  done: () => boolean
}

/** true: خلص المثبّت بدون خطأ. false: عطى خطأ، لكن البرنامج موجود من قبل. */
export async function runInstaller(v: Vendor, o: Installer, say: (text: string) => void, track?: Track): Promise<boolean> {
  const title = `ينزّل ${v.program} من ${v.company} (${v.size})`
  say(`${title}…`)
  const size = (): number => (o.winget ? wingetSize(o.winget) : o.from ? sizeOf(o.from) : 0)
  const before = size()
  const timer = setInterval(() => {
    const mb = Math.round((size() - before) / 1024 / 1024)
    if (mb > 0) say(`${title}. نزل ${mb.toLocaleString('ar-u-nu-arab')} م.ب`)
  }, 2_000)
  try {
    const command = `$ErrorActionPreference='Stop'; $ProgressPreference='SilentlyContinue'; [Net.ServicePointManager]::SecurityProtocol=[Net.SecurityProtocolType]::Tls12; ${o.script}`
    const env = { ...basics(), ...o.env }
    const { code, out, missing } = o.winget
      ? await run('winget.exe', ['install', '--id', o.winget, ...WINGET], env, 30 * MINUTE, track)
      : await powershell(command, env, 30 * MINUTE, track)
    if (!o.done()) {
      if (missing) throw new UserError(`جهازك ما فيه winget، وهو اللي يثبّت ${v.program}. نزّل «App Installer» من متجر Microsoft، ثم جرّب مرة ثانية.`)
      console.error(`[install ${v.program}]`, code, out.slice(-1_000))
      throw new UserError(`ما اكتمل تنزيل ${v.program}. تأكد من الإنترنت والمساحة، ثم جرّب مرة ثانية.`)
    }
    return code === 0 || code === NO_UPDATE
  } finally {
    clearInterval(timer)
  }
}
