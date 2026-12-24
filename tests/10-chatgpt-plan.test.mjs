// اشتراك ChatGPT عبر برنامج Codex وهمي. لا دخول حقيقي ولا ذكاء اصطناعي حقيقي.

import { after, before, test } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { contrastFailures } from './helpers/checks.mjs'
import { mainErrors, replies, root, sendMessage, sleep, startJisr, until, waitIdle } from './helpers/app.mjs'

const fake = mkdtempSync(join(tmpdir(), 'jisr-fake-codex-'))
const claudeFake = mkdtempSync(join(tmpdir(), 'jisr-fake-claude-'))
const codex = join(root, 'tests', 'helpers', 'fake-codex.mjs')
const claude = join(root, 'tests', 'helpers', 'fake-claude.mjs')
const control = (o) => writeFileSync(join(fake, 'control.json'), JSON.stringify(o))
const browser = (o = { email: 'me@example.com', plan: 'plus' }) => writeFileSync(join(fake, 'browser.json'), JSON.stringify(o))
const calls = (kind = 'chat') =>
  existsSync(join(fake, 'log.jsonl'))
    ? readFileSync(join(fake, 'log.jsonl'), 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l)).filter((l) => l.kind === kind)
    : []
const clearLog = () => rmSync(join(fake, 'log.jsonl'), { force: true })

const options = { seed: null, claude, fake: claudeFake, codex, env: { JISR_FAKE_CODEX: fake, OPENAI_API_KEY: 'sk-leak', CODEX_API_KEY: 'leak' } }
let j
let page
before(async () => {
  control({})
  j = await startJisr(options)
  page = j.page
})
after(async () => {
  await j?.close()
  await j?.mock.close()
  if (j) rmSync(j.base, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 })
  for (const d of [fake, claudeFake]) rmSync(d, { recursive: true, force: true })
})

const profiles = () => page.evaluate(() => window.jisr.profiles.list())
const gpt = async () => (await profiles()).find((p) => p.provider === 'openai' && p.kind === 'plan')
const accountsDir = () => join(j.userData, 'codex-accounts')
const homes = () => (existsSync(accountsDir()) ? readdirSync(accountsDir()).filter((d) => /^[0-9a-f-]{36}$/.test(d)) : [])
const toast = (text) => page.waitForFunction((t) => [...document.querySelectorAll('.toast span')].some((e) => e.textContent.includes(t)), text)
const LINK = /اربط اشتراك ChatGPT/
const openSettings = async () => {
  if (await page.locator('.settings').count()) return
  await page.getByRole('button', { name: 'الإعدادات', exact: true }).click()
  await page.waitForSelector('.settings')
  await page.getByRole('button', { name: 'الحسابات والتحويل' }).click()
}
const openMain = async () => {
  if (await page.locator('.settings').count()) await page.getByRole('button', { name: 'رجوع للمحادثات' }).click()
  await page.waitForSelector('.app')
}
const startLink = async (name) => {
  await openSettings()
  if (!(await page.locator('.plan-form').count())) await page.getByRole('button', { name: LINK }).click()
  await page.locator('.plan-form input').fill(name)
  await page.getByRole('button', { name: 'سجّل الدخول', exact: true }).click()
  await page.waitForSelector('.plan-wait')
  await page.waitForFunction(() => !document.querySelector('.plan-wait .btn').disabled)
}
const newThread = async () => {
  await openMain()
  await page.locator('.new-chat').click()
  await page.waitForFunction(() => document.querySelector('.header-title')?.textContent === 'محادثة جديدة')
}
const say = async (text) => {
  const before = await page.locator('.reply').count()
  await sendMessage(page, text)
  await page.waitForFunction((n) => document.querySelectorAll('.reply').length > n, before)
  await waitIdle(page)
}

test('إلغاء الدخول وفشله ورابط غريب: ما يبقى حساب ولا مجلد', async () => {
  await startLink('حقي')
  assert.match(await page.locator('.plan-wait').textContent(), /صفحة الدخول من OpenAI نفسها/)
  assert.equal(await page.locator('.plan-wait input').count(), 0, 'ما فيه خانة رمز مع ChatGPT')
  assert.deepEqual(await contrastFailures(page), [])
  await page.locator('.plan-wait').getByRole('button', { name: 'إلغاء' }).click()
  await toast('ألغيت تسجيل الدخول.')
  assert.equal(calls('cancel').length, 1)

  await startLink('حقي')
  browser({ error: 'denied' })
  await toast('ما اكتمل تسجيل الدخول.')

  control({ authUrl: 'https://evil.example/login' })
  await page.getByRole('button', { name: 'سجّل الدخول', exact: true }).click()
  await toast('رابط الدخول غير متوقع، فما فتحته.')
  control({})
  assert.equal((await profiles()).length, 0)
  assert.deepEqual(homes(), [])

  // رسائل الخطأ الظاهرة ما تغطي زر الإرسال
  await openMain()
  const over = await page.evaluate(() => {
    const b = document.querySelector('button[aria-label="إرسال"]').getBoundingClientRect()
    return [...document.querySelectorAll('.toast')].map((x) => x.getBoundingClientRect()).map((r) => r.right > b.left && r.left < b.right && r.bottom > b.top && r.top < b.bottom)
  })
  assert.ok(over.length > 0 && !over.includes(true), JSON.stringify(over))
})

