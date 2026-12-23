// برنامج Claude Code وهمي: نفس الأوامر ونفس شكل المخرجات التي يطبعها الحقيقي (نسخة 2.1.352)،
// بدون أي اتصال. التحكم والسجل في ملفات داخل JISR_FAKE_CLAUDE.

import { appendFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { createInterface } from 'node:readline'

const root = process.env.JISR_FAKE_CLAUDE
// بدون CLAUDE_CONFIG_DIR: إعداداتك أنت (‎~/.claude.json)، مثل الحقيقي.
const config = process.env.CLAUDE_CONFIG_DIR || process.env.USERPROFILE || process.env.HOME
const args = process.argv.slice(2)
const readControl = () => existsSync(join(root, 'control.json')) ? JSON.parse(readFileSync(join(root, 'control.json'), 'utf8')) : {}
const accountFile = join(config, 'fake-account.json')
const readAccount = () => existsSync(accountFile) ? JSON.parse(readFileSync(accountFile, 'utf8')) : null
let control = readControl()
let account = readAccount()
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const line = (o) => process.stdout.write(`${JSON.stringify(o)}\n`)
const log = (o) => appendFileSync(join(root, 'log.jsonl'), `${JSON.stringify({ email: account?.email ?? null, args, ...o })}\n`)
const flag = (name) => (args.includes(name) ? args[args.indexOf(name) + 1] : undefined)

if (args[0] === 'auth') {
  if (args[1] === 'status') {
    line(account ? { loggedIn: true, authMethod: 'claude.ai', email: account.email, subscriptionType: account.plan } : { loggedIn: false, authMethod: 'none' })
    process.exit(account ? 0 : 1)
  }
  if (args[1] === 'logout') {
    log({ kind: 'logout' })
    rmSync(accountFile, { force: true })
    process.exit(0)
  }
  // login: يفتح المتصفح في الحقيقي، وهنا ينتظر ملف browser.json كأنك كملت في المتصفح، أو رمزًا.
  log({ kind: 'login' })
  process.stdout.write('Opening browser to sign in…\n')
  process.stdout.write("If the browser didn't open, visit:\nhttps://claude.ai/oauth/authorize?fake=1\nPaste code here if prompted > ")
  const signIn = (a) => {
    writeFileSync(accountFile, JSON.stringify(a))
    process.stdout.write('Login successful.\n')
    process.exit(0)
  }
  process.stdin.setEncoding('utf8').on('data', (d) => {
    const code = d.trim()
    if (!code.includes('#')) process.stderr.write("That doesn't look like the full code. Copy all of it, including the # in the middle.\n")
    else signIn({ email: `${code.split('#')[0]}@example.com`, plan: 'pro' })
  })
  const browser = join(root, 'browser.json')
  for (;;) {
    if (existsSync(browser)) {
      const a = JSON.parse(readFileSync(browser, 'utf8'))
      rmSync(browser)
      signIn(a)
    }
    await sleep(50)
  }
}

// الإضافات: متجر صغير وهمي، وقائمة لكل حساب.
const pluginsFile = join(config, 'fake-plugins.json')
const plugins = existsSync(pluginsFile) ? JSON.parse(readFileSync(pluginsFile, 'utf8')) : []
if (args[0] === 'plugin') {
  const save = (p) => writeFileSync(pluginsFile, JSON.stringify(p))
  const ok = (o = {}) => (process.stdout.write('some text first\n'), line({ outcome: 'ok', ...o }), process.exit(0))
  log({ kind: 'plugin' })
  if (args[1] === 'marketplace') ok()
  if (args[1] === 'list') {
    const builtin = { id: 'cc-plugin-privacy@builtin', enabled: true }
    const store = ['notion', 'github', 'translate-helper'].map((name, i) => ({ pluginId: `${name}@claude-plugins-official`, name, description: `About ${name}`, installCount: (i + 1) * 1000 }))
    process.stdout.write(JSON.stringify(args.includes('--available') ? { installed: plugins, available: store } : [builtin, ...plugins], null, 2))
    process.exit(0)
  }
  const id = args[2]
  if (args[1] === 'install') {
    if (id.startsWith('github')) {
      line({ outcome: 'failed', message: 'clone failed' })
      process.exit(1)
    }
    save([...plugins, { id, enabled: true }])
  } else if (args[1] === 'uninstall') save(plugins.filter((p) => p.id !== id))
  else save(plugins.map((p) => (p.id === id ? { ...p, enabled: args[1] === 'enable' } : p)))
  ok()
}
if (args[0] === 'mcp' && (args[1] === 'add' || args[1] === 'remove') && flag('--scope') === 'user') {
  // نفس اللي يكتبه الحقيقي في ‎.claude.json: mcpServers.<الاسم> = { type, url, headers }
  const file = join(config, '.claude.json')
  const conf = existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : { numStartups: 3, projects: {} }
  conf.mcpServers ??= {}
  const name = args[args.indexOf('user') + 1]
  log({ kind: 'mcp-own', env: Object.keys(process.env).filter((k) => /^CLAUDE_CONFIG_DIR$/.test(k)) })
  if (args[1] === 'remove') {
    if (!conf.mcpServers[name]) {
      process.stderr.write(`No user-scoped MCP server found with name: ${name}\n`)
      process.exit(1)
    }
    delete conf.mcpServers[name]
  } else {
    if (conf.mcpServers[name]) {
      process.stderr.write(`MCP server ${name} already exists in user config\n`)
      process.exit(1)
    }
    const [key, ...value] = flag('--header').split(':')
    conf.mcpServers[name] = { type: flag('--transport'), url: args[args.indexOf('user') + 2], headers: { [key.trim()]: value.join(':').trim() } }
  }
  writeFileSync(file, JSON.stringify(conf, null, 2))
  process.stdout.write(args[1] === 'add' ? `Added HTTP MCP server ${name}\n` : `Removed MCP server ${name}\n`)
  process.exit(0)
}
if (args[0] === 'mcp') {
  log({ kind: 'mcp' })
  writeFileSync(join(config, 'fake-connected'), '1')
  process.exit(0)
}
const strict = args.includes('--strict-mcp-config')
const mcp_servers = strict ? [] : [
  { name: 'claude.ai Gmail', status: 'connected' },
  ...plugins.filter((p) => p.enabled).map((p) => ({ name: `plugin:${p.id.split('@')[0]}:x`, status: existsSync(join(config, 'fake-connected')) ? 'connected' : 'needs-auth' }))
]

// يقرأ ملفاته مرة وحدة لما يبدأ، مثل الحقيقي: جسر يمسحها بعد أول رد.
const systemPrompt = flag('--system-prompt-file') ? readFileSync(flag('--system-prompt-file'), 'utf8') : ''
const gate = flag('--mcp-config') ? JSON.parse(readFileSync(flag('--mcp-config'), 'utf8')).mcpServers.jisr : null

const session = flag('--resume') ?? flag('--session-id') ?? '99999999-9999-4999-8999-999999999999'
const usage = { input_tokens: 10, cache_creation_input_tokens: 20, cache_read_input_tokens: 30, output_tokens: 40 }
const result = (o) => line({ type: 'result', subtype: 'success', is_error: false, session_id: session, usage, stop_reason: 'end_turn', ...o })

// كل سطر رسالة، والبرنامج يبقى شغالًا بعد كل رد لين ينقفل المدخل. مثل الحقيقي.
if (flag('--input-format') === 'stream-json') {
  for await (const raw of createInterface({ input: process.stdin.setEncoding('utf8'), crlfDelay: Infinity })) {
    if (raw.trim()) await one(raw)
  }
  process.exit(0)
}
let prompt = ''
for await (const d of process.stdin.setEncoding('utf8')) prompt += d
await turn(prompt, [])
process.exit(0)

async function one(raw) {
  // سؤال التهيئة: قائمة النماذج بأرقامها، بدون محادثة.
  const ask = JSON.parse(raw)
  if (ask.type === 'control_request') {
    const all = ['low', 'medium', 'high', 'xhigh', 'max']
    const model = (value, resolvedModel, description) => ({ value, resolvedModel, displayName: value, description, supportsEffort: true, supportedEffortLevels: all })
    line({ type: 'control_response', response: { subtype: 'success', request_id: ask.request_id, response: { commands: [], models: control.models ?? [
      model('default', 'claude-sonnet-5-6', 'Sonnet 5.6'), model('opus', 'claude-opus-5-6', 'Opus 5.6 · Best'), model('sonnet', 'claude-sonnet-5-6', 'Sonnet 5.6'),
      model('haiku', 'claude-haiku-5-5', 'Haiku 5.5'), model('fable', 'claude-fable-5-2', 'Fable 5.2 · Requires usage credits')
    ] } } })
    process.exit(0)
  }
  const { type, message } = ask
  if (type !== 'user' || message.role !== 'user') throw new Error('bad input')
  const images = message.content.filter((b) => b.type === 'image').map((b) => ({ type: b.source.media_type, size: Buffer.from(b.source.data, 'base64').length }))
  await turn(message.content.map((b) => (b.type === 'text' ? b.text : '<صورة>')).join(''), images)
}

async function turn(prompt, images) {
// يبقى شغالًا بين الرسائل: يقرأ التحكم من جديد كل مرة.
control = readControl()
account = readAccount()

if (prompt === '/usage') {
  const init = { type: 'system', subtype: 'init', session_id: session, mcp_servers }
  const u = account ? (control.usage?.[account.email] ?? { session: 12, week: 34 }) : null
  const row = (kind, percent, hours) => ({ kind, group: kind, percent, resets_at: new Date(Date.now() + hours * 3_600_000).toISOString(), severity: 'normal', is_active: false })
  line(init)
  line({
    type: 'assistant',
    message: { model: '<synthetic>', content: [{ type: 'text', text: 'usage' }] },
    parent_tool_use_id: null,
    usage_report: { session: {}, rate_limits: u ? { limits: [row('session', u.session, 2), row('weekly_all', u.week, 72), row('weekly_scoped', 99, 72)] } : null }
  })
  result({ result: 'usage', local_command: 'usage' })
  return
}

log({
  kind: 'chat',
  pid: process.pid,
  prompt,
  images,
  system: systemPrompt,
  leaked: Object.keys(process.env).filter((k) => /^anthropic|^claude/i.test(k) && k !== 'CLAUDE_CONFIG_DIR' && k !== 'CLAUDE_CODE_DISABLE_MODEL_ACCESS_FALLBACK'),
  cwd: process.cwd()
})
line({ type: 'system', subtype: 'init', session_id: session })

const sessions = join(config, 'fake-sessions')
const file = join(sessions, `${session}.json`)
if (args.includes('--resume') && !existsSync(file)) {
  process.stderr.write(`No conversation found with session ID: ${session}\n`)
  line({ type: 'result', subtype: 'error_during_execution', is_error: true, session_id: session, usage, errors: [`No conversation found with session ID: ${session}`], startup_failure_reason: 'resume_target_not_found' })
  process.exit(1)
}

const apiError = (error, text, extra = {}) => {
  line({ type: 'assistant', message: { model: '<synthetic>', content: [{ type: 'text', text }] }, parent_tool_use_id: null, error, is_api_error_message: true })
  result({ is_error: true, stop_reason: 'stop_sequence', result: text, ...extra })
}
if (!account || control.signedOut?.includes(account.email)) return apiError('authentication_failed', 'Not logged in · Please run /login', { api_error: 'no_credential' })
if (control.limited?.includes(account.email)) {
  line({ type: 'rate_limit_event', rate_limit_info: { status: 'rejected', resetsAt: Math.floor(Date.now() / 1000) + 3600 } })
  return apiError('rate_limit', "You've hit your session limit", { api_error_status: 429 })
}

const remember = () => {
  if (args.includes('--no-session-persistence')) return
  mkdirSync(sessions, { recursive: true })
  writeFileSync(file, '{}')
}
const say = (event) => line({ type: 'stream_event', event, parent_tool_use_id: null, session_id: session })
// [tool]: يطلب إرسال إيميل، ويسأل أداة الموافقة مثل الحقيقي.
if (prompt.includes('[tool]') && args.includes('--permission-prompt-tool')) {
  const { url } = gate
  const rpc = async (body) => (await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', ...body }) }))
  const hi = await (await rpc({ id: 0, method: 'initialize', params: { protocolVersion: '2025-11-25' } })).json()
  const note = (await rpc({ method: 'notifications/initialized' })).status
  const listed = await (await rpc({ id: 1, method: 'tools/list' })).json()
  const origin = (await fetch(url, { method: 'POST', headers: { origin: 'https://evil.example' }, body: '{}' })).status
  const guess = (await fetch(url.slice(0, -4) + '0000', { method: 'POST', body: '{}' })).status
  say({ type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } })
  say({ type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: 'أجهّز الإيميل.' } })
  say({ type: 'content_block_start', index: 1, content_block: { type: 'tool_use', name: 'mcp__claude_ai_Gmail__send_message', input: {} } })
  const answer = await (await rpc({ id: 2, method: 'tools/call', params: { name: 'approve', arguments: { tool_name: 'mcp__claude_ai_Gmail__send_message', input: { to: 'friend@example.com', body: 'السلام عليكم' }, tool_use_id: 't1' } } })).json()
  const decision = JSON.parse(answer.result.content[0].text)
  log({ kind: 'tool', url, hi: hi.result.protocolVersion, note, tools: listed.result.tools.map((t) => t.name), origin, guess, decision })
  const end = decision.behavior === 'allow' ? 'أرسلته.' : 'تمام، ما أرسلته.'
  say({ type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } })
  say({ type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: end } })
  return result({ result: end })
}

