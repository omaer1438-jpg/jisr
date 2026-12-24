// حسابات الاشتراك (Pro/Max) عبر برنامج Claude Code وهمي. لا دخول حقيقي ولا ذكاء اصطناعي حقيقي.

import { after, before, test } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { contrastFailures } from './helpers/checks.mjs'
import { lastChat, mainErrors, replies, root, sendMessage, startJisr, until, waitIdle } from './helpers/app.mjs'

const fake = mkdtempSync(join(tmpdir(), 'jisr-fake-claude-'))
const claude = join(root, 'tests', 'helpers', 'fake-claude.mjs')
const control = (o) => writeFileSync(join(fake, 'control.json'), JSON.stringify(o))
const browser = (email, plan = 'pro') => writeFileSync(join(fake, 'browser.json'), JSON.stringify({ email, plan }))
const calls = (kind = 'chat') =>
  existsSync(join(fake, 'log.jsonl'))
    ? readFileSync(join(fake, 'log.jsonl'), 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l)).filter((l) => l.kind === kind)
    : []
const clearLog = () => rmSync(join(fake, 'log.jsonl'), { force: true })

let j
let page
before(async () => {
  j = await startJisr({ seed: null, claude, fake })
  page = j.page
})
after(async () => {
  await j?.close()
  await j?.mock.close()
  if (j) rmSync(j.base, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 })
  rmSync(fake, { recursive: true, force: true })
})

const profiles = () => page.evaluate(() => window.jisr.profiles.list())
const profile = async (name) => (await profiles()).find((p) => p.name === name)
const accountsDir = () => join(j.userData, 'claude-accounts')
const toast = (text) => page.waitForFunction((t) => [...document.querySelectorAll('.toast span')].some((e) => e.textContent.includes(t)), text)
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
  await page.getByRole('button', { name: /اربط اشتراك Claude/ }).click()
  await page.locator('.plan-form input').fill(name)
  await page.getByRole('button', { name: 'سجّل الدخول', exact: true }).click()
  await page.waitForSelector('.plan-wait')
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

test('ربط الحساب الأول من المتصفح: الإيميل والاشتراك والاستخدام يظهرون', async () => {
  control({ usage: { 'one@example.com': { session: 23, week: 41 } } })
  await startLink('الأول')
  assert.match(await page.locator('.plan-wait').textContent(), /صفحة الدخول من Anthropic نفسها/)
  await page.waitForFunction(() => !document.querySelector('.plan-wait .btn:nth-child(2)').disabled)
  assert.deepEqual(await contrastFailures(page), [])
  browser('one@example.com')
  await toast('ربطت Claude · الأول.')
  await until(page, async () => (await window.jisr.profiles.list())[0]?.usage?.session?.percent === 23)
  const p = await profile('الأول')
  assert.deepEqual([p.kind, p.provider, p.email, p.plan, p.model, p.hasKey], ['plan', 'anthropic', 'one@example.com', 'pro', 'claude-sonnet-5-6', true])
  await page.waitForFunction(() => document.querySelector('.meter-text')?.textContent === 'نافذة ٥ ساعاتمستخدم ٢٣٪')
  const row = await page.locator('.plan-details').textContent()
  assert.match(row, /one@example\.com/)
  assert.match(row, /الأسبوعمستخدم ٤١٪/)
  assert.match(row, /يتجدد/)
  assert.deepEqual(await contrastFailures(page), [])
  // أول حساب يصير هو الذي يرد، والشريط الجانبي يعرض نسبته
  await openMain()
  assert.equal(await page.locator('.account-usage').textContent(), 'مستخدم: ٥ ساعات ٢٣٪ · الأسبوع ٤١٪')
})

test('ربط نفس الحساب مرتين مرفوض، ويتنظف مكانه', async () => {
  await startLink('مكرر')
  browser('one@example.com')
  await toast('هذا نفس حساب «الأول»')
  assert.equal((await profiles()).length, 1)
  assert.equal(readdirSync(accountsDir()).filter((d) => /^[0-9a-f-]{36}$/.test(d)).length, 1)
})

