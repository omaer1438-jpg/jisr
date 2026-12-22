import { app } from 'electron'
import { execFile } from 'node:child_process'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import type { GithubStatus } from '../shared/types'
import { UserError } from './errors'
import { cleanEnv } from './tools/terminal'

// كود جسر نفسه في مستودعك الخاص على GitHub. ما يرفع إلا بضغطتك، وما يرفع لمستودع عام أبدًا.
// محادثاتك ومفاتيحك مو في مجلد الكود أصلًا. تسجيل الدخول عند git و gh، وجسر ما يشوفه.

const test = (name: string): string | undefined => (app.isPackaged ? undefined : process.env[name])
const root = (): string => test('JISR_TEST_REPO') || app.getAppPath()

function run(file: string, args: string[], env: NodeJS.ProcessEnv = {}): Promise<string> {
  return new Promise((resolve, reject) => {
    execFile(file, args, { cwd: root(), env: { ...cleanEnv(), GIT_TERMINAL_PROMPT: '0', ...env }, windowsHide: true, timeout: 180_000, maxBuffer: 20 * 1024 * 1024 }, (err, out) => (err ? reject(err) : resolve(out.trim())))
  })
}
const git = (...args: string[]): Promise<string> => run('git', ['-c', 'core.fsmonitor=false', ...args])
const gh = (...args: string[]): Promise<string> => {
  const fake = test('JISR_TEST_GH')
  return fake ? run(process.execPath, [fake, ...args], { ELECTRON_RUN_AS_NODE: '1' }) : run('gh', args)
}

export async function githubStatus(): Promise<GithubStatus | null> {
  // مجلد جسر نفسه لازم يكون المستودع، مو مجلد فوقه.
  if (!existsSync(join(root(), '.git'))) return null
  try {
    // عنوان واحد على github.com بالضبط: git يرفع لكل العناوين المكتوبة، ونحن نتأكد من واحد.
    const url = await git('config', '--get-all', 'remote.origin.url')
    const elsewhere = await git('config', '--get-all', 'remote.origin.pushurl').catch(() => '')
    const repo = /^(?:https:\/\/(?:[^@/\s]+@)?|ssh:\/\/git@|git@)github\.com[/:]([\w.-]+\/[\w.-]+?)(?:\.git)?$/.exec(url)?.[1]
    if (!repo || elsewhere) return null
    const [changed, waiting, last] = await Promise.all([
      git('status', '--porcelain'),
      git('rev-list', '--count', '@{upstream}..HEAD').catch(() => '1'),
      git('log', '-1', '--format=%ct|%s', '@{upstream}').catch(() => '')
    ])
    const [at, ...title] = last.split('|')
    return { repo, changed: changed ? changed.split('\n').length : 0, waiting: Number(waiting) || 0, last: at ? { at: Number(at) * 1000, title: title.join('|') } : null }
  } catch {
    return null
  }
}

let pushing: Promise<GithubStatus> | null = null

export function githubPush(): Promise<GithubStatus> {
  pushing ??= push().finally(() => (pushing = null))
  return pushing
}

async function push(): Promise<GithubStatus> {
  const s = await githubStatus()
  if (!s) throw new UserError('ما فيه مستودع GitHub مربوط بمجلد جسر.')
  const visibility = await gh('repo', 'view', s.repo, '--json', 'visibility', '--jq', '.visibility').catch(() => {
    throw new UserError('ما قدرت أتأكد من المستودع. تأكد من الإنترنت، وأنك مسجّل دخول في برنامج gh.')
  })
  if (visibility !== 'PRIVATE') throw new UserError('المستودع مو خاص، فما رفعت شيئًا. خلّه خاص من GitHub وجرّب مرة ثانية.')
  try {
    if (s.changed) {
      await git('add', '-A')
      await git('commit', '-m', `تحديث جسر ${new Date().toISOString().slice(0, 10)}`)
    }
    // نفس حساب gh اللي تأكدنا به من المستودع، بدون نافذة دخول ثانية.
    await git('-c', 'credential.helper=', '-c', 'credential.helper=!gh auth git-credential', 'push', '-u', 'origin', 'HEAD')
  } catch (e) {
    console.error('[github]', e instanceof Error ? e.message.split('\n')[0] : e)
    throw new UserError('ما اكتمل الرفع. شغلك محفوظ على جهازك، جرّب بعد شوي.')
  }
  return (await githubStatus()) ?? s
}
