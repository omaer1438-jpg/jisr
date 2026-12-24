// ربط الحساب المسجّل في VS Code بدون دخول ثاني: برامج وهمية ومجلد مستخدم مؤقت. لا دخول حقيقي ولا ذكاء اصطناعي حقيقي.

import { after, before, test } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { contrastFailures } from './helpers/checks.mjs'
import { mainErrors, replies, root, sendMessage, startJisr, until, waitIdle } from './helpers/app.mjs'

const fakes = { claude: mkdtempSync(join(tmpdir(), 'jisr-fake-claude-')), codex: mkdtempSync(join(tmpdir(), 'jisr-fake-codex-')) }
const calls = (who, kind) =>
  existsSync(join(fakes[who], 'log.jsonl'))
    ? readFileSync(join(fakes[who], 'log.jsonl'), 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l)).filter((l) => l.kind === kind)
    : []
const options = {
  seed: null,
  claude: join(root, 'tests/helpers/fake-claude.mjs'),
  fake: fakes.claude,
  codex: join(root, 'tests/helpers/fake-codex.mjs'),
  env: { JISR_FAKE_CODEX: fakes.codex }
}

let j, page, home
before(async () => {
  j = await startJisr(options)
  page = j.page
  home = join(j.base, 'home')
})
after(async () => {
  await j?.close()
  await j?.mock.close()
  for (const d of [j?.base, fakes.claude, fakes.codex]) if (d) rmSync(d, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 })
})

const SECRET = '{"secret":"do-not-touch"}'
const TOML = 'model = "mine"\n[mcp_servers.own]\ncommand = "x"\n'
const vscode = (email) => writeFileSync(join(home, 'fake-account.json'), JSON.stringify({ email, plan: 'max' }))
const profile = (provider) => page.evaluate(async (p) => (await window.jisr.profiles.list()).find((x) => x.provider === p), provider)
const toast = (text) => page.locator('.toast', { hasText: text }).first().waitFor()
const OWN = 'اربط الحساب اللي في VS Code'
const choose = async (label) => {
  await page.reload()
  await page.waitForSelector('.app')
  await page.getByRole('button', { name: 'الإعدادات', exact: true }).click()
  await page.getByRole('button', { name: 'الحسابات والتحويل' }).click()
  await page.getByRole('button', { name: label }).click()
}
const CLAUDE = /اربط اشتراك Claude/
const GPT = /اربط اشتراك ChatGPT/
const accounts = (dir) => (existsSync(join(j.userData, dir)) ? readdirSync(join(j.userData, dir)).filter((d) => /^[0-9a-f-]{36}$/.test(d)) : [])

test('ما فيه دخول في VS Code: ما يظهر الزر', async () => {
  await choose(CLAUDE)
  await page.getByRole('button', { name: 'سجّل الدخول', exact: true }).waitFor()
  await page.locator('.plan-form input').fill('س')
  await page.waitForFunction(() => !document.querySelector('.plan-form [type=submit]').disabled)
  assert.equal(await page.getByRole('button', { name: OWN }).count(), 0)
  await assert.rejects(page.evaluate(() => window.jisr.plans.signIn({ provider: 'anthropic', name: 'س', own: true })), /ما لقيت دخولًا جديدًا من إضافة Claude Code/)
})

test('الدخول انتهى في VS Code: يقول سجّل هناك، وما يضيف شيئًا', async () => {
  mkdirSync(join(home, '.claude'), { recursive: true })
  writeFileSync(join(home, '.claude', '.credentials.json'), SECRET)
  await choose(CLAUDE)
  await page.locator('.plan-form input').fill('حقي')
  await page.getByRole('button', { name: OWN }).click()
  await toast('افتح VS Code وسجّل دخولك هناك')
  assert.equal(await profile('anthropic'), undefined)
})

test('Claude: ضغطة وحدة تربط دخول VS Code بدون صفحة دخول', async () => {
  vscode('vs@example.com')
  await choose(CLAUDE)
  await page.locator('.plan-form input').fill('حقي')
  await page.getByRole('button', { name: OWN }).waitFor()
  // لون الزر يتدرج لما ينفتح.
  await page.waitForTimeout(400)
  assert.deepEqual(await contrastFailures(page), [])
  await page.getByRole('button', { name: OWN }).click()
  await toast('ربطت Claude · حقي')
  const p = await profile('anthropic')
  assert.deepEqual([p.own, p.kind, p.email, p.plan, p.hasKey], [true, 'plan', 'vs@example.com', 'max', true])
  assert.equal(calls('claude', 'login').length, 0)
  await page.locator('.plan-who', { hasText: 'من VS Code' }).waitFor()
})

test('Claude: يرد بحساب VS Code، بدون إعداداته ولا إضافاته، وما يغيّر فيه شيئًا', async () => {
  await page.getByRole('button', { name: 'رجوع للمحادثات' }).click()
  await sendMessage(page, 'هلا')
  await page.locator('.reply').first().waitFor()
  await waitIdle(page)
  const c = calls('claude', 'chat').at(-1)
  assert.equal(c.email, 'vs@example.com')
  assert.equal(c.args[c.args.indexOf('--setting-sources') + 1], '')
  assert.ok(c.args.includes('--strict-mcp-config') && c.args.includes('--disable-slash-commands'))
  assert.ok((await replies(page)).length >= 1)
  const { id } = await profile('anthropic')
  assert.deepEqual(accounts('claude-accounts'), [])
  await assert.rejects(page.evaluate((x) => window.jisr.profiles.update(x, { tools: true }), id), /إضافاته تبقى هناك/)
  await assert.rejects(page.evaluate((x) => window.jisr.plugins.install(x, 'a@b'), id), /تبقى هناك/)
  assert.equal(readFileSync(join(home, '.claude', '.credentials.json'), 'utf8'), SECRET)
  assert.deepEqual(readdirSync(join(home, '.claude')), ['.credentials.json'])
})