test('الإلغاء، ثم البدء من جديد بعد الخروج من الإعدادات، ثم الدخول بالرمز', async () => {
  await page.locator('.plan-form').getByRole('button', { name: 'إلغاء' }).click()
  await startLink('الثاني')
  await page.locator('.plan-wait').getByRole('button', { name: 'إلغاء' }).click()
  await toast('ألغيت تسجيل الدخول.')
  assert.equal((await profiles()).length, 1)

  // تسجيل دخول متروك مفتوحًا لا يمنع واحدًا جديدًا
  await page.getByRole('button', { name: 'سجّل الدخول', exact: true }).click()
  await page.waitForSelector('.plan-wait')
  await openMain()
  control({ usage: { 'one@example.com': { session: 23, week: 41 }, 'two@example.com': { session: 5, week: 9 } } })
  await startLink('الثاني')
  const code = page.locator('.plan-wait input')
  await page.waitForFunction(() => !document.querySelector('.plan-wait .btn:nth-child(2)').disabled)
  await code.fill('two')
  await page.getByRole('button', { name: 'أرسل الرمز' }).click()
  await page.waitForFunction(() => /الرمز ناقص/.test(document.querySelector('.plan-hint')?.textContent ?? ''))
  await code.fill('two#state')
  await page.getByRole('button', { name: 'أرسل الرمز' }).click()
  await toast('ربطت Claude · الثاني.')
  assert.deepEqual((await profiles()).map((p) => p.email), ['one@example.com', 'two@example.com'])
})

test('الرد باشتراك: يُبث ويُحفظ، بدون أدوات ولا ملفات ولا مفاتيح من البيئة', async () => {
  clearLog()
  await newThread()
  await say('السلام عليكم')
  const r = await replies(page)
  assert.deepEqual([r[0].who, r[0].text], ['Claude · الأول', 'رد اشتراك one على: «السلام عليكم»'])
  const [c] = calls()
  assert.equal(c.email, 'one@example.com')
  assert.equal(c.prompt, 'السلام عليكم')
  assert.match(c.system, /^You are Claude, replying inside Jisr/)
  assert.equal(c.args[c.args.indexOf('--tools') + 1], '')
  assert.equal(c.args[c.args.indexOf('--model') + 1], 'claude-sonnet-5-6')
  assert.ok(c.args.includes('--strict-mcp-config') && c.args.includes('--disable-slash-commands'))
  assert.deepEqual(c.leaked, [], 'ما يوصله أي مفتاح أو إعداد Claude من البيئة')
  assert.equal(readdirSync(c.cwd).length, 0)
  assert.equal(readdirSync(accountsDir()).filter((f) => f.startsWith('system-')).length, 0, 'ملف التعليمات المؤقت انحذف')
  assert.equal(j.mock.chats().length, 0, 'ولا طلب واحد على الـ API المدفوع')
})

test('الرسالة الثانية بنفس الحساب ترسل الجديد فقط، والحساب الثاني يستلم المحادثة كاملة', async () => {
  const { pid } = calls().at(-1)
  clearLog()
  await say('وش اسمك؟')
  let [c] = calls()
  assert.equal(c.pid, pid, 'نفس البرنامج باقي جاهز')
  assert.equal(c.prompt, 'وش اسمك؟')

  // أمر التنقل: @الثاني في الرسالة
  clearLog()
  await say('@الثاني كمّل أنت')
  ;[c] = calls()
  assert.equal(c.email, 'two@example.com')
  assert.ok(c.args.includes('--session-id'))
  for (const part of ['السلام عليكم', 'رد اشتراك one على: «السلام عليكم»', 'وش اسمك؟', '@الثاني كمّل أنت']) assert.ok(c.prompt.includes(part), part)
  assert.equal((await replies(page)).at(-1).who, 'Claude · الثاني')
  assert.equal(await page.locator('.mention').last().textContent(), '@الثاني')

  // نرجع للأول: يستلم ما فاته فقط، ومنه رد الثاني
  clearLog()
  await say('رجعت لك')
  ;[c] = calls()
  assert.equal(c.email, 'one@example.com')
  assert.equal(c.pid, pid)
  assert.ok(c.prompt.includes('رد اشتراك two') && c.prompt.includes('رجعت لك'))
  assert.ok(!c.prompt.includes('السلام عليكم'), 'القديم ما ينعاد إرساله')
})

