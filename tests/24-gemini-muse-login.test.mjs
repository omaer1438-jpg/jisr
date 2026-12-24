// حساب Gemini وحساب Muse بتسجيل الدخول، عبر برنامجين وهميين. بدون أي اتصال.

import { after, before, test } from 'node:test'
import assert from 'node:assert/strict'
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { contrastFailures } from './helpers/checks.mjs'
import { mainErrors, replies, root, sendMessage, sleep, startJisr, until, waitIdle } from './helpers/app.mjs'

const dir = mkdtempSync(join(tmpdir(), 'jisr-fake-acp-'))
const program = join(root, 'tests/helpers/fake-acp.mjs')
const museProgram = join(dir, 'muse.mjs')
let j, page
before(async () => {
  copyFileSync(program, museProgram)
  j = await startJisr({ agy: program, muse: museProgram, env: { JISR_TEST_INSTALL: program, JISR_FAKE_ACP: dir, GEMINI_API_KEY: 'leak', META_API_KEY: 'leak', OPENAI_API_KEY: 'leak', GITHUB_TOKEN: 'leak' } })
  page = j.page
})
after(async () => {
  await j?.close()
  await sleep(300)
  rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 })
})

const log = (kind, who) =>
  (existsSync(join(dir, 'log.jsonl')) ? readFileSync(join(dir, 'log.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l)) : []).filter((x) => x.kind === kind && (!who || x.who === who))
const control = (o) => writeFileSync(join(dir, 'control.json'), JSON.stringify(o))
const box = () => page.locator('.modal')
const add = async (name) => {
  await page.getByRole('region', { name: 'الحسابات' }).getByRole('button', { name: 'إضافة حساب' }).click()
  await box().locator('.account-choice', { hasText: name }).click()
}
const profile = (provider) => page.evaluate(async (p) => (await window.jisr.profiles.list()).find((x) => x.provider === p && x.kind === 'plan'), provider)
const use = async (id) => {
  const at = await page.evaluate(async (x) => (await window.jisr.profiles.list()).findIndex((p) => p.id === x), id)
  await page.locator('.account-btn').nth(at).click()
}
const fresh = async () => {
  await page.locator('.new-chat').click()
  await until(page, () => document.querySelectorAll('.reply').length === 0)
}
const say = async (text) => {
  await sendMessage(page, text)
  await waitIdle(page)
  return (await replies(page)).at(-1)
}

test('Gemini: رابط Google والرمز، والرمز الغلط ما يضيف شيء', async () => {
  await add('Gemini')
  assert.match(await box().innerText(), /تسجّل دخولك بحساب Google/)
  assert.deepEqual(await contrastFailures(page), [])
  await box().getByRole('button', { name: 'سجّل الدخول', exact: true }).click()
  await box().getByLabel('الرمز من صفحة Google').fill('bad-code')
  assert.deepEqual(await contrastFailures(page), [])
  await until(page, () => ![...document.querySelectorAll('.modal button')].find((b) => b.textContent.includes('انسخ الرابط')).disabled)
  await box().getByRole('button', { name: 'أرسل الرمز' }).click()
  await page.locator('.toast', { hasText: 'الرمز غلط أو انتهى وقته' }).waitFor()
  assert.equal(await profile('google'), undefined)
  // ما دخل: ما نسجّل خروج، لأن دخول Google واحد للجهاز كله ويمكن تستخدمه برا جسر.
  assert.equal(log('start').filter((x) => x.args[0] === 'logout').length, 0)

  await box().getByRole('button', { name: 'سجّل الدخول', exact: true }).click()
  await box().getByLabel('الرمز من صفحة Google').fill('good-code')
  await until(page, () => ![...document.querySelectorAll('.modal button')].find((b) => b.textContent.includes('انسخ الرابط')).disabled)
  await box().getByRole('button', { name: 'أرسل الرمز' }).click()
  await box().waitFor({ state: 'detached' })
  const p = await profile('google')
  assert.equal(p.model, 'gemini-4-neon')
  assert.deepEqual(p.models.map((m) => [m.id, m.label, m.efforts]), [
    ['gemini-4-neon', 'Gemini 4 Neon', ['low', 'high', 'xhigh']],
    ['gemini-3.1-pro', 'Gemini 3.1 Pro', ['low', 'high']]
  ])
})

test('Muse: يفتح رابط Meta ويعرض رمز المطابقة، ويكمل بعد موافقتك', async () => {
  await add('Muse')
  await box().getByRole('button', { name: 'سجّل الدخول', exact: true }).click()
  await box().locator('.plan-match', { hasText: 'ABCD-1234' }).waitFor()
  assert.deepEqual(await contrastFailures(page), [])
  writeFileSync(join(dir, 'browser.json'), '{}')
  await box().waitFor({ state: 'detached' })
  const p = await profile('meta')
  assert.deepEqual(p.models.map((m) => [m.id, m.label]), [['muse-spark-1.3', 'Muse Spark 1.3'], ['muse-spark-1.2', 'Muse Spark 1.2']])
})

test('البرنامجان مقفولان: بدون ملفات ولا طرفية ولا مفاتيح من الجهاز، ومجلد فاضي', () => {
  const agy = log('start', 'agy').filter((x) => x.args[0] === 'acp')
  const muse = log('start', 'muse').filter((x) => x.args[0] === 'acp')
  assert.ok(agy.length && muse.length)
  for (const x of [...agy, ...muse]) {
    assert.deepEqual(x.leaked, [])
    assert.match(x.cwd, /acp-accounts[\\/]empty$/)
    assert.match(x.home, /acp-accounts[\\/][0-9a-f-]{36}$/)
  }
  for (const x of agy) {
    assert.deepEqual(x.args, ['acp', '--agent', 'jisr', '--disable-telemetry'])
    assert.match(x.agent, /excludeDefaultComponents: true/)
    assert.doesNotMatch(x.agent, /^tools:/m)
    assert.ok(['command(*)', 'read_file(*)', 'write_file(*)'].every((d) => JSON.parse(x.settings).permissions.deny.includes(d)))
  }
  for (const x of muse) for (const flag of ['--disable-shell', '--disable-write', '--no-session-log']) assert.ok(x.args.includes(flag), flag)
  for (const x of muse) assert.equal(x.args[x.args.indexOf('--contributor-mode') + 1], 'off')
})

test('Gemini يرد، ويتذكر الجلسة: الرسالة الثانية ترسل الجديد بس', async () => {
  await use((await profile('google')).id)
  await fresh()
  assert.equal((await say('أول رسالة')).text, 'رد Gemini على: «أول رسالة»')
  assert.equal((await say('ثاني رسالة')).text, 'رد Gemini على: «ثاني رسالة»')
  const [a, b] = log('chat', 'agy').slice(-2)
  assert.equal(a.session, b.session)
  assert.deepEqual([a.text, b.text, b.before], ['أول رسالة', 'ثاني رسالة', 1])
  assert.match(log('session', 'agy').at(-1).params._meta.antigravity.systemPrompt.append, /You are Gemini, replying inside Jisr/)
})

test('تغيّر النموذج والجهد: جلسة جديدة بالمحادثة كاملة', async () => {
  const { id } = await profile('google')
  await page.evaluate((x) => window.jisr.profiles.update(x, { model: 'gemini-3.1-pro', effort: 'low' }), id)
  await say('ثالث رسالة')
  const c = log('chat', 'agy').at(-1)
  assert.deepEqual([c.model, c.effort, c.before], ['gemini-3.1-pro', 'low', 0])
  assert.match(c.text, /\[المستخدم\]\nأول رسالة\n\n\[Gemini\]\nرد Gemini على/)
})

test('أدوات جسر توصل Gemini، وتسألك قبل الكتابة في كل رد، وأدوات البرنامج نفسه مرفوضة', async () => {
  const project = join(j.base, 'مشروع')
  mkdirSync(project)
  writeFileSync(join(project, 'a.txt'), 'محتوى الملف')
  await j.app.evaluate(({ dialog }, p) => {
    dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [p] })
  }, project)
  await page.evaluate(() => window.jisr.extras.addFolder())
  const call = (name, input) => `[use:${name} ${JSON.stringify(input)}]`

  const read = await say(call('read_file', { path: 'a.txt' }))
  assert.match(read.text, /لحظة\.[\s\S]*استخدم قراءة ملف a\.txt[\s\S]*محتوى الملف/)
  const s = log('session', 'agy').at(-1)
  assert.ok(s.tools.includes('write_file'))
  assert.match(s.params._meta.antigravity.systemPrompt.append, /ServerName "jisr"[\s\S]*## write_file[\s\S]*"properties"/)

  // نفس الجلسة، رد ثانٍ: السؤال يطلع لك أنت، والرفض يمنع.
  for (const [answer, file] of [['ارفض', 'no.txt'], ['اسمح هذه المرة', 'yes.txt']]) {
    await sendMessage(page, call('write_file', { path: file, content: 'x' }))
    await page.getByRole('dialog').getByRole('button', { name: answer, exact: true }).click()
    await waitIdle(page)
    assert.equal(existsSync(join(project, file)), file === 'yes.txt')
  }
  assert.equal(log('chat', 'agy').at(-1).session, s.id)

  // انتهى الرد: الرابط ما ينفذ شيء.
  const late = await fetch(s.params.mcpServers[0].url, {
    method: 'POST',
    headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'read_file', arguments: { path: 'a.txt' } } })
  })
  assert.match(await late.text(), /This reply has ended/)

  await say('جرّب [permission]')
  assert.deepEqual(log('permission').at(-1).answer, { outcome: { outcome: 'selected', optionId: 'no' } })
})

