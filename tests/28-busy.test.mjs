// ترسل وهم يشتغلون، والفريق كله يشتغل في نفس اللحظة، وبرنامج الاشتراك يبقى جاهزًا بين الرسائل.
// خوادم وبرامج وهمية: لا ذكاء اصطناعي حقيقي.

import { after, before, test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { contrastFailures } from './helpers/checks.mjs'
import { ID, lastChat, mainErrors, replies, root, sendMessage, sleep, startJisr, until, waitIdle } from './helpers/app.mjs'

const box = realpathSync.native(mkdtempSync(join(tmpdir(), 'jisr-busy-')))
const home = join(box, 'home')
const fake = join(box, 'claude')
const fakeCodex = join(box, 'codex')
for (const d of [home, fake, fakeCodex]) mkdirSync(d, { recursive: true })
const helper = (n) => join(root, 'tests', 'helpers', n)
const options = { claude: helper('fake-claude.mjs'), fake, codex: helper('fake-codex.mjs'), env: { USERPROFILE: home, HOME: home, JISR_FAKE_CODEX: fakeCodex } }

let j, page, mock
before(async () => {
  j = await startJisr(options)
  ;({ page, mock } = j)
})
after(async () => {
  await j?.close()
  await mock?.close()
  if (j) rmSync(j.base, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 })
  await sleep(300)
  rmSync(box, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 })
})