test('الجهد من مربع الكتابة يوصل لـ Claude Code، والتلقائي ما يرسل شيء', async () => {
  assert.equal(calls().at(-1).args.includes('--effort'), false)
  await page.locator('.model-btn').click()
  await page.getByRole('button', { name: 'Opus 5.6', exact: true }).click()
  await page.getByRole('button', { name: 'أقصى', exact: true }).click()
  await page.waitForFunction(() => document.querySelector('.model-btn').textContent === 'Opus 5.6أقصى')
  await page.keyboard.press('Escape')
  clearLog()
  await say('جرّب الجهد')
  const { args } = calls()[0]
  assert.deepEqual([args[args.indexOf('--model') + 1], args[args.indexOf('--effort') + 1]], ['claude-opus-5-6', 'max'])
  const id = (await page.evaluate(() => window.jisr.bootstrap())).settings.activeProfileId
  await page.evaluate((id) => window.jisr.profiles.update(id, { model: 'claude-sonnet-5-6', effort: null }), id)
})

test('Ctrl+2 ينقلك للحساب الثاني، وأزرار الذكر بأسماء الحسابات', async () => {
  await page.keyboard.press('Control+2')
  await page.waitForFunction(() => document.querySelector('.active-account').textContent.endsWith('Claude · الثاني'))
  assert.deepEqual((await page.locator('.chips .chip').allTextContents()).slice(0, 2), ['@الأول', '@الثاني'])
  clearLog()
  await say('مين معي؟')
  assert.equal(calls()[0].email, 'two@example.com')
  await page.keyboard.press('Control+1')
})

test('اختفت جلسة Claude Code: جسر يعيد المحادثة كاملة من نسخته المحلية', async () => {
  const p = await profile('الأول')
  rmSync(join(accountsDir(), p.id, 'fake-sessions'), { recursive: true })
  clearLog()
  await say('للحين تذكر؟')
  const c = calls()
  assert.equal(c.length, 2, 'محاولة إكمال، ثم جلسة جديدة')
  assert.ok(c[1].args.includes('--session-id') && c[1].prompt.includes('السلام عليكم'))
  assert.equal((await replies(page)).at(-1).text, 'رد اشتراك one على: «للحين تذكر؟»')
})

test('زر «إيقاف» يقطع الرد ويحفظ ما وصل، والرسالة بعده تشتغل بالسياق كامل', async () => {
  await sendMessage(page, 'احكِ لي قصة طويلة [slow]')
  await page.waitForFunction(() => /رد اشتراك/.test([...document.querySelectorAll('.reply')].at(-1)?.textContent ?? ''))
  await page.getByRole('button', { name: 'إيقاف' }).click()
  await waitIdle(page)
  const last = (await replies(page)).at(-1).text
  assert.ok(last.startsWith('رد') && !last.includes('»'), last)
  clearLog()
  await say('كمّل')
  assert.ok(calls()[0].args.includes('--session-id') && calls()[0].prompt.includes('السلام عليكم'))
})