test('ربط الاشتراك من المتصفح: الإيميل والخطة والنماذج والاستخدام', async () => {
  control({ usage: { session: 23, week: 41 } })
  clearLog()
  await startLink('حقي')
  browser()
  await toast('ربطت ChatGPT · حقي.')
  await until(page, async () => (await window.jisr.profiles.list())[0]?.usage?.session?.percent === 23)
  const p = await gpt()
  assert.deepEqual([p.kind, p.provider, p.email, p.plan, p.model, p.hasKey], ['plan', 'openai', 'me@example.com', 'plus', 'gpt-main', true])
  assert.deepEqual(p.models.map((m) => m.label), ['GPT-Old', 'GPT-Main'], 'المخفية ما تظهر')
  await page.waitForFunction(() => document.querySelectorAll('.meter').length === 2)
  const row = await page.locator('.plan-details').textContent()
  assert.match(row, /me@example\.com/)
  assert.match(row, /Plus/)
  assert.match(row, /نافذة ٥ ساعاتباقي ٧٧٪/)
  assert.match(row, /الأسبوعباقي ٥٩٪/)
  assert.match(row, /آخر قراءة [٠-٩]+:[٠-٩]+/)
  assert.deepEqual(await contrastFailures(page), [])
  assert.match(await page.locator('.local-box').textContent(), /اشتراك ChatGPT يتصل به برنامج Codex نفسه بخوادم OpenAI/)

  const [s] = calls('start')
  assert.deepEqual(s.args, ['app-server'])
  assert.deepEqual(s.leaked, [], 'ما يوصله أي مفتاح أو إعداد OpenAI من البيئة')
  assert.equal(readdirSync(s.cwd).length, 0)
  assert.match(s.config, /cli_auth_credentials_store = "keyring"/)
  assert.match(s.config, /shell_tool = false/)
  await openMain()
  assert.equal(await page.locator('.account-usage').textContent(), 'باقي: ٥ ساعات ٧٧٪ · الأسبوع ٥٩٪', 'مثل تطبيق ChatGPT: الباقي، مو المستخدم')
})

test('اشتراك ChatGPT ثاني: ينربط بمجلده، ونفس الحساب مرتين مرفوض، وما فيه تحويل تلقائي بينهم', async () => {
  const first = await gpt()
  await startLink('الثاني')
  browser()
  await toast('هذا نفس حساب «حقي» (me@example.com). بدّل الحساب في chatgpt.com أولًا')
  assert.equal(homes().length, 1, 'المحاولة المرفوضة ما تخلي مجلد')
  await startLink('الثاني')
  browser({ email: 'two@example.com', plan: 'pro' })
  await toast('ربطت ChatGPT · الثاني.')
  const second = (await profiles()).find((p) => p.provider === 'openai' && p.kind === 'plan' && p.id !== first.id)
  assert.ok(second)
  assert.equal(homes().length, 2, 'كل اشتراك بمجلد Codex لحاله')
  // تختاره بديلًا، بس الجدول يقول إنه بضغطتك (والانتقال نفسه مفحوص في ملف 06)
  const saved = await page.evaluate(([a, b]) => window.jisr.routes.set({ from: a, to: b, then: 'wait' }), [first.id, second.id])
  assert.equal(saved.find((r) => r.from === first.id).to, second.id)
  await page.evaluate((a) => window.jisr.routes.set({ from: a, to: null, then: 'wait' }), first.id)
  await page.evaluate((id) => window.jisr.profiles.remove(id), second.id)
  await until(page, async () => (await window.jisr.profiles.list()).length === 1)
  assert.equal(homes().length, 1)
})