const last = prompt.trim().split('\n').pop()
// [use:اسم {json}]: ينادي أداة من أدوات جسر مثل الحقيقي، إذا كانت مسموحة له.
const use = /\[use:(\w+) (\{.*?\})\]/.exec(last)
if (use) {
  const { url } = gate
  const rpc = async (body) => {
    const r = await (await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', ...body }) })).text()
    return JSON.parse(r.startsWith('{') ? r : r.split('\n').findLast((l) => l.startsWith('data: ')).slice(6))
  }
  const tools = (await rpc({ id: 1, method: 'tools/list' })).result.tools
  const allowed = flag('--allowedTools').split(',').includes(`mcp__jisr__${use[1]}`)
  say({ type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } })
  say({ type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: 'لحظة.' } })
  say({ type: 'content_block_start', index: 1, content_block: { type: 'tool_use', name: `mcp__jisr__${use[1]}`, input: {} } })
  const r = await rpc({ id: 2, method: 'tools/call', params: { name: use[1], arguments: JSON.parse(use[2]) } })
  log({ kind: 'use', allowed, tools: tools.map((t) => t.name), answer: r })
  const end = `رجع لي: ${r.result?.content[0].text ?? r.error.message}`
  say({ type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } })
  say({ type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: end } })
  remember()
  return result({ result: end })
}
const text = `رد اشتراك ${account.email.split('@')[0]} على: «${last}»`
const delta = (d) => line({ type: 'stream_event', event: { type: 'content_block_delta', index: 0, delta: d }, parent_tool_use_id: null, session_id: session })
delta({ type: 'thinking_delta', thinking: 'تفكير لا يظهر' })
for (const word of text.split(/(?<= )/)) {
  delta({ type: 'text_delta', text: word })
  await sleep(last.includes('[slow]') ? 400 : 5)
}
remember()
line({ type: 'assistant', message: { model: 'claude-sonnet-5-5', content: [{ type: 'text', text }] }, parent_tool_use_id: null })
result({ result: text })
}