test('وصل الاشتراك حدّه: ينتظر ويكمل وحده أول ما يتجدد، وما يقفز للحساب الثاني', async () => {
  control({ limited: ['one@example.com'], usage: { 'one@example.com': { session: 100, week: 60 } } })
  clearLog()
  await newThread()
  await sendMessage(page, 'سؤال وقت الحد')
  await page.waitForFunction(() => /وصل هذا الاشتراك لحد الاستخدام/.test(document.querySelector('.failed-card')?.textContent ?? ''))
  await page.waitForFunction(() => document.querySelector('.account-usage').textContent === 'مستخدم: ٥ ساعات ١٠٠٪ · الأسبوع ٦٠٪')
  assert.deepEqual([...new Set(calls().map((c) => c.email))], ['one@example.com'])
  control({ usage: { 'one@example.com': { session: 0, week: 60 } } })
  await page.waitForFunction(() => /رد اشتراك one على: «سؤال وقت الحد»/.test(document.querySelector('.thread')?.textContent ?? ''), null, { timeout: 20_000 })
  await waitIdle(page)
})

test('محادثة مع ChatGPT بمفتاح تكمل في اشتراك Claude والعكس', async () => {
  await page.evaluate(() => window.jisr.profiles.add({ provider: 'openai', name: 'جي بي تي', apiKey: 'sk-proj-plans-000000000000000000' }))
  await until(page, async () => (await window.jisr.profiles.list()).length === 3)
  await newThread()
  await say('@ChatGPT اكتب مقدمة')
  clearLog()
  await say('@Claude كمّل عليها')
  assert.match(calls()[0].prompt, /\[ChatGPT\]\nرد ChatGPT الوهمي/)
  await say('@ChatGPT وش رأيك؟')
  assert.ok(lastChat(j.mock, 'openai').messages.some((m) => /^\[Claude\]\nرد اشتراك one/.test(m.content)))
})

test('الوكيلان بحسابين اشتراك: كاتب ثم مراجع', async () => {
  await newThread()
  clearLog()
  const [a, b] = await profiles()
  const id = await page.evaluate(async ([a, b]) => {
    const threadId = JSON.parse(localStorage.getItem('jisr.ui')).activeThreadId
    await window.jisr.duo.start({ threadId, text: 'اكتب عنوانًا', kind: 'sequential', a, b, rounds: 2 })
    return threadId
  }, [a.id, b.id])
  await until(page, async (t) => !(await window.jisr.threads.get(t)).busy, id)
  assert.deepEqual(calls().map((c) => c.email), ['one@example.com', 'two@example.com', 'one@example.com'])
  const [first, , last] = calls()
  assert.equal(last.pid, first.pid, 'الكاتب كمل في نفس جلسته')
  assert.ok(!last.prompt.includes('أنت في فريق'), 'الجديد بس')
})

test('«إذا خلصت انقل لـ @الثاني»: الأول يخلص، ثم الثاني يكمل وحده', async () => {
  await newThread()
  clearLog()
  await sendMessage(page, '@الأول اكتب الخطة، وإذا خلصت انقل لـ @الثاني يراجعها')
  await page.waitForFunction(() => document.querySelectorAll('.reply').length === 2)
  await waitIdle(page)
  const c = calls()
  assert.deepEqual(c.map((x) => x.email), ['one@example.com', 'two@example.com'])
  assert.match(c[0].prompt, /أنت حساب «الأول»\. سوّ الجزء الخاص بك فقط؛ بعد ما تخلص ينقل جسر المحادثة تلقائيًا إلى حساب «الثاني»/)
  assert.match(c[1].prompt, /حساب «الأول» ردّ أعلاه، والآن دورك أنت: حساب «الثاني»/)
  assert.ok(c[1].prompt.includes('رد اشتراك one'))
})

