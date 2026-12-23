import { spawn, type ChildProcess } from 'node:child_process'
import { statSync } from 'node:fs'
import { UserError } from '../errors'
import { folders, workspace } from '../features'
import { locate, shown } from './files'
import { text, visible, type Tool } from './types'

// Git للقراءة بدون سؤال، والطرفية بعد موافقتك على كل أمر، كل مرة.

const WIN = process.platform === 'win32'
const MAX_OUT = 30_000
const live = new Set<ChildProcess>()

/** يوقف البرنامج وكل اللي شغّله. */
export function killTree(child: ChildProcess): void {
  if (child.exitCode !== null || !child.pid) return
  if (WIN) spawn('taskkill', ['/pid', String(child.pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' }).on('error', () => child.kill())
  else child.kill('SIGKILL')
}

export function stopCommands(): void {
  for (const c of live) killTree(c)
}

/** بيئة الأوامر: بدون مفاتيح وكلمات مرور محفوظة في متغيرات الجهاز. */
export function cleanEnv(): NodeJS.ProcessEnv {
  return Object.fromEntries(
    Object.entries(process.env).filter(([k]) => !/(_KEY|APIKEY|TOKEN|SECRET|PASSWORD|PASSWD|CREDENTIAL)/i.test(k) && !/^(ELECTRON_|JISR_)/i.test(k))
  )
}

function exec(file: string, args: string[], cwd: string, signal: AbortSignal, seconds: number, env = cleanEnv()): Promise<{ out: string; code: number | null; late: boolean }> {
  return new Promise((resolve, reject) => {
    const child = spawn(file, args, { cwd, env, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] })
    live.add(child)
    let out = ''
    let cut = 0
    let late = false
    const add = (d: string): void => {
      out += d
      // نبقي أول المخرجات وآخرها: الخطأ غالبًا في الآخر.
      if (out.length > MAX_OUT * 2) {
        cut += out.length - MAX_OUT
        out = out.slice(0, MAX_OUT / 3) + out.slice(-(MAX_OUT * 2) / 3)
      }
    }
    child.stdout.setEncoding('utf8').on('data', add)
    child.stderr.setEncoding('utf8').on('data', add)
    const stop = (): void => killTree(child)
    const timer = setTimeout(() => {
      late = true
      stop()
    }, seconds * 1000)
    signal.addEventListener('abort', stop, { once: true })
    const end = (): void => {
      clearTimeout(timer)
      live.delete(child)
      signal.removeEventListener('abort', stop)
    }
    child.on('error', (e: NodeJS.ErrnoException) => {
      end()
      reject(new UserError(e.code === 'ENOENT' ? `${file} is not installed on this computer.` : `Could not start ${file}.`))
    })
    child.on('close', (code) => {
      end()
      if (out.length > MAX_OUT) {
        cut += out.length - MAX_OUT
        out = out.slice(0, MAX_OUT / 3) + out.slice(-(MAX_OUT * 2) / 3)
      }
      resolve({ out: cut ? `(${cut} characters in the middle were dropped)\n${out}` : out, code, late })
    })
  })
}

/** PowerShell أحيانًا يلفّ رسائل الخطأ في XML رغم طلب النص. نرجّعها نصًا مقروءًا. */
export function plainErrors(out: string): string {
  // العنوان يجي مع أول خطأ والوسوم آخر شي، وبينهم مخرجات عادية.
  return out.replace(/#< CLIXML\s*/g, '').replace(/<Objs Version="1\.1\.0\.1"[\s\S]*?<\/Objs>/g, (xml) =>
    [...xml.matchAll(/<S S="\w+">([\s\S]*?)<\/S>/g)]
      .map((m) => m[1])
      .join('')
      .replace(/_x([0-9A-F]{4})_/g, (_, hex: string) => String.fromCharCode(parseInt(hex, 16)))
      .replace(/&lt;/g, '<')
      .replace(/&gt;/g, '>')
      .replace(/&quot;/g, '"')
      .replace(/&apos;/g, "'")
      .replace(/&amp;/g, '&')
  )
}

function folderOf(raw: unknown): string {
  if (text(raw)) {
    const path = locate(text(raw))
    if (!statSync(path, { throwIfNoEntry: false })?.isDirectory()) throw new UserError('Folder not found.')
    return path
  }
  const all = folders()
  const here = workspace()
  if (here) return locate(here)
  if (all.length === 1) return locate(all[0])
  throw new UserError(all.length ? `Choose a folder: ${all.join(', ')}` : 'No folder is allowed yet. The user can add one in Jisr settings.')
}

// إعدادات المشروع ما تقدر تشغّل برنامجًا ثانيًا أثناء القراءة.
const GIT = ['--no-pager', '-c', 'safe.bareRepository=explicit', '-c', 'core.fsmonitor=false', '-c', 'core.quotepath=false', '-c', 'color.ui=false']
const ONLY = ['--', '.', ':(exclude,glob)**/.env*']

export const terminalTools: Tool[] = [
  {
    name: 'git_info',
    description: 'Read-only Git information about a project in the allowed folders: status, diff (uncommitted changes), log (recent commits), or show (one commit).',
    schema: {
      type: 'object',
      properties: {
        what: { type: 'string', enum: ['status', 'diff', 'log', 'show'] },
        folder: { type: 'string', description: 'Project folder. Not needed when only one folder is allowed.' },
        commit: { type: 'string', description: 'For show: the commit id.' }
      },
      required: ['what']
    },
    detail: (i) => text(i['what']),
    prepare: (i, ctx) => ({
      run: async () => {
        const commit = text(i['commit']) || 'HEAD'
        if (!/^[\w][\w./~^-]{0,100}$/.test(commit)) throw new UserError('Invalid commit id.')
        const args = {
          status: ['status', '--short', '--branch', '--', '.'],
          diff: ['diff', 'HEAD', '--no-ext-diff', '--no-textconv', ...ONLY],
          log: ['log', '-n', '30', '--date=short', '--format=%h %ad %an: %s', '--', '.'],
          show: ['show', '--no-ext-diff', '--no-textconv', commit, ...ONLY]
        }[text(i['what']) as 'status' | 'diff' | 'log' | 'show']
        const r = await exec('git', [...GIT, ...args], folderOf(i['folder']), ctx.signal, 60, { ...cleanEnv(), GIT_OPTIONAL_LOCKS: '0', GIT_TERMINAL_PROMPT: '0' })
        return r.out.trim() || (r.code ? `git exited with code ${r.code}.` : '(nothing)')
      }
    })
  },
  {
    name: 'run_command',
    description:
      `Run a command in a terminal inside an allowed folder. The user may have to approve it first. ` +
      (WIN ? 'The shell is Windows PowerShell 5.1: chain with ";" (no "&&"). ' : 'The shell is /bin/sh. ') +
      'No interactive programs. To open a window or start a server, use Start-Process so the command itself ends.',
    schema: {
      type: 'object',
      properties: {
        command: { type: 'string' },
        folder: { type: 'string', description: 'Where to run. Default: the project folder.' },
        timeout_seconds: { type: 'integer', description: 'Default 120, at most 600.' }
      },
      required: ['command']
    },
    detail: (i) => text(i['command']).split('\n')[0],
    prepare: (i, ctx) => {
      const command = text(i['command']).trim()
      if (!command) throw new UserError('Empty command.')
      if (command.length > 4_000) throw new UserError('The command is too long to review. Write it to a file, or split it.')
      if (visible(command) !== command.replace(/\r/g, '')) throw new UserError('The command contains hidden characters.')
      const cwd = folderOf(i['folder'])
      const seconds = Math.min(600, Math.max(1, Number(i['timeout_seconds'] ?? 120)))
      return {
        consent: 'each',
        grant: { kind: 'command', at: cwd, command },
        preview: `${command}\n\nفي المجلد: ${cwd}`,
        run: async () => {
          const script = `$ProgressPreference='SilentlyContinue'; [Console]::OutputEncoding=[Text.Encoding]::UTF8; $OutputEncoding=[Text.Encoding]::UTF8\n${command}\nif ($null -ne $LASTEXITCODE) { exit $LASTEXITCODE }`
          const r = WIN
            ? await exec('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-OutputFormat', 'Text', '-EncodedCommand', Buffer.from(script, 'utf16le').toString('base64')], cwd, ctx.signal, seconds)
            : await exec('/bin/sh', ['-c', command], cwd, ctx.signal, seconds)
          const end = r.late ? `Stopped after ${seconds} seconds.` : `Exit code: ${r.code ?? 'stopped'}`
          return `${shown(cwd)}\n${end}\n\n${plainErrors(r.out).trim() || '(no output)'}`
        }
      }
    }
  }
]