test('Muse: التعليمات مع أول رسالة، والجهد وقت التشغيل، ويقول إنه يجهّز', async () => {
  const { id } = await profile('meta')
  await page.evaluate((x) => window.jisr.profiles.update(x, { effort: 'high' }), id)
  await use(id)
  await fresh()
  control({ slowStart: 1500 })
  await sendMessage(page, 'هلا')
  await page.locator('.reply .pulse', { hasText: 'يجهّز Muse' }).waitFor()
  await waitIdle(page)
  control({})
  assert.equal((await replies(page)).at(-1).text, 'رد Muse على: «هلا»')
  const c = log('chat', 'muse').at(-1)
  assert.equal(c.effort, 'high')
  assert.match(c.text, /^<instructions>\n[\s\S]*You are Muse[\s\S]*<\/instructions>\n\nهلا$/)
  assert.deepEqual(log('session', 'muse').at(-1).params.mcpServers, [])
  await say('ثانية')
  assert.equal(log('chat', 'muse').at(-1).text, 'ثانية')

  // نموذج ثانٍ: نفس البرنامج، بدون تشغيل جديد.
  const starts = () => log('start', 'muse').filter((x) => x.args[0] === 'acp').length
  const before = starts()
  const model = (m) => page.evaluate(([x, m]) => window.jisr.profiles.update(x, { model: m }), [id, m])
  await model('muse-spark-1.2')
  await say('ثالثة')
  assert.deepEqual([log('chat', 'muse').at(-1).model, starts()], ['muse-spark-1.2', before])
  // برنامج ما يبدّل النموذج وهو شغال: يشتغل من جديد بالنموذج اللي اخترته، مو بغيره.
  control({ fixedModel: true })
  await fresh()
  await say('رابعة')
  assert.deepEqual([log('chat', 'muse').at(-1).model, starts()], ['muse-spark-1.2', before + 1])
  assert.ok(log('start', 'muse').at(-1).args.includes('muse-spark-1.2'))
  control({})
})