test('الرد: يُبث ويُحفظ، بدون أدوات ولا ملفات', async () => {
  clearLog()
  await newThread()
  await say('السلام عليكم')
  assert.deepEqual((await replies(page)).map((r) => [r.who, r.text]), [['ChatGPT · حقي', 'رد اشتراك ChatGPT على: «السلام عليكم»']])
  const [c] = calls()
  assert.equal(c.text, 'السلام عليكم')
  assert.deepEqual(c.history, [])
  assert.deepEqual(
    [c.params.model, c.params.sandbox, c.params.approvalPolicy, c.params.ephemeral, c.params.isolatedDynamicTools, c.params.environments],
    ['gpt-main', 'read-only', 'never', true, true, []]
  )
  assert.match(c.params.developerInstructions, /^You are ChatGPT, replying inside Jisr/)
  assert.equal(j.mock.chats().length, 0, 'ولا طلب واحد على الـ API المدفوع')
  assert.equal((await gpt()).used.day, 100)
})

test('الرسالة الثانية ترسل الجديد فقط، وبنفس البرنامج المفتوح', async () => {
  clearLog()
  await say('وش اسمك؟')
  const [c] = calls()
  assert.equal(c.text, 'وش اسمك؟')
  assert.deepEqual(c.history, [['user', 'السلام عليكم'], ['assistant', 'رد اشتراك ChatGPT على: «السلام عليكم»']], 'محفوظة عنده مرة وحدة')
  assert.equal(calls('start').length, 0, 'ما أعاد تشغيل البرنامج')
})

test('الجهد: يتغير من مربع الكتابة بدون ما تبدأ محادثة جديدة، ويرجع تلقائي', async () => {
  const menu = page.locator('.model-menu')
  const set = async (name) => {
    await page.locator('.model-btn').click()
    await menu.getByRole('button', { name, exact: true }).click()
    await menu.locator('.effort-item[aria-pressed="true"]', { hasText: name }).waitFor()
    await page.keyboard.press('Escape')
    await menu.waitFor({ state: 'detached' })
  }
  assert.equal(calls().at(-1).effort, 'medium', 'التلقائي اللي قاله Codex')
  clearLog()
  await set('عالي')
  await say('فكّر زين')
  // مستوى جديد من OpenAI ما يعرفه جسر: يطلع باسمه ويشتغل.
  await set('turbo')
  await say('أكثر')
  await set('تلقائي (متوسط)')
  await say('خلاص')
  assert.deepEqual(calls().map((c) => c.effort), ['high', 'turbo', 'medium'])
  assert.equal(new Set(calls().map((c) => c.thread)).size, 1)
  const refused = await page.evaluate((id) => window.jisr.profiles.update(id, { effort: 'زيادة' }).catch((e) => e.message), (await gpt()).id)
  assert.match(refused, /هذا المستوى غير متاح/)
})

test('تغيير النموذج أو التعليمات: محادثة جديدة بالسياق كامل', async () => {
  const p = await gpt()
  clearLog()
  await page.evaluate((id) => window.jisr.profiles.update(id, { model: 'gpt-old' }), p.id)
  await say('والحين؟')
  let [c] = calls()
  assert.equal(c.model, 'gpt-old')
  assert.equal(c.history.length, 10)
  assert.equal(c.effort, null, 'هذا النموذج ما يقول مستوياته')
  assert.deepEqual(c.history[0], ['user', 'السلام عليكم'])
  clearLog()
  await page.evaluate(() => window.jisr.settings.set({ globalPrompt: 'رد باختصار.' }))
  await say('وبعدها؟')
  ;[c] = calls()
  assert.match(c.params.developerInstructions, /رد باختصار\./)
  assert.equal(c.history.length, 12)
  await page.evaluate(() => window.jisr.settings.set({ globalPrompt: '' }))
})

test('البرنامج توقف فجأة: خطأ واضح، والرسالة بعدها تشتغل بالسياق كامل', async () => {
  await say('[crash]')
  assert.match((await replies(page)).at(-1).text, /توقف Codex فجأة/)
  clearLog()
  await say('رجعت؟')
  assert.equal(calls('start').length, 1)
  const [c] = calls()
  assert.deepEqual(c.history[0], ['user', 'السلام عليكم'])
  assert.match((await replies(page)).at(-1).text, /رد اشتراك ChatGPT على: «رجعت؟»/)
})

test('زر «إيقاف» يقطع الرد عند Codex ويحفظ ما وصل', async () => {
  clearLog()
  await sendMessage(page, 'احكِ لي قصة طويلة [slow]')
  await page.waitForFunction(() => /رد اشتراك/.test([...document.querySelectorAll('.reply')].at(-1)?.textContent ?? ''))
  await page.getByRole('button', { name: 'إيقاف' }).click()
  await waitIdle(page)
  const last = (await replies(page)).at(-1).text
  assert.ok(last.startsWith('رد') && !last.includes('»'), last)
  const end = Date.now() + 3_000
  while (!calls('interrupted').length && Date.now() < end) await sleep(50)
  assert.equal(calls('interrupted').length, 1, 'توقف عندهم أيضًا، فما يصرف من اشتراكك')
  await say('كمّل')
  assert.match((await replies(page)).at(-1).text, /«كمّل»/)
})