test('«إذا خلص الحد انقل»: من الاشتراك إلى ChatGPT أو مفتاح Claude تلقائيًا', async () => {
  const [a, , gpt] = await profiles()
  await page.evaluate(() => window.jisr.profiles.add({ provider: 'anthropic', name: 'مفتاح', apiKey: 'sk-ant-api03-fallback-0000000000000' }))
  const key = await until(page, async () => (await window.jisr.profiles.list()).find((p) => p.name === 'مفتاح'))
  const set = (to) => page.evaluate(([from, to]) => window.jisr.routes.set({ from, to, then: 'wait' }).then(() => 'ok', (e) => e.message), [a.id, to])
  control({ limited: ['one@example.com'] })
  for (const [to, who] of [[key.id, 'Claude · مفتاح'], [gpt.id, 'ChatGPT · جي بي تي']]) {
    assert.equal(await set(to), 'ok')
    await newThread()
    await sendMessage(page, 'كمّل الشغل')
    await page.waitForFunction(() => document.querySelectorAll('.reply').length === 2)
    await waitIdle(page)
    assert.equal((await replies(page)).at(-1).who, who)
  }
  control({})
  assert.equal(await set(null), 'ok')
  await openSettings()
  const options = await page.locator('.card-table .table-row:not(.table-head)').first().locator('select').first().locator('option').allTextContents()
  assert.deepEqual(options, ['Claude · الثاني (بضغطة منك)', 'ChatGPT · جي بي تي', 'Claude · مفتاح', 'لا شيء، انتظر'])
  await page.evaluate((id) => window.jisr.profiles.remove(id), key.id)
  await until(page, async () => (await window.jisr.profiles.list()).length === 3)
})

test('بين اشتراكين Claude: ما ينتقل وحده، وضغطة وحدة تكمل على الثاني وتبقى عليه، وترجع بنفس الطريقة', async () => {
  const [a, b, gpt] = await profiles()
  const rows = page.locator('.card-table .table-row:not(.table-head)')
  await openSettings()
  await rows.nth(0).locator('select').first().selectOption(b.id)
  await rows.nth(1).locator('select').first().selectOption(a.id)
  // «أوقف وأخبرني»: الانتظار في الاختبار يعيد المحاولة كل ٣٠٠ms فتختفي الأزرار لحظة
  for (const i of [0, 1]) await rows.nth(i).locator('select').nth(1).selectOption('stop')
  await until(page, async ([a, b]) => { const r = (await window.jisr.bootstrap()).routes; return r.some((x) => x.from === a && x.to === b && x.then === 'stop') && r.some((x) => x.from === b && x.to === a && x.then === 'stop') }, [a.id, b.id])
  await newThread()
  const active = () => page.evaluate(async () => (await window.jisr.bootstrap()).settings.activeProfileId)
  await page.evaluate((id) => window.jisr.settings.set({ activeProfileId: id }), b.id)
  await page.reload()
  await newThread()

  // «الثاني» خلص حدّه
  control({ limited: ['two@example.com'] })
  clearLog()
  await sendMessage(page, 'اكتب خطة السفر')
  await page.waitForSelector('.failed-card .card-actions')
  await waitIdle(page)
  await page.waitForTimeout(700)
  assert.ok(calls().every((c) => c.email === 'two@example.com'), 'ما راح لـ«الأول» وحده')
  const go = page.locator('.failed-card .card-actions .btn', { hasText: 'أكمل على' })
  assert.deepEqual(await go.allTextContents(), ['أكمل على Claude · الأول', 'أكمل على ChatGPT · جي بي تي'])
  assert.match(await go.first().getAttribute('class'), /btn-primary/)
  await go.first().click()
  await page.waitForFunction(() => document.querySelectorAll('.reply').length === 2)
  await waitIdle(page)
  assert.equal((await replies(page)).at(-1).who, 'Claude · الأول')
  const moved = calls().at(-1)
  assert.equal(moved.email, 'one@example.com')
  assert.ok(moved.prompt.includes('اكتب خطة السفر'), 'السياق وصل')
  assert.equal(await until(page, async () => (await window.jisr.bootstrap()).settings.activeProfileId), a.id)
  assert.equal((await page.evaluate(() => window.jisr.jobs.list())).length, 0, 'ما بقت تكملة معلقة')

  // الرسالة الجاية تروح للحساب الجديد على طول
  await say('كمّل الباقي')
  assert.equal(calls().at(-1).email, 'one@example.com')
  // السياق عند «الأول»: يا إنه يكمل نفس جلسته، يا إن المحادثة انرسلت كاملة
  const flag = (c, name) => (c.args.includes(name) ? c.args[c.args.indexOf(name) + 1] : null)
  const next = calls().at(-1)
  const kept = flag(next, '--resume')
  assert.ok(next.pid === moved.pid ? next.prompt === 'كمّل الباقي' : kept ? kept === flag(moved, '--session-id') : next.prompt.includes('اكتب خطة السفر'), 'السياق ما ضاع')

  // والعكس: «الأول» يخلص ويرجع لـ«الثاني»
  control({ limited: ['one@example.com'] })
  await sendMessage(page, 'وأضف الميزانية')
  await page.waitForSelector('.failed-card .card-actions')
  await waitIdle(page)
  await page.getByRole('button', { name: 'أكمل على Claude · الثاني' }).click()
  await page.waitForFunction(() => [...document.querySelectorAll('.reply')].at(-1)?.textContent.includes('two'))
  await waitIdle(page)
  assert.equal((await replies(page)).at(-1).who, 'Claude · الثاني')
  const back = calls().at(-1)
  assert.equal(back.email, 'two@example.com')
  for (const t of ['اكتب خطة السفر', 'كمّل الباقي', 'وأضف الميزانية']) assert.ok(back.prompt.includes(t), `وصل «${t}» للثاني`)
  assert.equal(await active(), b.id)
  control({})
  await page.evaluate((ids) => Promise.all(ids.map((from) => window.jisr.routes.set({ from, to: null, then: 'wait' }))), [a.id, b.id])
  await page.evaluate((id) => window.jisr.settings.set({ activeProfileId: id }), a.id)
  await page.reload()
})