test('إيقاف وسط الرد، والبرنامج يطيح: المحادثة تكمل بعدها كاملة', async () => {
  await use((await profile('google')).id)
  await fresh()
  await sendMessage(page, 'كلام طويل واجد [slow]')
  await until(page, () => (document.querySelector('.reply .reply-body')?.innerText ?? '').includes('رد Gemini'))
  await page.getByRole('button', { name: 'إيقاف' }).click()
  await waitIdle(page)
  await sleep(700)
  assert.equal(log('cancelled', 'agy').length, 1)
  assert.match((await say('[crash]')).text, /توقف Antigravity فجأة/)
  assert.equal((await say('رجعت')).text, 'رد Gemini على: «رجعت»')
  assert.match(log('chat', 'agy').at(-1).text, /كلام طويل واجد/)
})

test('توقفه وهو يجهّز: يوقف فورًا', async () => {
  await fresh()
  control({ slowStart: 20_000 })
  await sendMessage(page, 'هلا')
  await until(page, () => !!document.querySelector('.send-stop'))
  await sleep(600)
  const t = Date.now()
  await page.getByRole('button', { name: 'إيقاف' }).click()
  await waitIdle(page, 5_000)
  assert.ok(Date.now() - t < 5_000)
  control({})
})

test('نموذج ثانٍ ما يرد باسم اللي اخترته، والنت المقطوع ما يطلّعك من حسابك', async () => {
  const { id } = await profile('google')
  await fresh()
  control({ otherModel: true })
  assert.match((await say('هلا')).text, /النموذج «gemini-3\.1-pro» غير متاح لحسابك/)
  control({ offline: true })
  // برنامج جديد يحتاج يثبت دخوله من أول.
  await say('[crash]')
  assert.match((await say('هلا')).text, /لا يستجيب الآن، أو الإنترنت مقطوع/)
  assert.equal((await profile('google')).hasKey, true)
  control({})
  assert.match((await say('⚠ error في النص')).text, /⚠ error في النص/)
  assert.equal((await profile('google')).id, id)
})