test('مربوط من قبل: ما ينربط مرتين', async () => {
  await choose(CLAUDE)
  await page.locator('.plan-form input').fill('ثاني')
  await page.waitForFunction(() => !document.querySelector('.plan-form [type=submit]').disabled)
  assert.equal(await page.getByRole('button', { name: OWN }).count(), 0)
})

test('ChatGPT: نفس الشيء، وملف إعدادات Codex حقك ما يتغير', async () => {
  mkdirSync(join(home, '.codex'))
  writeFileSync(join(home, '.codex', 'config.toml'), TOML)
  writeFileSync(join(home, '.codex', 'fake-account.json'), JSON.stringify({ email: 'gpt@example.com', plan: 'plus' }))
  await choose(GPT)
  // بدون اسم: ضغطة وحدة تكفي.
  await page.getByRole('button', { name: OWN }).click()
  await toast('ربطت ChatGPT · VS Code')
  const p = await profile('openai')
  assert.deepEqual([p.own, p.email, p.hasKey], [true, 'gpt@example.com', true])
  assert.equal(calls('codex', 'login').length, 0)
  const s = calls('codex', 'start').at(-1)
  assert.equal(s.home, join(home, '.codex'))
  const set = s.args.filter((_, i) => s.args[i - 1] === '-c')
  for (const want of ['model_provider="openai"', 'web_search="disabled"', 'approval_policy="never"', 'sandbox_mode="read-only"', 'features.shell_tool=false', 'features.apps=false', 'features.plugins=false', 'agents.enabled=false']) assert.ok(set.includes(want), want)
  assert.ok(!set.some((x) => /credentials_store/.test(x)), 'مكان حفظ الدخول يبقى على اختيارك')
  assert.equal(readFileSync(join(home, '.codex', 'config.toml'), 'utf8'), TOML)
  assert.deepEqual(accounts('codex-accounts'), [])
})

test('بدّلت حسابك في VS Code: يظهر الجديد بعد ما تفتح جسر من جديد', async () => {
  // وعندك نفس الحساب الجديد مربوط هنا بدخول عادي.
  writeFileSync(join(fakes.claude, 'browser.json'), JSON.stringify({ email: 'other@example.com', plan: 'max' }))
  const normal = await page.evaluate(() => window.jisr.plans.signIn({ provider: 'anthropic', name: 'عادي' }))
  vscode('other@example.com')
  await j.close({ keep: true })
  j = await startJisr({ ...options, dir: j.base, mock: j.mock })
  page = j.page
  await until(page, async () => (await window.jisr.profiles.list()).some((p) => p.own && p.email === 'other@example.com'))
  // تدخل العادي من جديد: يبقى، وما ينحذف مجلده بسبب حساب VS Code.
  writeFileSync(join(fakes.claude, 'browser.json'), JSON.stringify({ email: 'other@example.com', plan: 'max' }))
  const out = calls('claude', 'logout').length
  const p = await page.evaluate((id) => window.jisr.plans.signIn({ provider: 'anthropic', id }), normal.id)
  assert.deepEqual([p.hasKey, calls('claude', 'logout').length, accounts('claude-accounts')], [true, out, [normal.id]])
  await page.evaluate((id) => window.jisr.profiles.remove(id), normal.id)
})

test('فك الربط: دخولك في VS Code يبقى، وتقدر تربطه مرة ثانية', async () => {
  await page.getByRole('button', { name: 'الإعدادات', exact: true }).click()
  await page.getByRole('button', { name: 'الحسابات والتحويل' }).click()
  const out = calls('claude', 'logout').length
  for (const label of ['حذف Claude · حقي', 'حذف ChatGPT · VS Code']) {
    await page.getByRole('button', { name: label }).click()
    assert.match(await page.getByRole('dialog').innerText(), /دخولك في VS Code واشتراكك والمحادثات تبقى/)
    await page.getByRole('dialog').getByRole('button', { name: 'حذف' }).click()
    await page.getByRole('dialog').waitFor({ state: 'detached' })
  }
  await until(page, async () => (await window.jisr.profiles.list()).length === 0)
  assert.deepEqual([calls('claude', 'logout').length, calls('codex', 'logout').length], [out, 0])
  assert.ok(existsSync(join(home, 'fake-account.json')) && existsSync(join(home, '.codex', 'fake-account.json')))
  assert.equal(readFileSync(join(home, '.codex', 'config.toml'), 'utf8'), TOML)
  assert.deepEqual(await page.evaluate(() => window.jisr.plans.ready('anthropic')), { program: true, own: true })
})

test('ما صار أي خطأ', () => {
  // رفض تركيب إضافة ورفض إعدادها مقصودة فوق.
  assert.deepEqual([j.problems, mainErrors(j.mainLog)], [[], []])
})