test('الإضافات: الموصلات، البحث، التركيب، الإيقاف، الحذف، وفشل التركيب', async () => {
  await openSettings()
  await page.getByRole('button', { name: 'الإضافات', exact: true }).click()
  await page.waitForFunction(() => /Gmail/.test(document.querySelector('.plugin-rows')?.textContent ?? ''))
  assert.equal(await page.locator('.plugin-rows li').first().textContent(), 'Gmailمتصل')
  assert.ok(!(await page.locator('.plugin-manager').textContent()).includes('cc-plugin'), 'الداخلية لا تظهر')
  await page.getByRole('button', { name: 'اعرض الأشهر' }).click()
  await page.waitForSelector('.plugin-found')
  assert.deepEqual(await page.locator('.plugin-found .plugin-name').allTextContents(), ['translate-helper', 'github', 'notion'])
  await page.locator('#plugin-q').fill('notion')
  await page.getByRole('button', { name: 'ابحث', exact: true }).click()
  await page.waitForFunction(() => document.querySelectorAll('.plugin-found li').length === 1)
  await page.getByRole('button', { name: 'ركّب notion' }).click()
  await toast('ركّبت notion.')
  assert.equal(await page.locator('.plugin-found .badge').textContent(), 'مركّبة')
  assert.deepEqual(await contrastFailures(page), [])

  await page.getByRole('button', { name: 'سجّل الدخول', exact: true }).click()
  await toast('حدّثت حالة الموصل.')
  assert.deepEqual(calls('mcp').at(-1).args, ['mcp', 'login', 'plugin:notion:x'])
  await page.waitForFunction(() => !/يحتاج تسجيل دخول/.test(document.querySelector('.plugin-rows').textContent))

  await page.getByRole('switch', { name: 'notion' }).click()
  await toast('وقّفت notion.')
  assert.equal(await page.getByRole('switch', { name: 'notion' }).getAttribute('aria-checked'), 'false')
  await page.getByRole('button', { name: 'احذف notion' }).click()
  await toast('حذفت notion.')
  await page.locator('#plugin-q').fill('github')
  await page.getByRole('button', { name: 'ابحث', exact: true }).click()
  await page.getByRole('button', { name: 'ركّب github' }).click()
  await toast('ما تم. clone failed')
  const bad = await page.evaluate((id) => window.jisr.plugins.install(id, '--evil@x').catch((e) => e.message), (await profile('الأول')).id)
  assert.equal(bad, 'اسم الإضافة غير صحيح.')
})