test('انحذف برنامج Muse: زر الدخول يثبّته من جديد ويفتح صفحة Meta، وما يقول «انربط» وهو ناقص', async () => {
  const { id, hasKey } = await profile('meta')
  assert.equal(hasKey, true)
  rmSync(museProgram)
  // جهد ثانٍ يحتاج تشغيل جديد للبرنامج.
  await page.evaluate((x) => window.jisr.profiles.update(x, { effort: 'low' }), id)
  await use(id)
  await fresh()
  await sendMessage(page, 'هلا')
  await until(page, async (x) => (await window.jisr.profiles.list()).some((p) => p.id === x && !p.hasKey), id)
  const before = log('authenticate', 'muse').length
  writeFileSync(join(dir, 'browser.json'), '{}')
  const p = await page.evaluate((x) => window.jisr.plans.signIn({ provider: 'meta', id: x, install: true }), id)
  assert.deepEqual([p.hasKey, existsSync(museProgram), log('authenticate', 'muse').length], [true, true, before + 1])
  assert.equal((await say('رجعت')).text, 'رد Muse على: «رجعت»')
  await use((await profile('google')).id)
  await fresh()
})

test('الحد، والدخول المنتهي: رسالة واضحة، وزر دخول من جديد', async () => {
  await page.evaluate(() => window.jisr.settings.set({ autoFallback: false, resumeWhenBack: false }))
  control({ error: { message: 'generating: Error 429, Message: You exceeded your current quota, Status: RESOURCE_EXHAUSTED' } })
  assert.match((await say('هلا')).text, /وصل هذا الحساب لحد الاستخدام في Gemini/)
  control({ error: { message: 'generating: Error 401, Message: invalid credentials, Status: UNAUTHENTICATED' } })
  assert.match((await say('هلا')).text, /انتهى تسجيل دخول هذا الحساب/)
  assert.equal((await profile('google')).hasKey, false)

  await use((await profile('meta')).id)
  control({ error: { code: -32000, message: 'your login was rejected' } })
  assert.match((await say('هلا')).text, /انتهى تسجيل دخول هذا الحساب/)
  control({})
})