test('إذا طلب Codex تشغيل أمر على الجهاز: جسر يرفض', async () => {
  clearLog()
  await say('[ask] شف ملفاتي')
  assert.equal(calls('asked')[0].answer.error.code, -32601)
  assert.equal(calls('asked')[0].answer.result, undefined)
})

test('اشتراك ChatGPT واشتراك Claude في محادثة وحدة، كل واحد يشوف كلام الثاني', async () => {
  const link = page.evaluate(() => window.jisr.plans.signIn({ name: 'الأول' }).then(() => 'ok', (e) => e.message))
  writeFileSync(join(claudeFake, 'browser.json'), JSON.stringify({ email: 'one@example.com', plan: 'pro' }))
  assert.equal(await link, 'ok')
  await newThread()
  assert.deepEqual((await page.locator('.chips .chip').allTextContents()).slice(0, 2), ['@Claude', '@ChatGPT'])
  await say('@Claude اكتب مقدمة')
  clearLog()
  await say('@ChatGPT كمّل عليها')
  const [c] = calls()
  assert.deepEqual(c.history.map((h) => h[0]), ['user', 'assistant'])
  assert.match(c.history[1][1], /^\[Claude\]\nرد اشتراك one/)
  await say('@Claude وش رأيك؟')
  clearLog()
  await say('@ChatGPT وأنت؟')
  const [d] = calls()
  assert.equal(d.thread, c.thread, 'نفس المحادثة عند Codex')
  assert.match(d.history.at(-1)[1], /^\[Claude\]\n/)
  const names = (await replies(page)).map((r) => r.who)
  assert.deepEqual(names, ['Claude · الأول', 'ChatGPT · حقي', 'Claude · الأول', 'ChatGPT · حقي'])
})

test('الوكيلان: ChatGPT يكتب و Claude يراجع، بالاشتراكين', async () => {
  await newThread()
  clearLog()
  const all = await profiles()
  const a = all.find((p) => p.provider === 'openai').id
  const b = all.find((p) => p.provider === 'anthropic').id
  const id = await page.evaluate(async ([a, b]) => {
    const threadId = JSON.parse(localStorage.getItem('jisr.ui')).activeThreadId
    await window.jisr.duo.start({ threadId, text: 'اكتب عنوانًا', kind: 'sequential', a, b, rounds: 2 })
    return threadId
  }, [a, b])
  await until(page, async (t) => !(await window.jisr.threads.get(t)).busy, id)
  assert.equal(calls().length, 2)
  assert.ok((await page.evaluate((t) => window.jisr.threads.get(t), id)).messages.every((m) => m.status === 'done'))
})

test('وصل ChatGPT حدّه: ينقل لـ Claude إذا اخترته، وإلا ينتظر ويكمل وحده', async () => {
  const all = await profiles()
  const from = all.find((p) => p.provider === 'openai').id
  const to = all.find((p) => p.provider === 'anthropic').id
  control({ limited: true, usage: { session: 100, week: 60 } })
  await page.evaluate(([from, to]) => window.jisr.routes.set({ from, to, then: 'wait' }), [from, to])
  await newThread()
  await sendMessage(page, 'كمّل الشغل')
  await page.waitForFunction(() => document.querySelectorAll('.reply').length === 2)
  await waitIdle(page)
  assert.equal((await replies(page)).at(-1).who, 'Claude · الأول')

  await page.evaluate((from) => window.jisr.routes.set({ from, to: null, then: 'wait' }), from)
  await newThread()
  await sendMessage(page, 'سؤال وقت الحد')
  await page.waitForFunction(() => /وصل هذا الاشتراك لحد الاستخدام/.test(document.querySelector('.failed-card')?.textContent ?? ''))
  control({ usage: { session: 0, week: 60 } })
  await page.waitForFunction(() => /رد اشتراك ChatGPT على: «سؤال وقت الحد»/.test(document.querySelector('.thread')?.textContent ?? ''), null, { timeout: 20_000 })
  await waitIdle(page)
})