const use = (name, input) => `[use:${name} ${JSON.stringify(input)}]`
/** أداة تاخذ وقتها، عشان نرسل وهو يشتغل. */
const WORK = use('run_command', { command: 'Start-Sleep -Milliseconds 2500; echo done' })
const log = (dir = fake) => readFileSync(join(dir, 'log.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l))
const chats = () => log().filter((l) => l.kind === 'chat')
const threadId = () => page.evaluate(() => JSON.parse(localStorage.getItem('jisr.ui')).activeThreadId)
const detail = async () => page.evaluate((id) => window.jisr.threads.get(id), await threadId())
const active = async (id) => {
  await page.evaluate((x) => window.jisr.settings.set({ activeProfileId: x }), id)
  await page.reload()
  await page.waitForSelector('.app')
}
/** محادثة جديدة بصلاحية كاملة في مجلدها. */
const fresh = async (profile, level = 'full') => {
  await active(profile)
  await page.locator('.new-chat').click()
  await page.waitForSelector('.empty')
  const id = await threadId()
  await page.evaluate(([id, level]) => window.jisr.work.level(id, level), [id, level])
  return id
}
const waiting = () => page.locator('.waiting-item')
const story = async () => (await detail()).messages.map((m) => [m.role, m.status, m.content])
const ask = async (text) => {
  const n = await page.locator('.reply').count()
  await sendMessage(page, text)
  await page.waitForFunction((n) => document.querySelectorAll('.reply').length > n, n)
  await waitIdle(page)
}
const working = () => page.waitForFunction(() => /استخدم/.test(document.querySelector('.reply:last-child')?.textContent ?? ''))

test('ترسل وهو يشتغل: توصله مع نتيجة الأداة، وتنكتب مكانها في المحادثة، ويكمل', async () => {
  await fresh(ID.cw)
  mock.reset()
  await sendMessage(page, `ابنِ ${WORK}`)
  await working()
  assert.equal(await page.locator('#message').getAttribute('placeholder'), 'اكتب لهم وهم يشتغلون…')
  assert.equal(await page.getByRole('button', { name: 'إرسال' }).count(), 0, 'المربع فاضي: زر الإيقاف بس')
  await page.locator('#message').fill('خل اللون أزرق')
  assert.equal(await page.getByRole('button', { name: 'إيقاف' }).count(), 1, 'الإيقاف يبقى مع الإرسال')
  await page.locator('#message').press('Enter')
  await waiting().waitFor()
  assert.match(await waiting().innerText(), /خل اللون أزرق[\s\S]*توصله وهو يشتغل/)
  assert.equal(await page.locator('#message').inputValue(), '')
  assert.deepEqual(await contrastFailures(page), [])
  if (process.env.JISR_SHOT) await page.screenshot({ path: `${process.env.JISR_SHOT}-1.png` })
  await waitIdle(page)

  assert.equal(await waiting().count(), 0)
  assert.equal(mock.chats().length, 2, 'نفس الرد، ما بدأ من جديد')
  const system = lastChat(mock, 'anthropic').system
  const mark = /\[user-message ([0-9a-f]{16})\]/.exec(system)[1]
  const result = mock.chats()[1].body.messages.at(-1).content.find((b) => b.type === 'tool_result')
  const text = typeof result.content === 'string' ? result.content : result.content.map((b) => b.text).join('')
  assert.ok(text.startsWith(`[user-message ${mark}]\nخل اللون أزرق\n[/user-message ${mark}]\n\n`), text)
  assert.match(text, /done/)
  const s = await story()
  assert.deepEqual(s.map((m) => m.slice(0, 2)), [['user', 'done'], ['assistant', 'done'], ['user', 'done'], ['assistant', 'done']])
  assert.match(s[1][2], /^لحظة\.\s+\*استخدم/)
  assert.equal(s[2][2], 'خل اللون أزرق')
  assert.match(s[3][2], /^رجع لي: /)
  // والرسالة الجاية تشوف كل شيء بترتيبه.
  await ask('وبعدين؟')
  assert.deepEqual(lastChat(mock, 'anthropic').messages.map((m) => m.role), ['user', 'assistant', 'user', 'assistant', 'user'])
})

test('كل محادثة لها رمز، وما يتغير بين رسائلها', async () => {
  const mark = () => /\[user-message ([0-9a-f]{16})\]/.exec(lastChat(mock, 'anthropic').system)[1]
  await fresh(ID.cw)
  await ask('أ')
  const one = mark()
  await ask('ب')
  assert.equal(mark(), one)
  await fresh(ID.cw)
  await ask('ج')
  assert.notEqual(mark(), one)
})

test('ما يستخدم أداة: تنرسل أول ما يخلص. ومعها @ لحساب ثاني، أو أمر: تنتظر دورها بترتيبها', async () => {
  await fresh(ID.cw)
  mock.reset()
  await sendMessage(page, `ابنِ ${WORK}`)
  await working()
  for (const t of ['@ChatGPT راجع شغله', 'ثم هذا']) {
    await page.locator('#message').fill(t)
    await page.locator('#message').press('Enter')
    await page.locator('.waiting-item', { hasText: t }).waitFor()
  }
  assert.match(await waiting().first().innerText(), /توصله وهو يشتغل|أول ما يخلص/)
  await page.waitForFunction(() => document.querySelectorAll('.msg-user').length === 3)
  await waitIdle(page)
  assert.deepEqual((await replies(page)).map((r) => r.who), ['Claude · العمل', 'ChatGPT · شخصي', 'Claude · العمل'])
  const s = await story()
  assert.deepEqual(s.map((m) => m[0]), ['user', 'assistant', 'user', 'assistant', 'user', 'assistant'])
  assert.doesNotMatch(s[1][2], /راجع شغله|ثم هذا/, 'رسالة ChatGPT ما وصلت Claude، واللي بعدها ما سبقتها')
})

test('✕ يرجّعها لمربع الكتابة. و«إيقاف» يوقفه ويرسل اللي ينتظر', async () => {
  await fresh(ID.gpt)
  await sendMessage(page, '[slow] قصة')
  await page.waitForFunction(() => (document.querySelector('.reply .reply-body')?.textContent ?? '').length > 30)
  await sendMessage(page, 'لا، قصيدة')
  await waiting().waitFor()
  await page.getByRole('button', { name: 'رجّع الرسالة للكتابة' }).click()
  await page.waitForFunction(() => document.querySelector('#message').value === 'لا، قصيدة')
  assert.equal(await waiting().count(), 0)
  await page.getByRole('button', { name: 'إرسال' }).click()
  await waiting().waitFor()
  await page.getByRole('button', { name: 'إيقاف' }).click()
  await page.waitForFunction(() => document.querySelectorAll('.reply').length === 2)
  await waitIdle(page)
  const s = await story()
  assert.deepEqual(s.map((m) => m.slice(0, 2)), [['user', 'done'], ['assistant', 'stopped'], ['user', 'done'], ['assistant', 'done']])
  assert.equal(s[2][2], 'لا، قصيدة')
})

test('وقف حسابه: رسالتك تبقى تنتظر بدل ما تضيع، وترسلها أنت', async () => {
  await page.evaluate((cw) => window.jisr.routes.set({ from: cw, to: null, then: 'stop' }), ID.cw)
  await fresh(ID.cw)
  await sendMessage(page, '[slow] شيء')
  await page.waitForFunction(() => (document.querySelector('.reply .reply-body')?.textContent ?? '').length > 30)
  mock.setFail('anthropic', '429')
  await page.evaluate(async ([id, cw]) => {
    await window.jisr.chat.send({ threadId: id, text: 'يطيح', profileId: cw })
    await window.jisr.chat.send({ threadId: id, text: 'الثانية', profileId: cw })
    await window.jisr.chat.stop(id)
  }, [await threadId(), ID.cw])
  await page.locator('.failed-card').waitFor()
  await waitIdle(page)
  assert.match(await waiting().innerText(), /الثانية[\s\S]*تنتظر[\s\S]*أرسلها الآن/)
  assert.ok(await page.locator('.failed-card').isVisible())
  mock.setFail('anthropic', null)
  await page.getByRole('button', { name: 'أرسلها الآن' }).click()
  await page.waitForFunction(() => document.querySelectorAll('.msg-user').length === 3)
  await waitIdle(page)
  assert.equal(await waiting().count(), 0)
  assert.match((await replies(page)).at(-1).text, /الثانية/)
})

test('وقف حسابه ونقلت على حساب ثاني: اللي ينتظر يروح معه', async () => {
  await fresh(ID.cw)
  mock.setFail('anthropic', '429')
  await page.evaluate(async ([id, cw]) => {
    await window.jisr.chat.send({ threadId: id, text: 'يطيح', profileId: cw })
    await window.jisr.chat.send({ threadId: id, text: 'الثانية', profileId: cw })
  }, [await threadId(), ID.cw])
  await page.locator('.failed-card').waitFor()
  await waitIdle(page)
  await page.locator('.failed-card').getByRole('button', { name: /^أكمل على ChatGPT · شخصي/ }).click()
  await page.waitForFunction(() => document.querySelectorAll('.msg-user').length === 2)
  await waitIdle(page)
  mock.setFail('anthropic', null)
  assert.equal(await waiting().count(), 0)
  assert.deepEqual((await replies(page)).slice(-2).map((r) => r.who), ['ChatGPT · شخصي', 'ChatGPT · شخصي'])
  assert.match((await replies(page)).at(-1).text, /الثانية/)
})

test('نقلت على حساب ثاني ووقف هو بعد: اللي ينتظر يبقى للأول', async () => {
  // «انتظر وكمّل» يعيد المحاولة وحده كل لحظة في الاختبار.
  await page.evaluate((gpt) => window.jisr.routes.set({ from: gpt, to: null, then: 'stop' }), ID.gpt)
  await fresh(ID.cw)
  mock.setFail('anthropic', '429')
  await page.evaluate(async ([id, cw]) => {
    await window.jisr.chat.send({ threadId: id, text: 'يطيح', profileId: cw })
    await window.jisr.chat.send({ threadId: id, text: 'الثانية', profileId: cw })
  }, [await threadId(), ID.cw])
  await page.locator('.failed-card').waitFor()
  await waitIdle(page)
  mock.setFail('openai', '429')
  await page.locator('.failed-card').getByRole('button', { name: /^أكمل على ChatGPT · شخصي/ }).click()
  await page.waitForFunction(() => document.querySelectorAll('.reply').length === 2)
  await waitIdle(page)
  assert.match(await waiting().innerText(), /الثانية/)
  // رجع الأول، وكمّل: رسالتك له هو.
  mock.setFail('anthropic', null)
  await page.evaluate(([id, cw]) => window.jisr.chat.retry({ threadId: id, profileId: cw }), [await threadId(), ID.cw])
  await until(page, async (id) => { const d = await window.jisr.threads.get(id); return !d.busy && d.waiting.length === 0 }, await threadId())
  mock.setFail('openai', null)
  assert.deepEqual((await replies(page)).slice(-2).map((r) => r.who), ['Claude · العمل', 'Claude · العمل'])
})

test('الحساب انحذف ورسالته تنتظر: يرد عليها حسابك المختار', async () => {
  const x = await page.evaluate(() => window.jisr.profiles.add({ provider: 'openai', name: 'مؤقت', apiKey: 'sk-test-good-key-1234567890' }))
  const id = await fresh(ID.gpt)
  await sendMessage(page, '[slow] شيء')
  await page.waitForFunction(() => (document.querySelector('.reply .reply-body')?.textContent ?? '').length > 30)
  await page.evaluate(([id, x]) => window.jisr.chat.send({ threadId: id, text: 'لك أنت', profileId: x }), [id, x.id])
  await waiting().waitFor()
  assert.match(await waiting().innerText(), /أول ما يخلص/, 'مو للي يشتغل الآن')
  await page.evaluate((x) => window.jisr.profiles.remove(x), x.id)
  await page.getByRole('button', { name: 'إيقاف' }).click()
  await page.waitForFunction(() => document.querySelectorAll('.reply').length === 2)
  await waitIdle(page)
  assert.deepEqual((await replies(page)).at(-1).who, 'ChatGPT · شخصي')
  assert.match((await replies(page)).at(-1).text, /لك أنت/)
})

const member = (profileId, role, reviews = false, job = '') => ({ profileId, role, job, reviews })
async function teamThread(team, settings = {}) {
  await fresh(ID.cw)
  await page.evaluate(async ([id, team, settings]) => {
    await window.jisr.settings.set({ duoKind: 'parallel', duoRounds: 3, teamTalk: 'all', team, ...settings })
    localStorage.setItem('jisr.ui', JSON.stringify({ expanded: {}, activeThreadId: id, mode: 'duo' }))
  }, [await threadId(), team, settings])
  await page.reload()
  await page.waitForSelector('.agents')
}
const lanes = async (round) => (await detail()).messages.filter((m) => m.role === 'assistant' && m.round === round).map((m) => m.lane).sort().join('')

test('معًا: الخمسة كلهم، حتى المراجعين، يبدؤون في نفس اللحظة كل جولة', async () => {
  await teamThread([member(ID.cw, 'المبرمج'), member(ID.gpt, 'المصمم', true), member(ID.cp, 'المختبِر', true), member(ID.gpt, 'الناقد', true), member(ID.cw, 'المراجع', true)])
  assert.match(await page.locator('.duo-desc').textContent(), /^المبرمج والمصمم والمختبِر والناقد والمراجع يشتغلون معًا في نفس اللحظة، ويتبادلون شغلهم وملاحظاتهم كل جولة/)
  await page.waitForFunction(() => /حتى ١٥ طلبات/.test(document.querySelector('.duo-estimate')?.textContent ?? ''))
  mock.reset()
  mock.setDelay(60)
  await sendMessage(page, 'ابنوا صفحة')
  await page.waitForFunction(() => document.querySelectorAll('.duo-card').length === 5)
  // كلهم ينكتبون الآن، ولا واحد خلص.
  assert.equal((await detail()).messages.filter((m) => m.status === 'streaming').length, 5)
  if (process.env.JISR_SHOT) await page.screenshot({ path: `${process.env.JISR_SHOT}-2.png` })
  mock.setDelay(0)
  await waitIdle(page, 30_000)
  assert.equal(mock.chats().length, 15)
  for (const r of [1, 2, 3]) assert.equal(await lanes(r), 'abcde', `جولة ${r}`)
  const at = mock.chats().slice(0, 5).map((c) => c.at)
  assert.ok(Math.max(...at) - Math.min(...at) < 1500, `${Math.max(...at) - Math.min(...at)}ms`)
  const first = mock.chats().slice(0, 5).map((c) => JSON.stringify(c.body))
  assert.ok(first.every((b) => b.includes('الكل يشتغل الآن في نفس الوقت')))
  assert.equal(first.filter((b) => b.includes('ابدأ مهمتك من الحين')).length, 4)
})

test('موافقة المراجع في الجولة الأولى ما تنهي الشغل: ما شاف شيئًا للحين', async () => {
  await teamThread([member(ID.cw, 'الكاتب [ok]'), member(ID.gpt, 'المراجع', true)])
  mock.reset()
  await sendMessage(page, 'جملة')
  await page.waitForSelector('.duo-card')
  await waitIdle(page)
  assert.equal(await lanes(1), 'ab')
  assert.equal(await lanes(2), 'ab')
  assert.equal(await lanes(3), '', 'وافق في الثانية')
})

test('فريق كله مراجعين يشتغل معًا، وبالترتيب ما ينفع', async () => {
  await teamThread([member(ID.cw, 'ناقد', true), member(ID.gpt, 'مختبر', true)], { duoRounds: 1 })
  assert.equal(await page.locator('.agents-problem').count(), 0)
  mock.reset()
  await sendMessage(page, 'شوفوا')
  await page.waitForSelector('.duo-card')
  await waitIdle(page)
  assert.equal(mock.chats().length, 2)
  await page.getByRole('button', { name: 'بالترتيب', exact: true }).click()
  await page.locator('.agents-problem').waitFor()
})

test('معًا: وقف حساب واحد، غيره يكمل مكانه والباقون ما يتعطلون', async () => {
  await teamThread([member(ID.cw, 'المبرمج'), member(ID.gpt, 'المراجع', true)], { duoRounds: 2 })
  mock.setFail('anthropic', '429')
  mock.reset()
  await sendMessage(page, 'ابنوا')
  await page.waitForSelector('.duo-card-handoff')
  await waitIdle(page)
  mock.setFail('anthropic', null)
  const list = (await detail()).messages.filter((m) => m.role === 'assistant')
  assert.equal(list.filter((m) => m.status === 'error').length, 1)
  assert.equal(list.filter((m) => m.round === 2 && m.status === 'done').length, 2, 'الجولة الثانية كملت بالاثنين')
})

test('رسالة للفريق وهو يشتغل: توصل للكل، وتبان تحت جولتها', async () => {
  await teamThread([member(ID.cw, 'المبرمج'), member(ID.gpt, 'المصمم')])
  mock.reset()
  mock.setDelay(100)
  await sendMessage(page, 'ابنوا صفحة هبوط لمقهى')
  await page.waitForFunction(() => document.querySelectorAll('.duo-card').length === 2)
  await sendMessage(page, 'خلوها بالأخضر')
  await page.locator('.run-news .msg-user', { hasText: 'خلوها بالأخضر' }).waitFor()
  if (process.env.JISR_SHOT) await page.screenshot({ path: `${process.env.JISR_SHOT}-3.png` })
  mock.setDelay(0)
  await waitIdle(page, 30_000)
  assert.equal(await waiting().count(), 0)
  assert.equal((await detail()).runs.length, 1, 'نفس الفريق، ما بدأ واحد جديد')
  assert.equal(mock.chats().length, 4, 'ما استخدموا أدوات: كل واحد كمل عليها بعد ما خلص')
  for (const c of mock.chats().slice(2)) assert.match(JSON.stringify(c.body.messages.at(-1)), /رسالة جديدة من المستخدم للفريق\]\\nخلوها بالأخضر/)
  assert.deepEqual(await contrastFailures(page), [])
})

test('رسالة للفريق وسط أداة: توصل مع نتيجتها، وما يعيدون الشغل', async () => {
  await teamThread([member(ID.cw, 'المبرمج'), member(ID.gpt, 'المصمم')])
  mock.reset()
  await sendMessage(page, `ابنوا ${WORK}`)
  await page.waitForFunction(() => [...document.querySelectorAll('.duo-card')].filter((c) => /استخدم/.test(c.textContent)).length === 2)
  await sendMessage(page, 'وأضيفوا شعار')
  await page.locator('.run-news').waitFor()
  await waitIdle(page, 30_000)
  assert.equal(mock.chats().length, 4)
  for (const c of mock.chats().slice(2)) assert.match(JSON.stringify(c.body), /\[user-message [0-9a-f]{16}\]\\nوأضيفوا شعار/)
})

test('رسالتين للفريق وراء بعض والمحادثة مشغولة: فريقين بترتيبهم', async () => {
  await teamThread([member(ID.cw, 'المبرمج'), member(ID.gpt, 'المصمم')])
  const id = await threadId()
  mock.setDelay(300)
  await page.evaluate(async ([id, cw]) => {
    const { team } = (await window.jisr.bootstrap()).settings
    const start = (text) => window.jisr.duo.start({ threadId: id, text, members: team, kind: 'parallel', rounds: 1 })
    await window.jisr.chat.send({ threadId: id, text: 'شيء', profileId: cw })
    await start('الأولى')
    await start('الثانية')
  }, [id, ID.cw])
  await page.waitForFunction(() => document.querySelectorAll('.waiting-item').length === 2)
  mock.reset()
  await page.evaluate((id) => window.jisr.chat.stop(id), id)
  mock.setDelay(0)
  await until(page, async (id) => { const d = await window.jisr.threads.get(id); return !d.busy && d.runs.length === 2 }, id)
  const d = await detail()
  assert.deepEqual(d.waiting, [])
  assert.deepEqual(d.messages.filter((m) => m.role === 'user').map((m) => m.content), ['شيء', 'الأولى', 'الثانية'])
  assert.equal(mock.chats().length, 4)
  assert.ok(mock.chats().slice(2).every((c) => JSON.stringify(c.body).includes('الأولى')), 'الفريق الثاني يعرف شغل الأول')
})

test('أوقفت الفريق ورسالتك ما قرأها أحد: ما تضيع، يبدؤون عليها', async () => {
  await teamThread([member(ID.cw, 'المبرمج'), member(ID.gpt, 'المصمم')], { duoRounds: 1 })
  mock.setDelay(200)
  await sendMessage(page, 'ابنوا صفحة')
  await page.waitForFunction(() => document.querySelectorAll('.duo-card').length === 2)
  await sendMessage(page, 'لا، تطبيق')
  await page.locator('.run-news').waitFor()
  mock.setDelay(0)
  mock.reset()
  await page.getByRole('button', { name: 'إيقاف' }).first().click()
  await until(page, async (id) => { const d = await window.jisr.threads.get(id); return !d.busy && d.runs.length === 2 }, await threadId())
  const d = await detail()
  assert.deepEqual(d.messages.filter((m) => m.role === 'user').map((m) => m.content), ['ابنوا صفحة', 'لا، تطبيق'], 'مرة وحدة بس')
  assert.equal(d.messages.filter((m) => m.runId === d.messages.at(-1).runId && m.status === 'done').length, 3)
  assert.equal(await page.locator('.run-news').count(), 0)
})

let plan
test('الاشتراك: برنامج Claude واحد لكل الرسائل، وتغيير الجهد يشغّله من جديد على نفس الجلسة', async () => {
  await page.evaluate(() => {
    localStorage.setItem('jisr.ui', JSON.stringify({ expanded: {}, activeThreadId: null, mode: 'chat' }))
  })
  writeFileSync(join(fake, 'browser.json'), JSON.stringify({ email: 'one@example.com', plan: 'max' }))
  plan = await page.evaluate(() => window.jisr.plans.signIn({ provider: 'anthropic', name: 'اشتراكي' }))
  await fresh(plan.id)
  for (const t of ['أولى', 'ثانية', 'ثالثة']) await ask(t)
  const c = chats()
  assert.equal(c.length, 3)
  assert.equal(new Set(c.map((x) => x.pid)).size, 1, 'نفس البرنامج')
  assert.equal(c[1].prompt, 'ثانية', 'الجديد بس')
  assert.ok(c[0].args.includes('--session-id'))
  await page.evaluate((id) => window.jisr.profiles.update(id, { effort: 'low' }), plan.id)
  await ask('رابعة')
  const d = chats().at(-1)
  assert.notEqual(d.pid, c[0].pid)
  assert.equal(d.args[d.args.indexOf('--resume') + 1], c[0].args[c[0].args.indexOf('--session-id') + 1])
  assert.equal(d.args[d.args.indexOf('--effort') + 1], 'low')
  assert.equal(d.prompt, 'رابعة')
})

test('الاشتراك: وصل للحد ثم رجع، ورسالة وسط الشغل، والإيقاف: كلها سليمة مع البرنامج الجاهز', async () => {
  await fresh(plan.id)
  await ask('أولى')
  const one = chats().at(-1)
  await sendMessage(page, `ابنِ ${WORK}`)
  await working()
  await sendMessage(page, 'بسرعة')
  await waitIdle(page)
  assert.equal(chats().at(-1).pid, one.pid)
  assert.match(log().findLast((l) => l.kind === 'use').answer.result.content[0].text, /^\[user-message [0-9a-f]{16}\]\nبسرعة\n/)
  assert.deepEqual((await story()).map((m) => m[0]), ['user', 'assistant', 'user', 'assistant', 'user', 'assistant'])
  await ask('والآن؟')
  assert.equal(chats().at(-1).prompt, 'والآن؟', 'الجلسة تعرف رسالتك اللي وصلتها وسط الشغل')

  await sendMessage(page, '[slow] طويل طويل طويل')
  await page.waitForFunction(() => /طويل/.test(document.querySelector('.reply:last-child .reply-body')?.textContent ?? ''))
  await page.getByRole('button', { name: 'إيقاف' }).click()
  await waitIdle(page)
  await ask('بعد الإيقاف')
  const after = chats().at(-1)
  assert.notEqual(after.pid, one.pid)
  assert.match(after.prompt, /^<conversation>[\s\S]*بسرعة[\s\S]*بعد الإيقاف$/, 'جلسة جديدة بالمحادثة كاملة')
})

test('الفريق بالاشتراك: كل عضو له جلسته، والجولة الثانية تنرسل له الجديد بس', async () => {
  await fresh(ID.cw)
  await ask('كلام قديم طويل قبل الفريق')
  await page.evaluate(async ([id, team]) => {
    await window.jisr.settings.set({ duoKind: 'parallel', duoRounds: 2, teamTalk: 'all', team })
    localStorage.setItem('jisr.ui', JSON.stringify({ expanded: {}, activeThreadId: id, mode: 'duo' }))
  }, [await threadId(), [member(plan.id, 'المبرمج'), member(plan.id, 'المراجع', true)]])
  await page.reload()
  await page.waitForSelector('.agents')
  const n = chats().length
  await sendMessage(page, 'ابنوا')
  await page.waitForSelector('.duo-card')
  await waitIdle(page)
  const c = chats().slice(n)
  assert.equal(c.length, 4)
  assert.equal(new Set(c.map((x) => x.pid)).size, 2, 'برنامج لكل عضو، يبقى للجولة الثانية')
  assert.ok(c.slice(0, 2).every((x) => x.prompt.includes('كلام قديم طويل قبل الفريق')))
  assert.ok(c.slice(2).every((x) => !x.prompt.includes('كلام قديم') && !x.prompt.includes('أنت في فريق')), c[2].prompt)
  assert.match(c.slice(2).map((x) => x.prompt).join('\n'), /\[من «المبرمج»\]/)
})

test('تنقفل وهي تنتظر: ترجع لك بعد التشغيل', async () => {
  await page.evaluate(() => localStorage.setItem('jisr.ui', JSON.stringify({ expanded: {}, activeThreadId: null, mode: 'chat' })))
  await fresh(ID.gpt)
  await sendMessage(page, '[slow] قصة')
  await page.waitForSelector('.reply')
  await page.evaluate(async () => {
    const c = new OffscreenCanvas(40, 20)
    c.getContext('2d').fillRect(0, 0, 40, 10)
    const dt = new DataTransfer()
    dt.items.add(new File([await c.convertToBlob({ type: 'image/png' })], 'لقطة.png', { type: 'image/png' }))
    document.querySelector('.pane').dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: dt }))
  })
  await until(page, () => document.querySelectorAll('.attached-item:not(.pulse)').length === 1)
  await sendMessage(page, 'رسالة ما وصلت')
  await waiting().waitFor()
  assert.match(await waiting().innerText(), /مع مرفقاتها، أول ما يخلص/)
  assert.deepEqual(j.problems, [])
  assert.deepEqual(mainErrors(j.mainLog), [])
  await j.close({ keep: true })
  j = await startJisr({ ...options, dir: j.base, mock, seed: null })
  page = j.page
  await waiting().waitFor()
  assert.match(await waiting().innerText(), /رسالة ما وصلت/)
  mock.reset()
  await page.getByRole('button', { name: 'أرسلها الآن' }).click()
  await page.waitForFunction(() => document.querySelectorAll('.reply').length === 2)
  await waitIdle(page)
  assert.match(JSON.stringify(mock.chats()[0].body), /data:image\/png;base64,/, 'الصورة ما انحذفت مع إعادة التشغيل')
})

test('ما صار أي خطأ في الواجهة ولا في العملية الرئيسية', () => {
  assert.deepEqual(j.problems, [])
  assert.deepEqual(mainErrors(j.mainLog), [])
})
