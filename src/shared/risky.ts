// أوامر تسألك حتى مع السماح الكامل. شبكة أمان ضد الغلط، مو سجن: البرنامج اللي يبنيه الحساب يشتغل بصلاحياتك.

/** أول كلمة في الأمر: إعدادات ويندوز، والأقراص، وقفل البرامج. */
const NEVER = new Set(
  ('shutdown restart-computer stop-computer diskpart format format-volume clear-disk initialize-disk remove-partition bcdedit vssadmin regedit schtasks register-scheduledtask ' +
    'new-service remove-service netsh set-mppreference add-mppreference set-executionpolicy taskkill stop-process spps kill invoke-expression iex setx takeown icacls').split(' ')
)
const DELETE = new Set('remove-item ri rm del erase rd rmdir clear-content clc move-item mi mv move rimraf del-cli rm-rf remove-itemproperty rp'.split(' '))
const CD = new Set('cd chdir sl set-location pushd push-location'.split(' '))
/** يشغّل اللي بعده: نفحص الباقي كأنه أمر. */
const WRAP = new Set('cmd powershell pwsh start start-process saps call sudo npx bunx pnpx dlx time measure-command foreach-object where-object % ? xargs env wsl bash sh -c -command /c /k'.split(' '))
const LOCAL = /\b(localhost|127\.0\.0\.1|\[::1\])/i
const SECRETS = /[\\/]\.(ssh|claude|codex|aws|gnupg|azure|kube)\b|[\\/]appdata[\\/](local|locallow|roaming)[\\/](google|mozilla|bravesoftware|discord|جسر|microsoft[\\/](edge|credentials|protect|vault|windows))\b/i
/** حذف أو نقل من داخل لغة برمجة. */
const CODE = /\[(system\.)?io\.(directory|file|directoryinfo|fileinfo)\]::(delete|move)|\brmtree\b|\bos\.(remove|unlink|rmdir)\b|\b(rm|rmdir|unlink|rimraf)(sync)?\s*\(|\bdel(ete)?\s*\(\s*['"][a-z]:/i

const slashes = (s: string): string => s.replace(/\//g, '\\').replace(/\\+/g, '\\').replace(/\\$/, '').toLowerCase()

/** الكلمات، وكل نص بين علامتي تنصيص كلمة وحدة. */
const wordsOf = (s: string): string[] => (s.match(/"[^"]*"|'[^']*'|[^\s"']+(?:"[^"]*"|'[^']*')?/g) ?? []).map((w) => w.replace(/^['"]|['"]$/g, ''))
const program = (w: string): string => w.toLowerCase().replace(/^.*[\\/](?=[^\\/]+$)/, '').replace(/\.(exe|cmd|bat|com|ps1)$/, '')

/** يقسم الأوامر المتتابعة، ويتجاهل الفواصل داخل التنصيص. */
function steps(command: string): string[] {
  const out: string[] = []
  let now = ''
  let quote = ''
  for (const c of command) {
    if (quote) {
      if (c === quote) quote = ''
      now += c
    } else if (c === '"' || c === "'") {
      quote = c
      now += c
    } else if (';|&\n\r{}()'.includes(c)) {
      out.push(now)
      now = ''
    } else now += c
  }
  out.push(now)
  return out.map((s) => s.trim()).filter(Boolean)
}

/** مسار برا مجلد المشروع، أو ما نقدر نعرف وين يروح. */
function outside(word: string, root: string, whole: string, enter = false): boolean {
  const w = word.replace(/^-\w+:(?=.)/, '').replace(/^['"(]+|['"),]+$/g, '')
  if (/^[-/][a-z?]{1,2}$/i.test(w)) return false
  if (/^-[\w-]+[:=]?$/.test(w)) return false
  if (/(^|[\\/:=])\.\.([\\/]|$)/.test(w) || /^~|%\w+%|\$home\b|\$\{?env:|\$pwd\W*\.\./i.test(w)) return true
  if (/^([a-z]:|[\\/])/i.test(w)) return !(root && (slashes(w) + '\\').startsWith(root + '\\') && (enter || slashes(w) !== root))
  const name = /^\$\{?(\w+)/.exec(w)?.[1]
  if (!name || name === '_' || name.toLowerCase() === 'pwd') return false
  // متغير: نعرفه بس إذا انكتبت قيمته في نفس الأمر.
  const set = new RegExp(`\\$${name}\\s*=\\s*("[^"]*"|'[^']*'|[^;\\n]+)`, 'i').exec(whole)
  return !set || wordsOf(set[1]).some((x) => x.startsWith('$') || outside(x, root, ''))
}

/** أول كلمة بعد خيارات git أو npm: ‎git -C x push. */
function sub(args: string[], valued: RegExp): string {
  for (let i = 0; i < args.length; i++) {
    if (valued.test(args[i])) i++
    else if (!args[i].startsWith('-')) return args[i].toLowerCase()
  }
  return ''
}

function sends(name: string, args: string[], text: string): boolean {
  const low = args.map((a) => a.toLowerCase())
  if (name === 'git') return sub(args, /^(-C|-c|--git-dir|--work-tree|--namespace)$/) === 'push'
  if (['npm', 'yarn', 'pnpm', 'bun'].includes(name)) return ['publish', 'unpublish', 'deprecate'].includes(sub(args, /^(--prefix|-w|--workspace|--filter|-C|--dir|--cwd)$/)) || (low[0] === 'npm' && low[1] === 'publish')
  if (name === 'dotnet') return low[0] === 'nuget' && low[1] === 'push'
  if (['docker', 'podman'].includes(name)) return low[0] === 'push' || low.includes('--push')
  if (name === 'gh') return ['repo', 'release', 'pr', 'api', 'gist', 'issue', 'secret', 'workflow'].includes(low[0])
  if (['cargo', 'twine', 'gem', 'nuget'].includes(name)) return low.some((a) => a === 'publish' || a === 'upload' || a === 'push')
  if (['vercel', 'netlify', 'firebase', 'wrangler', 'surge', 'heroku', 'scp', 'sftp', 'ftp', 'rclone'].includes(name)) return !low.some((a) => a === '--version' || a === '--help' || a === 'dev')
  if (name === 'curl') return !LOCAL.test(text) && args.some((a) => /^(-T|-F|-d|--upload-file|--form|--data.*)/.test(a) || /^(post|put|patch)$/i.test(a))
  if (['invoke-webrequest', 'invoke-restmethod', 'iwr', 'irm', 'wget'].includes(name)) return !LOCAL.test(text) && /-(method|infile|body|form)\b(?!\s+get\b)/i.test(text)
  return false
}

function gitLoses(args: string[]): boolean {
  const what = sub(args, /^(-C|-c|--git-dir|--work-tree)$/)
  const has = (re: RegExp): boolean => args.some((a) => re.test(a))
  return (what === 'reset' && has(/^--(hard|merge)$/)) || (what === 'clean' && has(/^-\w*f|^--force$/)) || (what === 'checkout' && has(/^(--|\.|-f|--force)$/)) || (what === 'restore' && !has(/^--staged$/)) || (what === 'stash' && has(/^(drop|clear)$/))
}

/** مسح أو نقل برا المجلد، إعدادات ويندوز، قفل برامج، ضياع تعديلات git، ورفع شغلك للنت. */
export function risky(command: string, folder = '', depth = 0): boolean {
  if (depth > 4) return true
  const root = folder ? slashes(folder) : ''
  if (SECRETS.test(command) || /-verb[\s:]+['"]?runas/i.test(command) || /(^|\s)-e(nc?|ncodedcommand)?\s+[A-Za-z0-9+/=]{16,}/i.test(command)) return true
  if (/\[environment\]::setenvironmentvariable/i.test(command)) return true
  const all = steps(command)
  const parts = all.map((s) => wordsOf(s.replace(/^\$\w+\s*=\s*/, '')))
  const away = parts.some((w) => CD.has(program(w[0] ?? '')) && w.slice(1).some((a) => outside(a, root, command, true)))
  if (CODE.test(command) && (away || /['"](?:[a-z]:|~|\.\.|[\\/])[^'"]*['"]|%\w+%|\$home|\$env:/i.test(command))) return true
  return parts.some((words, i) => {
    while (words.length > 1 && /^(\.|\w+=\S*)$/.test(words[0])) words = words.slice(1)
    const name = program(words[0] ?? '')
    const args = words.slice(1)
    if (NEVER.has(name)) return true
    if (name === 'sc' && args.some((a) => /^(create|delete|config|stop)$/i.test(a))) return true
    if (name === 'reg' && /^(add|delete|import|restore|load)$/i.test(args[0] ?? '')) return true
    if (name === 'cipher' && args.some((a) => /^\/w/i.test(a))) return true
    if (name === 'robocopy' && args.some((a) => /^\/(mir|purge|mov|move)$/i.test(a))) return true
    if (/\b(hklm|hkcu|hkcr|hku|hkcc):|registry::|hkey_/i.test(all[i]) && !/^(get-|test-path|reg$|write-|select-|echo|gci|gi|gp|ls|dir)/.test(name)) return true
    if (DELETE.has(name) && (away || args.some((a) => outside(a, root, command)))) return true
    if (name === 'git' && gitLoses(args)) return true
    if (sends(name, args, all[i])) return true
    if (WRAP.has(name)) {
      const rest = args.filter((a) => !/^[-/](c|k|command|filepath|argumentlist|noprofile|nologo|noninteractive|wait|nonewwindow|y|yes|p|s|q|d)$/i.test(a))
      return rest.length > 0 && risky(rest.join(' '), folder, depth + 1)
    }
    return false
  })
}