test('أخطاء ثانية برسائل مفهومة', async () => {
  await newThread()
  for (const [info, message, expected] of [
    ['other', `{"detail":"The 'gpt-old' model is not supported when using Codex with a ChatGPT account."}`, /النموذج «gpt-old» غير متاح لهذا الاشتراك/],
    ['contextWindowExceeded', 'too long', /المحادثة أطول/],
    ['other', '{"error":{"message":"odd thing"}}', /رفض ChatGPT الطلب: odd thing/]
  ]) {
    control({ error: { info, message } })
    await say('جرّب')
    assert.match((await replies(page)).at(-1).text, expected)
  }
  control({})
})

test('نافذة استخدام وحدة فقط: ما يظهر «غير معروف»، وتحديث النماذج يبدّل المحذوف', async () => {
  control({ usage: { week: 8 }, models: ['gpt-next'] })
  const id = (await gpt()).id
  await page.evaluate((id) => window.jisr.plans.refreshUsage(id), id)
  await openSettings()
  const row = page.locator('.profile-row', { hasText: 'ChatGPT · حقي' })
  await page.waitForFunction(() => [...document.querySelectorAll('.profile-row')].some((r) => /ChatGPT · حقي/.test(r.textContent) && r.querySelectorAll('.meter').length === 1))
  assert.match(await row.textContent(), /الأسبوعباقي ٩٢٪/)
  assert.ok(!/غير معروف/.test(await row.textContent()))
  await page.getByRole('button', { name: 'تحديث قائمة النماذج لـ ChatGPT · حقي' }).click()
  await toast('حدّثت قائمة النماذج.')
  assert.equal((await gpt()).model, 'gpt-next')
  control({})
})

test('انتهى تسجيل الدخول: رسالة واضحة، وزر يرجّعه بنفس الحساب', async () => {
  control({ signedOut: true })
  await newThread()
  await say('@ChatGPT مرحبا')
  assert.match((await replies(page)).at(-1).text, /انتهى تسجيل دخول هذا الحساب/)
  await openSettings()
  control({})
  const id = (await gpt()).id
  await page.getByRole('button', { name: 'سجّل الدخول من جديد' }).click()
  await page.waitForSelector('.plan-wait')
  assert.match(await page.locator('.plan-wait').textContent(), /OpenAI/)
  browser()
  await until(page, async () => (await window.jisr.profiles.list()).find((p) => p.provider === 'openai').hasKey)
  assert.equal((await gpt()).id, id)
})

test('يبقى بعد إعادة التشغيل، والبرنامج ينقفل مع جسر، والحذف يسجّل الخروج', async () => {
  clearLog()
  await newThread()
  await say('@ChatGPT آخر وحدة')
  const { pid } = calls()[0]
  await j.close({ keep: true })
  assert.deepEqual(j.problems, [])
  assert.deepEqual(mainErrors(j.mainLog), [])
  await sleep(500)
  assert.throws(() => process.kill(pid, 0), 'Codex ما يبقى شغالًا بعد جسر')
  const first = j
  clearLog()
  j = await startJisr({ ...options, dir: first.base, mock: first.mock })
  page = j.page
  assert.equal((await gpt()).hasKey, true)
  await openSettings()
  await page.getByRole('button', { name: 'حذف ChatGPT · حقي' }).click()
  await page.getByRole('dialog').getByRole('button', { name: 'حذف' }).click()
  await until(page, async () => (await window.jisr.profiles.list()).length === 1)
  const end = Date.now() + 8_000
  while (homes().length && Date.now() < end) await sleep(50)
  assert.deepEqual(homes(), [])
  assert.equal(calls('logout').length, 1)
  await page.getByRole('button', { name: LINK }).waitFor()
})

test('بدون Codex على الجهاز: يقول وش بيثبّت، ثم يثبّته ويكمل الدخول', async () => {
  const k = await startJisr({ ...options, codex: join(fake, 'missing.mjs'), env: { ...options.env, JISR_TEST_INSTALL: codex } })
  try {
    await k.page.getByRole('button', { name: 'اربط حساباتك' }).click()
    await k.page.getByRole('button', { name: LINK }).click()
    await k.page.locator('.plan-form input').fill('حقي')
    await k.page.getByText(/ينزّل ويثبّت البرنامج الرسمي Codex من OpenAI/).waitFor()
    browser({ email: 'new@example.com', plan: 'plus' })
    await k.page.getByRole('button', { name: 'ثبّت البرنامج وسجّل الدخول' }).click()
    await until(k.page, async () => (await window.jisr.profiles.list())[0]?.email === 'new@example.com')
    assert.deepEqual(mainErrors(k.mainLog), [])
  } finally {
    await k.close()
  }
})

test('ما صار أي خطأ في الواجهة ولا في العملية الرئيسية', () => {
  assert.deepEqual(j.problems, [])
  assert.deepEqual(mainErrors(j.mainLog), [])
})
