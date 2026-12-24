// برنامج Codex وهمي: نفس رسائل app-server الحقيقي (نسخة 0.179)، بدون أي اتصال.
// التحكم والسجل في ملفات داخل JISR_FAKE_CODEX.

import { appendFileSync, existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { createInterface } from 'node:readline'

const root = process.env.JISR_FAKE_CODEX
const home = process.env.CODEX_HOME
const accountFile = join(home, 'fake-account.json')
const read = (file, fallback) => (existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : fallback)
const control = () => read(join(root, 'control.json'), {})
const account = () => read(accountFile, null)
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const line = (o) => process.stdout.write(`${JSON.stringify(o)}\n`)
const note = (method, params) => line({ method, params })
const log = (o) => appendFileSync(join(root, 'log.jsonl'), `${JSON.stringify({ pid: process.pid, email: account()?.email ?? null, ...o })}\n`)

log({
  kind: 'start',
  args: process.argv.slice(2),
  home,
  config: readFileSync(join(home, 'config.toml'), 'utf8'),
  leaked: Object.keys(process.env).filter((k) => /^(codex|openai|chatgpt)/i.test(k) && k !== 'CODEX_HOME'),
  cwd: process.cwd()
})

const threads = new Map()
let ids = 0
let ready = false
let login = null
const interrupted = new Set()
const window = (usedPercent, windowDurationMins, hours) => ({ usedPercent, windowDurationMins, resetsAt: Math.floor(Date.now() / 1000) + hours * 3600 })
const limits = () => {
  const u = control().usage ?? { session: 12, week: 34 }
  const both = [u.session !== undefined && window(u.session, 300, 2), u.week !== undefined && window(u.week, 10080, 72)].filter(Boolean)
  return { limitId: 'codex', limitName: null, primary: both[0] ?? null, secondary: both[1] ?? null, planType: 'plus', rateLimitReachedType: null }
}

async function waitBrowser(loginId) {
  const browser = join(root, 'browser.json')
  while (login === loginId) {
    if (existsSync(browser)) {
      const a = JSON.parse(readFileSync(browser, 'utf8'))
      rmSync(browser)
      login = null
      if (a.error) return note('account/login/completed', { loginId, success: false, error: a.error })
      writeFileSync(accountFile, JSON.stringify(a))
      note('account/login/completed', { loginId, success: true, error: null })
      return note('account/updated', { authMode: 'chatgpt', planType: a.plan })
    }
    await sleep(50)
  }
}

async function reply(thread, turn, text, effort) {
  const t = threads.get(thread)
  // الأمر للوهمي في آخر سطر فقط: ما قبله رسائل قديمة.
  const last = text.trim().split('\n').pop()
  const c = control()
  const done = (status, error = null) => note('turn/completed', { threadId: thread, turn: { id: turn, items: [], status, error } })
  const fail = (codexErrorInfo, message) => done('failed', { message, codexErrorInfo, additionalDetails: null })
  log({ kind: 'chat', thread, model: t.params.model, params: t.params, history: [...t.history], text, effort })
  note('turn/started', { threadId: thread, turn: { id: turn, status: 'inProgress' } })
  if (!account() || c.signedOut) return fail({ httpConnectionFailed: { httpStatusCode: 401 } }, 'unexpected status 401 Unauthorized')
  if (c.limited) {
    note('account/rateLimits/updated', { rateLimits: { ...limits(), primary: window(100, 300, 1) } })
    return fail('usageLimitExceeded', "You've hit your usage limit.")
  }
  if (c.error) return fail(c.error.info, c.error.message)
  if (last.includes('[crash]')) process.exit(3)
  if (last.includes('[ask]')) {
    // الحقيقي يطلب موافقة على أمر: جسر لازم يرفض.
    asked = (answer) => log({ kind: 'asked', answer })
    line({ id: 9001, method: 'item/commandExecution/requestApproval', params: { threadId: thread, turnId: turn, command: 'dir' } })
    await sleep(100)
  }
  const item = `m${++ids}`
  let answer = `رد اشتراك ChatGPT على: «${last}»`
  // [use:اسم {json}]: ينادي أداة من أدوات جسر مثل الحقيقي.
  const use = /\[use:(\w+) (\{.*?\})\]/.exec(last)
  if (use) {
    const got = new Promise((r) => (asked = r))
    line({ id: 9002, method: 'item/tool/call', params: { threadId: thread, turnId: turn, callId: 'c1', namespace: null, tool: use[1], arguments: JSON.parse(use[2]) } })
    const r = await got
    log({ kind: 'use', answer: r })
    answer = `رجع لي: ${r.result?.contentItems[0].text ?? r.error.message}`
  }
  note('item/started', { threadId: thread, turnId: turn, item: { type: 'agentMessage', id: item, text: '' } })
  note('item/reasoning/summaryTextDelta', { threadId: thread, turnId: turn, itemId: 'r1', delta: 'تفكير لا يظهر' })
  for (const word of answer.split(/(?<= )/)) {
    if (interrupted.has(turn)) {
      log({ kind: 'interrupted' })
      return done('interrupted')
    }
    note('item/agentMessage/delta', { threadId: thread, turnId: turn, itemId: item, delta: word })
    await sleep(last.includes('[slow]') ? 300 : 3)
  }
  note('item/completed', { threadId: thread, turnId: turn, item: { type: 'agentMessage', id: item, text: answer } })
  const used = { totalTokens: 100, inputTokens: 60, cachedInputTokens: 10, outputTokens: 40, reasoningOutputTokens: 5 }
  note('thread/tokenUsage/updated', { threadId: thread, turnId: turn, tokenUsage: { total: used, last: used, modelContextWindow: 272000 } })
  t.history.push(['user', text], ['assistant', answer])
  done('completed')
}

let asked = null
const handlers = {
  'account/read': () => {
    const a = account()
    return { account: a ? { type: 'chatgpt', email: a.email, planType: a.plan, workspaceName: null } : null, requiresOpenaiAuth: true }
  },
  'account/login/start': (p) => {
    log({ kind: 'login', params: p })
    const loginId = (login = `login-${++ids}`)
    void waitBrowser(loginId)
    return { type: 'chatgpt', loginId, authUrl: control().authUrl ?? 'https://auth.openai.com/oauth/authorize?fake=1' }
  },
  'account/login/cancel': (p) => {
    log({ kind: 'cancel' })
    login = null
    note('account/login/completed', { loginId: p.loginId, success: false, error: 'Login was not completed' })
    return { status: 'canceled' }
  },
  'account/logout': () => {
    log({ kind: 'logout' })
    rmSync(accountFile, { force: true })
    return {}
  },
  'account/rateLimits/read': () => {
    if (!account()) throw new Error('codex account authentication required to read rate limits')
    return { rateLimits: limits(), rateLimitsByLimitId: { codex: limits(), other: { primary: window(99, 60, 1) } } }
  },
  'model/list': () => {
    const efforts = (...l) => ({ supportedReasoningEfforts: l.map((e) => ({ reasoningEffort: e, description: e })), defaultReasoningEffort: 'medium' })
    const m = (id, displayName, extra = {}) => ({ id, model: id, displayName, hidden: false, isDefault: false, ...extra })
    const list = control().models ?? [m('gpt-old', 'GPT-Old'), m('gpt-main', 'GPT-Main', { isDefault: true, ...efforts('low', 'medium', 'high', 'turbo') }), m('gpt-secret', 'x', { hidden: true })]
    return { data: list.map((x) => (typeof x === 'string' ? m(x, x, { isDefault: true }) : x)), nextCursor: null }
  },
  'thread/start': (p) => {
    const id = `thread-${process.pid}-${++ids}`
    threads.set(id, { params: p, history: [] })
    return { thread: { id } }
  },
  'thread/inject_items': (p) => {
    threads.get(p.threadId).history.push(...p.items.map((i) => [i.role, i.content.map((c) => c.text ?? `<${c.image_url.slice(0, 15)}>`).join('')]))
    return {}
  },
  'thread/unsubscribe': (p) => {
    threads.delete(p.threadId)
    return { status: 'unsubscribed' }
  },
  'turn/start': (p) => {
    if (!threads.has(p.threadId)) throw new Error(`thread not found: ${p.threadId}`)
    const id = `turn-${++ids}`
    setTimeout(() => void reply(p.threadId, id, p.input.map((i) => i.text ?? `<${i.url.slice(0, 15)}>`).join(''), p.effort ?? null), 1)
    return { turn: { id, status: 'inProgress' } }
  },
  'turn/interrupt': (p) => {
    interrupted.add(p.turnId)
    return {}
  }
}

// تطبيقات الحساب وإضافاته: نفس أجوبة الحقيقي، وبس إذا كانت مفتوحة في الإعدادات.
const appsOn = /^apps = true$/m.test(readFileSync(join(home, 'config.toml'), 'utf8'))
const cloud = () => (appsOn && control().cloud) || { apps: [], plugins: [], skills: [], servers: [] }
Object.assign(handlers, {
  'plugin/reconcile': () => (log({ kind: 'sync' }), { changedPlugins: [], failedRemotePluginIds: [], failedMaterializationRemotePluginIds: [] }),
  'app/installed': () => {
    if (control().cloudDown) throw new Error('offline')
    return { apps: cloud().apps }
  },
  'plugin/installed': () => ({ marketplaces: [{ name: 'openai', path: null, interface: null, plugins: cloud().plugins }], marketplaceLoadErrors: [] }),
  'skills/list': () => ({ data: [{ cwd: home, skills: cloud().skills, errors: [] }] }),
  'mcpServerStatus/list': (p) => {
    if (!threads.has(p.threadId)) throw new Error('thread not found')
    return { data: cloud().servers, nextCursor: null }
  },
  'mcpServer/tool/call': (p) => {
    if (!threads.has(p.threadId)) throw new Error('thread not found')
    log({ kind: 'app', server: p.server, tool: p.tool, args: p.arguments })
    if (p.tool === 'broken') return { isError: true, content: [{ type: 'text', text: 'app says no' }] }
    return { content: [{ type: 'text', text: `من ${p.tool}` }] }
  }
})

createInterface({ input: process.stdin }).on('line', (raw) => {
  const m = JSON.parse(raw)
  if (!m.method) return asked?.(m)
  if (m.method === 'initialized') return void (ready = true)
  if (m.method === 'initialize') return line({ id: m.id, result: { userAgent: `${m.params.clientInfo.name}/0.179.0` } })
  if (!ready) return line({ id: m.id, error: { code: -32600, message: 'Not initialized' } })
  try {
    line({ id: m.id, result: handlers[m.method](m.params) })
  } catch (e) {
    line({ id: m.id, error: { code: -32600, message: e.message } })
  }
})
process.stdin.on('end', () => process.exit(0))
