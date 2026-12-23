// برنامج Google (agy) وبرنامج Meta (muse) وهميان: نفس رسائل الحقيقيين (1.6.2 و 1.5.1) بدون أي اتصال.
// التحكم والسجل في ملفات داخل JISR_FAKE_ACP.

import { appendFileSync, existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { createInterface } from 'node:readline'

const root = process.env.JISR_FAKE_ACP
const args = process.argv.slice(2)
const muse = args.includes('--preset') || args[0] === 'logout' && !!process.env.XDG_CONFIG_HOME
const home = process.env.USERPROFILE
const accountFile = join(home, 'fake-account.json')
const read = (f, fallback) => (existsSync(f) ? JSON.parse(readFileSync(f, 'utf8')) : fallback)
const control = () => read(join(root, 'control.json'), {})
const signedIn = () => existsSync(accountFile)
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const line = (o) => process.stdout.write(`${JSON.stringify({ jsonrpc: '2.0', ...o })}\n`)
const log = (o) => appendFileSync(join(root, 'log.jsonl'), `${JSON.stringify({ who: muse ? 'muse' : 'agy', pid: process.pid, ...o })}\n`)
const text = (f) => (existsSync(join(home, f)) ? readFileSync(join(home, f), 'utf8') : null)

log({
  kind: 'start',
  args,
  cwd: process.cwd(),
  home,
  leaked: Object.keys(process.env).filter((k) => /^(gemini|google|muse|meta_)|key|token|secret/i.test(k) && !/^MUSE_(LOGIN|EXPERIMENTAL_GOAL_REMINDER)$/.test(k)),
  agent: text('.gemini/config/agents/jisr.md'),
  settings: text('.gemini/antigravity-cli/settings.json')
})

if (args[0] === 'logout') {
  rmSync(accountFile, { force: true })
  process.exit(0)
}
if (args[0] === 'login' && args.includes('--status')) process.exit(signedIn() ? 0 : 1)
if (args[0] === 'login') {
  console.log(`Open this URL in a browser to sign in with Google:\n\n  ${control().loginUrl ?? 'https://accounts.google.com/o/oauth2/auth?fake=1'}\n\nPaste the authorization code (or full callback URL) and press Enter:`)
  createInterface({ input: process.stdin }).on('line', (code) => {
    if (code !== 'good-code') {
      console.error('Error: token exchange failed: oauth2: "invalid_grant" "Malformed auth code."')
      process.exit(1)
    }
    writeFileSync(accountFile, '{}')
    process.exit(0)
  })
} else {
  const sessions = new Map()
  const waiting = new Map()
  const cancelled = new Set()
  let ids = 0
  let authed = muse
  const ask = (method, params) =>
    new Promise((r) => {
      const id = 9000 + ++ids
      waiting.set(id, r)
      line({ id, method, params })
    })
  const fail = (code, message) => Object.assign(new Error(message), { code })
  const option = (id, currentValue, options) => ({ id, name: id, type: 'select', currentValue, options })
  const models = muse ? [['muse-spark-1.3', 'muse-spark-1.3'], ['muse-spark-1.2', 'muse-spark-1.2']] : [['gemini-4-neon', 'Gemini 4 Neon'], ['gemini-3.1-pro', 'Gemini 3.1 Pro']]

  /** عميل MCP صغير: مثل اللي داخل البرنامج الحقيقي. */
  const mcp = async (url, method, params) => {
    const r = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }) })
    if (!r.ok) return { status: r.status }
    const raw = await r.text()
    return JSON.parse(raw.startsWith('{') ? raw : /data: (.*)/.exec(raw)[1])
  }

  const handlers = {
    initialize: () => ({ protocolVersion: 1, agentCapabilities: { promptCapabilities: { image: true }, mcpCapabilities: { http: true } }, authMethods: [{ id: muse ? 'muse-login' : 'oauth-personal' }] }),
    async authenticate(p) {
      log({ kind: 'authenticate', method: p.methodId })
      if (!muse) {
        if (control().offline) throw fail(-32603, 'dial tcp: network is unreachable')
        if (!signedIn()) throw fail(-32000, 'would open the browser')
        authed = true
        return {}
      }
      const url = control().loginUrl ?? 'https://auth.meta.com/oauth/device/?code=ABCD-1234'
      const r = await ask('elicitation/create', { mode: 'url', elicitationId: 'e', url, message: 'Open the link to log in to Muse, and enter the code ABCD-1234 there.' })
      if (r.action !== 'accept') throw fail(-32000, 'login declined')
      while (!existsSync(join(root, 'browser.json'))) await sleep(50)
      rmSync(join(root, 'browser.json'))
      writeFileSync(accountFile, '{}')
      return {}
    },
    async 'session/new'(p) {
      if (!signedIn() || !authed || control().signedOut) throw fail(-32000, muse ? 'log in to Muse before opening a session' : 'Authentication required')
      if (control().slowStart) await sleep(control().slowStart)
      const id = `s-${process.pid}-${++ids}`
      const model = muse ? args[args.indexOf('--model') + 1 || args.length] ?? models[0][0] : models[0][0]
      const url = p.mcpServers[0]?.url
      const tools = url ? (await mcp(url, 'tools/list', {})).result.tools : []
      sessions.set(id, { model, effort: 'high', history: [], url })
      log({ kind: 'session', id, params: p, tools: tools.map((t) => t.name) })
      return {
        sessionId: id,
        ...(muse ? {} : { models: { availableModels: ['gemini-4-neon-low', 'gemini-4-neon-high', 'gemini-4-neon-xhigh', 'gemini-3.1-pro-low', 'gemini-3.1-pro-high'].map((modelId) => ({ modelId, name: modelId })), currentModelId: 'gemini-4-neon-high' } }),
        configOptions: [option('model', model, models.map(([value, name]) => ({ value, name }))), ...(muse ? [] : [option('thought_level', 'high', [])])]
      }
    },
    'session/set_config_option'(p) {
      if (control().fixedModel) throw fail(-32602, 'Invalid params: this session offers no option `model`')
      if (control().otherModel) return { configOptions: [option('model', 'something-else', [])] }
      sessions.get(p.sessionId)[p.configId === 'model' ? 'model' : 'effort'] = p.value
      return { configOptions: [] }
    },
    'session/close'(p) {
      if (muse) throw fail(-32601, 'Method not found')
      log({ kind: 'close', id: p.sessionId })
      sessions.delete(p.sessionId)
      return {}
    },
    async 'session/prompt'(p) {
      const s = sessions.get(p.sessionId)
      const sent = p.prompt.map((x) => x.text ?? `<${x.mimeType}>`).join('')
      const last = sent.trim().split('\n').pop()
      const c = control()
      const update = (u) => line({ method: 'session/update', params: { sessionId: p.sessionId, update: u } })
      const say = (t, messageId = 'm1') => update({ sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: t }, messageId })
      const effort = muse ? (/reasoning_effort="(\w+)"/.exec(args.join(' '))?.[1] ?? null) : s.effort
      log({ kind: 'chat', session: p.sessionId, model: s.model, effort, text: sent, before: s.history.length })
      if (c.error) {
        if (muse) throw fail(c.error.code ?? -32603, c.error.message)
        say(`\n⚠ agent executor error: ${c.error.message}\n`)
        return { stopReason: 'end_turn' }
      }
      if (last.includes('[crash]')) process.exit(3)
      let answer = `رد ${muse ? 'Muse' : 'Gemini'} على: «${last}»`
      if (last.includes('[permission]')) {
        const r = await ask('session/request_permission', { sessionId: p.sessionId, toolCall: { toolCallId: 't', title: 'run_command' }, options: [{ optionId: 'yes', kind: 'allow_once' }, { optionId: 'no', kind: 'reject_once' }] })
        log({ kind: 'permission', answer: r })
      }
      const use = /\[use:(\w+) (\{.*?\})\]/.exec(last)
      if (use) {
        say('لحظة.', 'm0')
        // الكلام والأداة يوصلون من طريقين: بدون لحظة بينهم ممكن تسبقه الأداة.
        await sleep(60)
        const r = await mcp(s.url, 'tools/call', { name: use[1], arguments: JSON.parse(use[2]) })
        log({ kind: 'use', answer: r })
        answer = `رجع لي: ${r.result?.content[0].text}`
      }
      update({ sessionUpdate: 'agent_thought_chunk', content: { type: 'text', text: 'تفكير لا يظهر' } })
      for (const word of answer.split(/(?<= )/)) {
        if (cancelled.delete(p.sessionId)) {
          log({ kind: 'cancelled' })
          return { stopReason: 'cancelled' }
        }
        say(word)
        await sleep(last.includes('[slow]') ? 300 : 3)
      }
      s.history.push(sent)
      update({ sessionUpdate: 'usage_update', used: 100, size: 1_000_000 })
      return { stopReason: 'end_turn', ...(muse ? {} : { usage: { inputTokens: 60, outputTokens: 40, totalTokens: 100 } }) }
    }
  }

  createInterface({ input: process.stdin }).on('line', async (raw) => {
    const m = JSON.parse(raw)
    if (!m.method) {
      waiting.get(m.id)?.(m.result ?? { error: m.error })
      return void waiting.delete(m.id)
    }
    if (m.method === 'session/cancel') return void cancelled.add(m.params.sessionId)
    try {
      line({ id: m.id, result: await handlers[m.method](m.params) })
    } catch (e) {
      line({ id: m.id, error: { code: e.code ?? -32603, message: e.message } })
    }
  }).on('close', () => process.exit(0))
}