test('الإعدادات: الحسابان بأسمائهما، وحساب Google ثانٍ مرفوض بسببه', async () => {
  await page.getByRole('button', { name: 'الإعدادات' }).first().click()
  assert.equal(await page.getByRole('button', { name: 'سجّل الدخول من جديد' }).count(), 2)
  assert.deepEqual(await contrastFailures(page), [])
  await page.getByRole('button', { name: 'اربط حساب Gemini (بحساب Google)' }).click()
  await page.locator('.plan-form input').fill('ثاني')
  await page.getByRole('button', { name: 'سجّل الدخول', exact: true }).click()
  await page.locator('.toast', { hasText: 'يحفظ دخول حساب واحد بس' }).waitFor()
})

test('رابط دخول غريب ما ينفتح، وحذف الحساب يسجّل خروجه ويمسح مجلده', async () => {
  const { id } = await profile('google')
  const home = log('start', 'agy').at(-1).home
  await page.evaluate((x) => window.jisr.profiles.remove(x), id)
  assert.ok(log('start').some((x) => x.args[0] === 'logout'))
  assert.equal(existsSync(home), false)
  control({ loginUrl: 'https://accounts.google.com.evil.example/x' })
  const e = await page.evaluate(() => window.jisr.plans.signIn({ provider: 'google', name: 'x' }).then(() => '', (x) => String(x.message ?? x)))
  assert.match(e, /رابط الدخول غير متوقع/)
  control({})
})

test('تلغي بعد الدخول وهو يجيب النماذج: ما ينضاف شيء، ومجلده ينمسح', async () => {
  control({ slowStart: 20_000 })
  const adding = page.evaluate(() => window.jisr.plans.signIn({ provider: 'google', name: 'ملغي' }).then(() => 'added', (x) => String(x.message ?? x)))
  await sleep(1200)
  await page.evaluate(() => window.jisr.plans.submitCode('good-code'))
  await sleep(1200)
  await page.evaluate(() => window.jisr.plans.cancel())
  assert.match(await adding, /ألغيت تسجيل الدخول/)
  control({})
  assert.equal(await profile('google'), undefined)
  assert.equal(existsSync(log('start', 'agy').at(-1).home), false)
})

test('سؤال موافقة وسط تسجيل الدخول: النافذة ترجع مثل ما هي', async () => {
  await page.getByRole('button', { name: 'رجوع للمحادثات' }).click()
  await page.locator('.account-btn').first().click()
  await fresh()
  await add('Gemini')
  await box().getByRole('button', { name: 'سجّل الدخول', exact: true }).click()
  await box().getByLabel('الرمز من صفحة Google').fill('نص')
  // محادثة ثانية تطلب أداة وأنت في نافذة الدخول.
  await j.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].webContents.send('jisr:event', { type: 'approvals', list: [{ id: 'x', threadId: 't', profileId: 'p', tool: 'mcp__jisr__write_file', input: '' }] }))
  await page.getByRole('dialog', { name: 'تسمح لهذه الأداة؟' }).waitFor()
  await page.keyboard.press('Escape')
  await j.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].webContents.send('jisr:event', { type: 'approvals', list: [] }))
  assert.equal(await box().getByLabel('الرمز من صفحة Google').inputValue(), 'نص')
  await page.keyboard.press('Escape')
  await box().waitFor({ state: 'detached' })
})

test('ما صار أي خطأ', () => {
  assert.deepEqual([j.problems, mainErrors(j.mainLog)], [[], []])
})