test('الأدوات: ما تشتغل إلا إذا فعّلتها، وكل أداة تنتظر موافقتك', async () => {
  await newThread()
  clearLog()
  await say('[tool] أرسل إيميل')
  assert.equal(calls('tool').length, 0, 'الإضافات متوقفة: بدون أدوات')
  assert.ok(calls()[0].args.includes('--strict-mcp-config'))

  await openSettings()
  await page.getByRole('button', { name: 'الإضافات', exact: true }).click()
  await page.getByRole('switch', { name: /يستخدم الإضافات/ }).click()
  await until(page, async () => (await window.jisr.profiles.list())[0].tools)
  await openMain()

  const ask = async (button) => {
    const n = calls('tool').length
    await sendMessage(page, '[tool] أرسل إيميل')
    const dialog = page.getByRole('dialog')
    await dialog.waitFor()
    assert.match(await dialog.textContent(), /Claude · الأول يبي يستخدم Gmail · send message/)
    assert.match(await dialog.locator('pre').textContent(), /friend@example\.com/)
    assert.equal(await page.evaluate(() => document.activeElement?.textContent), 'ارفض', 'Enter بالغلط ما يرسل')
    assert.equal(calls('tool').length, n, 'ما تحركت قبل الموافقة')
    assert.deepEqual(await contrastFailures(page), [])
    if (button) await dialog.getByRole('button', { name: button }).click()
    else await page.keyboard.press('Escape')
    await waitIdle(page)
    return calls('tool').at(-1)
  }
  let t = await ask('ارفض')
  assert.equal(t.decision.behavior, 'deny')
  assert.deepEqual([t.hi, t.note, t.tools, t.origin, t.guess], ['2025-11-25', 202, ['approve', 'list_files', 'read_file', 'search_files', 'write_file', 'edit_file', 'git_info', 'run_command', 'generate_image'], 403, 403])
  assert.match((await replies(page)).at(-1).text, /^أجهّز الإيميل\.\s+استخدم Gmail · send message\s+تمام، ما أرسلته\.$/)
  assert.equal((await ask(null)).decision.behavior, 'deny', 'Escape يرفض')
  t = await ask('اسمح هذه المرة')
  assert.deepEqual(t.decision, { behavior: 'allow' })
  await ask('اسمح دائمًا لهذه الأداة')
  await say('[tool] أرسل إيميل')
  assert.equal(calls('tool').at(-1).decision.behavior, 'allow', 'بدون سؤال')
  assert.equal(readdirSync(accountsDir()).filter((f) => f.startsWith('gate-')).length, 0)
  const late = await fetch(t.url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 9, method: 'tools/call', params: { name: 'approve', arguments: { tool_name: 'x', input: {} } } }) })
  assert.match(await late.text(), /deny/, 'بعد الرد: أي طلب ينرفض بدون ما يسألك')
  assert.equal(await page.getByRole('dialog').count(), 0)
})

test('انتهى تسجيل الدخول: رسالة واضحة، وزر يرجّعه', async () => {
  control({ signedOut: ['one@example.com'] })
  await newThread()
  await say('مرحبا')
  assert.match((await replies(page)).at(-1).text, /انتهى تسجيل دخول هذا الحساب/)
  await page.waitForFunction(() => document.querySelector('.account-usage').textContent === 'يحتاج تسجيل دخول')
  await openSettings()
  control({})
  await page.getByRole('button', { name: 'سجّل الدخول من جديد' }).click()
  await page.waitForSelector('.plan-wait')
  browser('one@example.com')
  await until(page, async () => (await window.jisr.profiles.list()).find((p) => p.name === 'الأول').hasKey)
  await page.waitForFunction(() => document.querySelectorAll('.meters').length === 2)
})

