// تطبيقات حساب ChatGPT وإضافاته داخل جسر، مع برنامج Codex وهمي. بدون إنترنت ولا ذكاء حقيقي.

import { after, before, test } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { contrastFailures } from './helpers/checks.mjs'
import { mainErrors, replies, sendMessage, sleep, startJisr, until, waitIdle } from './helpers/app.mjs'

const box = mkdtempSync(join(tmpdir(), 'jisr-apps-'))
const write = (f, o) => writeFileSync(join(box, f), JSON.stringify(o))
const log = () => (existsSync(join(box, 'log.jsonl')) ? readFileSync(join(box, 'log.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l)) : [])
const chats = () => log().filter((l) => l.kind === 'chat')
const schema = { type: 'object', properties: { to: { type: 'string' } } }
const appTool = (name, id) => [name, { name, description: `${name} tool`, inputSchema: schema, _meta: { connector_id: id } }]
const hosted = (tools) => ({ name: 'codex_apps', pluginId: null, environmentId: null, tools: Object.fromEntries(tools) })

let j, page, id, home
const names = () => chats().at(-1).params.dynamicTools?.map((t) => t.name) ?? []
const modal = () => page.getByRole('dialog')
async function say(text, answer) {
  const n = await page.locator('.reply').count()
  await sendMessage(page, text)
  let shown = ''
  if (answer) {
    await modal().waitFor()
    shown = await modal().textContent()
    await modal().getByRole('button', { name: answer }).click()
  }
  await page.waitForFunction((n) => document.querySelectorAll('.reply').length > n, n)
  await waitIdle(page)
  return { text: (await replies(page)).at(-1).text, shown }
}
const use = (name, input = {}) => `[use:${name} ${JSON.stringify(input)}]`
const openExtras = async () => {
  await page.getByRole('button', { name: 'الإعدادات' }).first().click()
  await page.getByRole('button', { name: 'الإضافات', exact: true }).click()
}

before(async () => {
  write('control.json', {})
  write('browser.json', { email: 'me@example.com', plan: 'plus' })
  j = await startJisr({ seed: null, codex: fileURLToPath(new URL('./helpers/fake-codex.mjs', import.meta.url)), env: { JISR_FAKE_CODEX: box } })
  page = j.page
  id = (await page.evaluate(() => window.jisr.plans.signIn({ provider: 'openai', name: 'حقي' }))).id
  home = join(j.userData, 'codex-accounts', id)
  // أدوات البناء مفحوصة في ملف 25. هنا أدوات التطبيقات لحالها.
  for (const f of ['files', 'terminal']) await page.evaluate((f) => window.jisr.extras.set(f, false), f)
  const skill = join(home, 'plugins', 'writer', 'SKILL.md')
  mkdirSync(join(skill, '..'), { recursive: true })
  writeFileSync(skill, '# اكتب بالعربي')
  writeFileSync(join(box, 'outside.md'), 'سر برا')
  write('control.json', {
    cloud: {
      apps: [
        { id: 'c_gmail', runtimeName: 'Gmail', enabled: true, callable: true },
        { id: 'c_notion', runtimeName: 'Notion', enabled: true, callable: true }
      ],
      plugins: [
        { id: 'writer@openai', name: 'writer', installed: true, enabled: true, availability: 'AVAILABLE', interface: { displayName: 'Writer' } },
        { id: 'gone@openai', name: 'gone', installed: false, enabled: false, availability: 'AVAILABLE', interface: null }
      ],
      skills: [
        { name: 'writer:arabic', description: 'Arabic style', path: skill, enabled: true, pluginId: 'writer@openai' },
        { name: 'writer:trick', description: 'x', path: join(box, 'outside.md'), enabled: true, pluginId: 'writer@openai' },
        { name: 'mine', description: 'local skill', path: skill, enabled: true, pluginId: null }
      ],
      servers: [
        hosted([appTool('gmail_send', 'c_gmail'), appTool('gmail.search', 'c_gmail'), appTool('broken', 'c_notion'), appTool('ghost', 'c_unknown')]),
        { name: 'writersrv', pluginId: 'writer@openai', environmentId: 'local', tools: { 'fix it': { name: 'fix it', inputSchema: { type: 'object' } } } },
        { name: 'stranger', pluginId: null, environmentId: null, tools: { bad: { name: 'bad', inputSchema: { type: 'object' } } } }
      ]
    }
  })
  await page.reload()
  await page.waitForSelector('.account-btn')
})
after(async () => {
  await j?.close()
  await sleep(300)
  rmSync(box, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 })
})

test('متوقفة لين تشغّلها: Codex يشتغل بدون تطبيقات، والرد بدون أدواتها', async () => {
  await say('السلام عليكم')
  assert.deepEqual(names(), [])
  assert.ok(log().filter((l) => l.kind === 'start').every((l) => /apps = false\nplugins = false/.test(l.config)))
  assert.deepEqual(await page.evaluate((id) => window.jisr.plugins.list(id), id), { plugins: [], servers: [] })
})

test('تشغّلها: تجي تطبيقاتك وإضافاتك من ChatGPT وحدها', async () => {
  await openExtras()
  await page.getByRole('switch', { name: /يستخدم تطبيقاته/ }).click()
  await page.locator('.plugin-rows li', { hasText: 'Writer' }).waitFor()
  assert.deepEqual(await page.locator('.plugin-manager .plugin-rows li').allTextContents(), ['Gmail', 'Notion', 'Writer'])
  assert.ok(log().some((l) => l.kind === 'sync'))
  assert.match(log().findLast((l) => l.kind === 'start').config, /apps = true\nplugins = true/)
  assert.deepEqual(await contrastFailures(page), [])
  await page.locator('.back-link').click()
})

test('ChatGPT يستخدمها، وكل أداة بموافقتك، والمحادثة نفسها تبقى معزولة', async () => {
  const no = await say(use('gpt_Gmail__send', { to: 'أحمد' }), 'ارفض')
  assert.deepEqual(names(), ['gpt_Gmail__search', 'gpt_Gmail__send', 'gpt_Notion__broken', 'gpt_Writer__fix_it', 'read_skill'])
  assert.equal(chats().at(-1).params.isolatedDynamicTools, true)
  assert.match(no.shown, /حقي يبي يستخدم Gmail · send/)
  assert.match(no.shown, /أحمد/)
  assert.match(no.text, /declined/)
  assert.equal(log().filter((l) => l.kind === 'app').length, 0)

  const yes = await say(use('gpt_Gmail__send', { to: 'أحمد' }), 'اسمح هذه المرة')
  assert.match(yes.text, /استخدم Gmail · send\s+رجع لي: من gmail_send/)
  assert.deepEqual(log().findLast((l) => l.kind === 'app').args, { to: 'أحمد' })
  assert.match((await say(use('gpt_Writer__fix_it'), 'اسمح دائمًا')).text, /من fix it/)
  assert.match((await say(use('gpt_Writer__fix_it'))).text, /من fix it/)
  assert.match((await say(use('gpt_Notion__broken'), 'اسمح هذه المرة')).text, /app says no/)
})

test('تعليمات الإضافة تنقرأ من مجلدها فقط، ومهارات جهازك الخاصة ما تنرسل', async () => {
  assert.match((await say(use('read_skill', { name: 'writer:arabic' }))).text, /اكتب بالعربي/)
  for (const name of ['writer:trick', 'mine']) assert.match((await say(use('read_skill', { name }))).text, /must be one of: writer:arabic/)
})

test('توقّف تطبيقًا لحاله: أدواته تختفي ويبقى الباقي', async () => {
  await openExtras()
  const gmail = page.getByRole('switch', { name: 'Gmail' })
  await gmail.click()
  await until(page, () => document.querySelector('.plugin-manager [role=switch][aria-label=Gmail]')?.getAttribute('aria-checked') === 'false')
  await page.getByRole('button', { name: 'زامن الآن' }).click()
  await page.waitForFunction(() => [...document.querySelectorAll('.plugin-sync')].every((b) => !b.disabled))
  assert.equal(await gmail.getAttribute('aria-checked'), 'false', 'تبقى متوقفة بعد المزامنة')
  await page.locator('.back-link').click()
  await say('مرحبا')
  assert.deepEqual(names(), ['gpt_Notion__broken', 'gpt_Writer__fix_it', 'read_skill'])
  await page.evaluate((id) => window.jisr.plugins.set(id, 'c_gmail', 'enable'), id)
  await assert.rejects(page.evaluate((id) => window.jisr.plugins.set(id, 'c_gmail', 'uninstall'), id), /ChatGPT نفسه/)
})

test('أدوات كثيرة: يبحث ثم يستخدم، والموافقة على الأداة الحقيقية', async () => {
  const c = JSON.parse(readFileSync(join(box, 'control.json'), 'utf8'))
  c.cloud.servers[0] = hosted([appTool('gmail_send', 'c_gmail'), ...Array.from({ length: 40 }, (_, i) => appTool(`page_${i}`, 'c_notion'))])
  write('control.json', c)
  await page.evaluate((id) => window.jisr.plugins.list(id), id)
  const found = await say(use('find_app_tools', { query: 'send gmail' }))
  assert.deepEqual(names(), ['find_app_tools', 'use_app_tool', 'read_skill'])
  assert.match(found.text, /gpt_Gmail__send/)
  const r = await say(use('use_app_tool', { name: 'gpt_Gmail__send', input: { to: 'سعد' } }), 'اسمح هذه المرة')
  assert.match(r.shown, /Gmail · send/)
  assert.match(r.text, /استخدم Gmail · send\s+رجع لي: من gmail_send/)
  assert.deepEqual(log().findLast((l) => l.kind === 'app').args, { to: 'سعد' })
  assert.match((await say(use('use_app_tool', { name: 'run_command', input: { command: 'dir' } }))).text, /Unknown tool/)
})

test('تعذّرت المزامنة: رسالة واضحة، والرد يمشي بدونها', async () => {
  write('control.json', { ...JSON.parse(readFileSync(join(box, 'control.json'), 'utf8')), cloudDown: true })
  await assert.rejects(page.evaluate((id) => window.jisr.plugins.list(id), id), /ما قدرت أجيب إضافات ChatGPT/)
  assert.match((await say('كيف الحال')).text, /كيف الحال/)
  assert.deepEqual(names(), [])
})

test('توقّفها كلها: يرجع مثل أول، ولا يبقى ملف ولا خطأ', async () => {
  await page.evaluate((id) => window.jisr.profiles.update(id, { tools: false }), id)
  await say('آخر وحدة')
  assert.match(log().findLast((l) => l.kind === 'start').config, /apps = false\nplugins = false/)
  await page.evaluate((id) => window.jisr.profiles.remove(id), id)
  assert.deepEqual(readdirSync(join(j.userData, 'codex-accounts')), ['empty'])
  assert.deepEqual([j.problems, mainErrors(j.mainLog)], [[], []])
})