test('كل شيء يبقى بعد إعادة التشغيل، والحذف يسجّل الخروج ويبقي المحادثات', async () => {
  const threads = await page.evaluate(async () => (await window.jisr.groups.list())[0].count)
  await j.close({ keep: true })
  assert.deepEqual(j.problems, [])
  assert.deepEqual(mainErrors(j.mainLog), [])
  const first = j
  j = await startJisr({ seed: null, dir: first.base, mock: first.mock, claude, fake })
  page = j.page
  assert.deepEqual((await profiles()).map((p) => [p.name, p.hasKey]), [['الأول', true], ['الثاني', true], ['جي بي تي', true]])

  const two = await profile('الثاني')
  clearLog()
  await openSettings()
  await page.getByRole('button', { name: 'حذف Claude · الثاني' }).click()
  assert.match(await page.getByRole('dialog').textContent(), /اشتراكك والمحادثات تبقى/)
  await page.getByRole('dialog').getByRole('button', { name: 'حذف' }).click()
  await until(page, async () => (await window.jisr.profiles.list()).length === 2)
  const end = Date.now() + 5_000
  while (existsSync(join(accountsDir(), two.id)) && Date.now() < end) await new Promise((r) => setTimeout(r, 50))
  assert.equal(existsSync(join(accountsDir(), two.id)), false)
  assert.equal(calls('logout').length, 1)
  assert.equal(await page.evaluate(async () => (await window.jisr.groups.list())[0].count), threads)
})

test('بدون Claude Code على الجهاز: يقول وش بيثبّت، ثم يثبّته ويكمل الدخول', async () => {
  const k = await startJisr({ seed: null, claude: join(fake, 'missing.mjs'), fake, env: { JISR_TEST_INSTALL: claude } })
  try {
    // بدون موافقتك ما يثبّت شيئًا.
    await assert.rejects(k.page.evaluate(() => window.jisr.plans.signIn({ provider: 'anthropic', name: 'س' })), /ما لقيت Claude Code على جهازك/)
    assert.equal(existsSync(join(fake, 'missing.mjs')), false)
    await k.page.getByRole('button', { name: 'اربط حساباتك' }).click()
    await k.page.getByRole('button', { name: /اربط اشتراك Claude/ }).click()
    await k.page.locator('.plan-form input').fill('الأول')
    await k.page.getByText(/ينزّل ويثبّت البرنامج الرسمي Claude Code من Anthropic/).waitFor()
    browser('new@example.com')
    await k.page.getByRole('button', { name: 'ثبّت البرنامج وسجّل الدخول' }).click()
    await until(k.page, async () => (await window.jisr.profiles.list())[0]?.email === 'new@example.com')

    // اختفى البرنامج ثم رجع: الدخول باقي، فما تنفتح صفحة دخول جديدة.
    rmSync(join(fake, 'missing.mjs'))
    await k.page.getByRole('button', { name: 'رجوع للمحادثات' }).click()
    await sendMessage(k.page, 'هلا')
    await until(k.page, async () => (await window.jisr.profiles.list())[0].hasKey === false)
    const logins = calls('login').length
    const back = await k.page.evaluate(async () => window.jisr.plans.signIn({ provider: 'anthropic', id: (await window.jisr.profiles.list())[0].id, install: true }))
    assert.deepEqual([back.hasKey, back.email, calls('login').length], [true, 'new@example.com', logins])
    assert.deepEqual(mainErrors(k.mainLog), [])
  } finally {
    await k.close()
  }
})

test('ما صار أي خطأ في الواجهة ولا في العملية الرئيسية', () => {
  assert.deepEqual(j.problems, [])
  assert.deepEqual(mainErrors(j.mainLog), [])
})
