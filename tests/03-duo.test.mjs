// فريق الوكلاء: كاتب ثم مراجع (جولات حتى «موافق» أو الحد)، معًا، التسليم إذا توقف أحدهم، الإيقاف،
// فريق من ٣ بأدوار تكتبها أنت، الحساب الواحد بدورين، أعضاء يسألون بعض مباشرة، وتحديد مين يستلم من مين.
// الخادم الوهمي مكان Claude و ChatGPT.

import { after, before, test } from 'node:test'
import assert from 'node:assert/strict'
import { ID, lastChat, mainErrors, startJisr, until, waitIdle } from './helpers/app.mjs'
import { contrastFailures } from './helpers/checks.mjs'

let j
let page
let mock

before(async () => {
  j = await startJisr()
  ;({ page, mock } = j)
})

after(async () => {
  await j?.close()
})

const writer = (profileId) => ({ profileId, role: 'الكاتب', job: 'اكتب الحل كاملًا، وطبّق ملاحظات المراجع.', reviews: false })
const reviewer = (profileId) => ({ profileId, role: 'المراجع', job: 'راجع شغل الفريق، وأعط ملاحظات محددة. إذا كل شيء تمام اكتب: موافق', reviews: true })

/** محادثة جديدة في وضع الفريق. بدون فريق: Claude · العمل يكتب، ChatGPT · شخصي يراجع. */
async function teamThread(settings = {}) {
  const t = await page.evaluate((g) => window.jisr.threads.create(g), ID.design)
  await page.evaluate(
    async ({ id, team, settings }) => {
      await window.jisr.settings.set({ duoKind: 'sequential', duoRounds: 3, teamTalk: 'all', team, ...settings })
      localStorage.setItem('jisr.ui', JSON.stringify({ expanded: {}, activeThreadId: id, mode: 'duo' }))
    },
    { id: t.id, team: [writer(ID.cw), reviewer(ID.gpt)], settings }
  )
  await page.reload()
  await page.waitForSelector('.agents')
  return t.id
}

async function send(text) {
  await page.locator('#message').fill(text)
  await page.getByRole('button', { name: 'إرسال' }).click()
  await page.waitForSelector('.duo-prompt')
  await waitIdle(page)
}

/** كل الردود بالترتيب: عمود العضو، الجولة، والنص. */
const cards = () =>
  page.locator('.run').last().locator('.duo-cell').evaluateAll((cells) =>
    cells.flatMap((cell) =>
      [...cell.querySelectorAll('.duo-card')].map((c) => ({
        lane: cell.dataset.lane,
        label: c.querySelector('.duo-card-label').textContent,
        text: c.innerText.replace(c.querySelector('.duo-card-label').innerText, '').trim(),
        stopped: c.classList.contains('duo-card-stopped'),
        handoff: c.classList.contains('duo-card-handoff')
      }))
    )
  )
const prompts = () => mock.chats().map((c) => c.body.messages.filter((m) => m.role === 'user').at(-1).content)
/** أدوار اللوحة بالترتيب، وفتح إعدادات وكيل. */
const roles = () => page.locator('.agent-lines strong').allTextContents()
const openAgent = async (name) => {
  const b = page.getByRole('button', { name: `إعدادات ${name}`, exact: true })
  if ((await b.getAttribute('aria-expanded')) === 'false') await b.click()
}
const roundsBox = () => page.locator('.agent-field', { hasText: 'حد الجولات' }).locator('select')
const settings = () => page.evaluate(() => window.jisr.bootstrap().then((b) => b.settings))

test('شاشة الفريق: الوصف، القالب، الطريقة، الحد، التقدير، والأعضاء', async () => {
  await teamThread()
  assert.match(await page.locator('.duo-desc').textContent(), /^الكاتب، والمراجع يراجع بعد كل جولة/)
  assert.equal(await page.getByRole('button', { name: 'بالترتيب', exact: true }).getAttribute('aria-pressed'), 'true')
  assert.equal(await page.getByRole('button', { name: 'الكل مع الكل', exact: true }).getAttribute('aria-pressed'), 'true')
  const rounds = roundsBox()
  assert.equal(await rounds.inputValue(), '3')
  await page.waitForSelector('.duo-estimate')
  assert.match(await page.locator('.duo-estimate').textContent(), /^تقديريًا: حتى ٥ طلبات، نحو .+ رمز$/)
  assert.deepEqual(await roles(), ['الكاتب', 'المراجع'])
  await openAgent('الكاتب')
  assert.equal(await page.getByLabel('حساب الكاتب').inputValue(), ID.cw)
  assert.equal(await page.getByLabel('مهمة الكاتب').inputValue(), 'اكتب الحل كاملًا، وطبّق ملاحظات المراجع.')
  await openAgent('المراجع')
  assert.equal(await page.getByLabel('حساب المراجع').inputValue(), ID.gpt)
  assert.equal(await page.locator('.duo-hint').textContent(), 'اكتب رسالة للفريق في الأسفل.')
  assert.equal(await page.locator('.active-account').textContent(), 'الوكلاء: الكاتبثمالمراجع')
  assert.equal(await page.locator('#message').getAttribute('placeholder'), 'رسالة للفريق…')

  await rounds.selectOption('5')
  await page.waitForFunction(() => /حتى ٩ طلبات/.test(document.querySelector('.duo-estimate')?.textContent ?? ''))
  await rounds.selectOption('3')
  assert.deepEqual(await contrastFailures(page), [])
})

test('كاتب ثم مراجع: ٣ جولات = ٥ ردود. كل واحد يعرف دوره، والمراجع يستلم المسودة، والكاتب الملاحظات', async () => {
  await teamThread()
  mock.reset()
  await send('اكتب شعارًا قصيرًا لتطبيق جسر')
  const c = await cards()
  assert.deepEqual(
    c.map((x) => [x.lane, x.label]),
    [
      ['a', 'الجولة ١'],
      ['b', 'الجولة ١'],
      ['a', 'الجولة ٢'],
      ['b', 'الجولة ٢'],
      ['a', 'الجولة ٣']
    ]
  )
  assert.equal(c[1].text, 'ملاحظة من ChatGPT: أضف مثالًا واحدًا.')
  assert.equal(c[2].text, 'نسخة معدّلة من Claude بعد الملاحظات.')
  assert.deepEqual(await page.locator('.round-dot').allTextContents(), ['١', '٢', '٣'])
  assert.deepEqual(await page.locator('.run .lane-name').allTextContents(), ['الكاتب', 'المراجع'])
  assert.equal(await page.locator('.round-active').count(), 0, 'انتهى: ما فيه جولة نشطة')

  assert.deepEqual(mock.chats().map((x) => x.provider), ['anthropic', 'openai', 'anthropic', 'openai', 'anthropic'])
  const p = prompts()
  assert.match(p[0], /^\[أنت في فريق من 2 داخل جسر\]\n- «الكاتب»: اكتب الحل كاملًا/)
  assert.match(p[0], /أنت «الكاتب»\. مهمتك: اكتب الحل كاملًا/)
  assert.match(p[0], /\[طلب المستخدم\]\nاكتب شعارًا قصيرًا لتطبيق جسر$/)
  assert.match(p[1], /أنت «المراجع»\./)
  assert.match(p[1], /\[من «الكاتب»\]\nرد Claude الوهمي/)
  assert.match(p[1], /وأعط كل عضو ملاحظاته باسمه\. إذا ما فيه شيء اكتب في أول سطر: موافق$/)
  assert.match(p[2], /^\[ملاحظات «المراجع»\]\nملاحظة من ChatGPT: أضف مثالًا واحدًا\.\n\nطبّق اللي يخصك من الملاحظات، وأرسل نسختك كاملة\.$/)
  // الكاتب يكمل محادثته هو: الطلب، رده، الملاحظات، رده، الملاحظات.
  assert.deepEqual(lastChat(mock, 'anthropic').messages.map((m) => m.role), ['user', 'assistant', 'user', 'assistant', 'user'])
})

test('المراجع يكتب «موافق»: تنتهي الجولات مباشرة', async () => {
  await teamThread()
  mock.reset()
  await send('[approve] جملة ترحيب')
  const c = await cards()
  assert.deepEqual(c.map((x) => [x.lane, x.text === 'موافق']), [['a', false], ['b', true]])
  assert.equal(mock.chats().length, 2)
})

test('معًا: نفس الرسالة للاثنين في نفس الوقت، كل واحد في عموده', async () => {
  await teamThread({ duoKind: 'parallel', team: [{ profileId: ID.cw, role: 'الأول', job: '', reviews: false }, { profileId: ID.gpt, role: 'الثاني', job: '', reviews: false }] })
  assert.match(await page.locator('.duo-desc').textContent(), /^الأول والثاني يشتغلون معًا/)
  assert.equal(await roundsBox().count(), 0, 'ما فيه مراجع، فما فيه جولات')
  assert.equal(await page.locator('.active-account').textContent(), 'الوكلاء: الأولوالثاني')
  mock.reset()
  await send('قارن بين لغتين برمجة')
  const c = await cards()
  assert.deepEqual(c.map((x) => x.lane), ['a', 'b'])
  assert.match(c[0].text, /^رد Claude الوهمي/)
  assert.match(c[1].text, /^رد ChatGPT الوهمي/)
  assert.ok(prompts().every((p) => p.endsWith('[طلب المستخدم]\nقارن بين لغتين برمجة')), 'ما شاف أحد رد الثاني قبل ما يرد')
  assert.equal(await page.locator('.round-row').count(), 0)
})

test('إذا توقف الكاتب، المراجع يكمل مكانه بنفس السياق', async () => {
  await teamThread()
  mock.setFail('anthropic', '429')
  mock.reset()
  await send('اكتب خطة قصيرة')
  mock.setFail('anthropic', null)
  const c = await cards()
  assert.equal(c.length, 2)
  assert.equal(c[0].stopped, true)
  assert.equal(c[0].text, 'توقف Claude: وصل هذا الحساب لحد الطلبات.')
  assert.equal(c[1].handoff, true)
  assert.equal(c[1].label, 'الجولة ١ · أكمل مكان Claude')
  assert.match(c[1].text, /^رد ChatGPT الوهمي على: «\[أنت في فريق/)
  await page.getByRole('button', { name: 'محادثة', exact: true }).click()
  await page.waitForSelector('.thread')
  assert.equal(await page.locator('.switch-line').last().textContent(), 'توقف Claude · العمل، فأكمل ChatGPT · شخصي — السياق كامل')
})

test('«إيقاف» يوقف الفريق في النص، ويرجع للمحادثة العادية إذا ما فيه شغل', async () => {
  await teamThread()
  await page.locator('#message').fill('[slow] اكتب مقالًا')
  await page.getByRole('button', { name: 'إرسال' }).click()
  await page.waitForSelector('.duo-card')
  await page.waitForFunction(() => (document.querySelector('.duo-card')?.textContent ?? '').length > 40)
  await page.locator('.duo-bar').getByRole('button', { name: 'إيقاف' }).click()
  await page.waitForFunction(() => document.querySelector('.duo-prompt .meta-note')?.textContent === 'أوقفت الفريق.')
  await waitIdle(page)
  const c = await cards()
  assert.equal(c.length, 1, 'المراجع ما بدأ')
  assert.match(c[0].text, /أوقفته قبل أن يكمل\.$/)
  await page.locator('.duo-bar').getByRole('button', { name: 'إيقاف' }).click()
  assert.equal(await page.getByRole('button', { name: 'محادثة', exact: true }).getAttribute('aria-pressed'), 'true')
})

test('Ctrl+Shift+H يبدّل الوضع، ويوقف الفريق إذا كان شغال', async () => {
  await teamThread()
  await page.locator('#message').click()
  await page.keyboard.press('Control+Shift+KeyH')
  assert.equal(await page.getByRole('button', { name: 'محادثة', exact: true }).getAttribute('aria-pressed'), 'true')
  await page.keyboard.press('Control+Shift+KeyH')
  assert.equal(await page.getByRole('button', { name: 'فريق', exact: true }).getAttribute('aria-pressed'), 'true')
  await page.locator('#message').fill('[slow] شيء طويل')
  await page.getByRole('button', { name: 'إرسال' }).click()
  await page.waitForSelector('.duo-card')
  await page.keyboard.press('Control+Shift+KeyH')
  await page.waitForFunction(() => document.querySelector('.duo-prompt .meta-note')?.textContent === 'أوقفت الفريق.')
  await waitIdle(page)
})

test('قالب «مبرمج وواجهة ومراجع»، والحساب الواحد بدورين: كل واحد يبني على اللي قبله', async () => {
  await teamThread()
  await page.locator('.agent-field', { hasText: 'فريق جاهز' }).locator('select').selectOption('build')
  await page.waitForFunction(() => document.querySelectorAll('.agent').length === 3)
  assert.deepEqual(await roles(), ['المبرمج', 'الواجهة', 'المراجع'])
  // الواجهة يشتغل بنفس حساب المبرمج.
  await openAgent('الواجهة')
  await page.getByLabel('حساب الواجهة').selectOption(ID.cw)
  await until(page, async (cw) => (await window.jisr.bootstrap()).settings.team[1].profileId === cw, ID.cw)
  assert.match(await page.locator('.duo-desc').textContent(), /^المبرمج ثم الواجهة، والمراجع يراجع بعد كل جولة/)
  await page.waitForFunction(() => /حتى ٨ طلبات/.test(document.querySelector('.duo-estimate')?.textContent ?? ''))
  await roundsBox().selectOption('1')
  mock.reset()
  await send('سوّ لي صفحة تسجيل')
  const c = await cards()
  assert.deepEqual(c.map((x) => x.lane), ['a', 'b', 'c'])
  assert.deepEqual(await page.locator('.run').last().locator('.lane-name').allTextContents(), ['المبرمج', 'الواجهة', 'المراجع'])
  assert.deepEqual(mock.chats().map((x) => x.provider), ['anthropic', 'anthropic', 'openai'])
  const p = prompts()
  assert.match(p[1], /أنت «الواجهة»\./)
  assert.match(p[1], /\[من «المبرمج»\]\nرد Claude الوهمي/, 'الواجهة يشوف شغل المبرمج')
  assert.match(p[2], /\[من «المبرمج»\][\s\S]*\[من «الواجهة»\]/, 'المراجع يشوف شغل الاثنين')
  assert.equal(c.at(-1).text, 'ملاحظة من ChatGPT: أضف مثالًا واحدًا.', 'جولة وحدة: المراجع يراجع مرة')
  // كل دور له محادثته، حتى لو الحساب نفسه.
  assert.equal(mock.chats()[1].body.messages.filter((m) => m.role === 'assistant').length, 0)
})

test('عضو يسأل عضو ثاني مباشرة: «@الواجهة: سؤال»، يجيه الرد، ويكمل', async () => {
  await teamThread({ team: [{ profileId: ID.cw, role: 'المبرمج', job: '', reviews: false }, { profileId: ID.gpt, role: 'الواجهة', job: '', reviews: false }] })
  mock.reset()
  await send('[ask:الواجهة] ابنوا صفحة')
  const c = await cards()
  // كل عمود بالترتيب: المبرمج سأل ثم كمّل، والواجهة جاوب ثم سوّى شغله.
  const lane = (l) => c.filter((x) => x.lane === l).map((x) => x.text)
  assert.equal(c.length, 4)
  assert.match(lane('a')[0], /^أحتاج أعرف شيء\.\s+@الواجهة: وش اللون؟$/)
  assert.equal(lane('a')[1], 'كملت بعد الرد يا Claude.')
  assert.equal(lane('b')[0], 'جواب من ChatGPT: الأخضر.')
  assert.match(lane('b')[1], /^رد ChatGPT الوهمي/, 'وبعدها الواجهة يسوي شغله')
  const p = prompts()
  assert.match(p[0], /تقدر تسأل واحد منهم مباشرة: اكتب في سطر لحاله @اسم-الدور: سؤالك/)
  assert.match(p[1], /\[سؤال لك من «المبرمج»\]\nوش اللون؟\n\nرد عليه مباشرة وباختصار\.$/)
  assert.match(p[2], /^\[رد «الواجهة»\]\nجواب من ChatGPT: الأخضر\.\n\nكمّل شغلك، وأرسل نسختك كاملة\.$/)
  assert.match(p[3], /\[من «المبرمج»\]\nكملت بعد الرد يا Claude\./, 'الواجهة يستلم النسخة الأخيرة')
})

test('«أنا أحدد التواصل»: المراجع ما يستلم إلا من اللي تختاره', async () => {
  await teamThread({
    team: [
      { profileId: ID.cw, role: 'المبرمج', job: '', reviews: false },
      { profileId: ID.gpt, role: 'الواجهة', job: '', reviews: false },
      { profileId: ID.cp, role: 'المراجع', job: '', reviews: true }
    ],
    duoRounds: 1
  })
  await page.getByRole('button', { name: 'أنا أحدد', exact: true }).click()
  const hears = page.getByRole('group', { name: 'مين يوصل شغله لـالمراجع' })
  await hears.waitFor()
  assert.deepEqual(await hears.locator('.chip').allTextContents(), ['المبرمج', 'الواجهة'])
  await hears.getByRole('button', { name: 'المبرمج' }).click()
  await until(page, async () => JSON.stringify((await window.jisr.bootstrap()).settings.team[2].hears) === '[1]')
  assert.equal(await hears.getByRole('button', { name: 'المبرمج' }).getAttribute('aria-pressed'), 'false')
  assert.deepEqual(await contrastFailures(page), [])
  mock.reset()
  await send('صفحة')
  const p = prompts()
  assert.equal(p.length, 3)
  assert.ok(!p[2].includes('[من «المبرمج»]') && p[2].includes('[من «الواجهة»]'), p[2])
  assert.match(p[2], /يوصلك شغل: «الواجهة»\./)
  if (process.env.JISR_SHOT) await page.screenshot({ path: process.env.JISR_SHOT })
  // ورجوع «الكل مع الكل» يتجاهل التحديد.
  await page.getByRole('button', { name: 'الكل مع الكل', exact: true }).click()
  await until(page, async () => (await window.jisr.bootstrap()).settings.teamTalk === 'all')
})

test('إضافة وكيل بدوره، وشيله: الباقين يبقون يستلمون من نفس الناس، والحد ٨', async () => {
  await teamThread({ teamTalk: 'custom', team: [writer(ID.cw), { ...writer(ID.gpt), role: 'الثاني' }, { ...reviewer(ID.cp), hears: [1] }] })
  const add = async (role) => {
    const n = await page.locator('.agent').count()
    await page.getByRole('button', { name: 'أضف وكيل' }).click()
    await page.getByRole('menuitem', { name: role }).click()
    await page.waitForFunction((n) => document.querySelectorAll('.agent').length === n + 1, n)
  }
  await add('المختبِر')
  assert.match(await page.getByLabel('مهمة المختبِر').inputValue(), /^جرّب الشغل على حالات صعبة/, 'ينفتح ومهمته جاهزة')
  await page.getByLabel('مهمة المختبِر').fill('يجرب كل زر')
  await page.getByLabel('اسم دور العضو ٤').click()
  await until(page, async () => (await window.jisr.bootstrap()).settings.team[3]?.job === 'يجرب كل زر')
  await page.getByRole('button', { name: 'شيل الكاتب من الفريق' }).click()
  await page.waitForFunction(() => document.querySelectorAll('.agent').length === 3)
  let s = await settings()
  assert.deepEqual(s.team.map((m) => m.role), ['الثاني', 'المراجع', 'المختبِر'])
  assert.deepEqual(s.team[1].hears, [0], 'كان يستلم من «الثاني»، ولا زال')
  for (const role of ['المبرمج', 'المبرمج', 'المصمم', 'الباحث', 'وكيل فاضي']) await add(role)
  s = await settings()
  assert.deepEqual(s.team.slice(3).map((m) => m.role), ['المبرمج', 'المبرمج ٢', 'المصمم', 'الباحث', 'وكيل'])
  assert.equal(await page.getByRole('button', { name: 'أضف وكيل' }).count(), 0)
  assert.deepEqual(await contrastFailures(page), [])
})

test('معًا: ينسأل وهو يشتغل، فيجاوب ويعرف طلبك، وما يتعطل شغله', async () => {
  const w = (role) => ({ profileId: ID.cw, role, job: '', reviews: false })
  await teamThread({ duoKind: 'parallel', team: [w('أ'), w('ب'), w('ج'), w('د')] })
  mock.reset()
  await send('[ask:د] ابنوا صفحة')
  const p = prompts()
  assert.ok(p.every((x) => x.trim()), JSON.stringify(p))
  const asked = p.filter((x) => x.includes('رد عليه مباشرة وباختصار.'))
  assert.ok(asked.length >= 1)
  // خلص قبل السؤال: طلبك في كلام قبله. وسط شغله: معه في نفس الرسالة.
  const bodies = mock.chats().map((c) => JSON.stringify(c.body)).filter((x) => x.includes('رد عليه مباشرة وباختصار.'))
  assert.ok(bodies.every((x) => x.includes('[طلب المستخدم]')), 'السؤال ومعه طلبك')
})

test('حذف حساب من فريق تحدد تواصله: الباقين يستلمون من نفس الناس', async () => {
  const x = await page.evaluate(() => window.jisr.profiles.add({ provider: 'openai', name: 'مؤقت', apiKey: 'sk-test-good-key-1234567890' }))
  await teamThread({ teamTalk: 'custom', team: [writer(x.id), { ...writer(ID.gpt), role: 'ص', hears: [2] }, { ...writer(ID.cp), role: 'ع', hears: [0, 1] }] })
  await page.evaluate((id) => window.jisr.profiles.remove(id), x.id)
  const s = await settings()
  assert.deepEqual(s.team.map((m) => [m.role, m.hears]), [['ص', [1]], ['ع', [0]]])
  assert.equal(await page.evaluate((team) => window.jisr.settings.set({ team }).then(() => 'ok', (e) => e.message), s.team), 'ok')
})

test('فريق غلط: مرفوض من العملية الرئيسية', async () => {
  const id = await teamThread()
  const errors = await page.evaluate(
    async ({ id, cw, gpt }) => {
      const m = (profileId, reviews = false) => ({ profileId, role: 'x', job: '', reviews })
      const tryIt = (input) => window.jisr.duo.start({ threadId: id, text: 'x', kind: 'sequential', rounds: 3, ...input }).then(() => 'ok', (e) => e.message)
      const set = (patch) => window.jisr.settings.set(patch).then(() => 'ok', (e) => e.message)
      return [
        await tryIt({ members: [] }),
        await tryIt({ members: [m(cw, true), m(gpt, true)] }),
        await tryIt({ members: Array(9).fill(m(cw)) }),
        await tryIt({ members: [m(cw), m('nope')] }),
        await tryIt({ members: [m(cw), m(gpt)], rounds: 7 }),
        await tryIt({ members: [m(cw), m(gpt)], kind: 'other' }),
        await tryIt({ members: [m(cw), { ...m(gpt), hears: [5] }] }),
        await set({ team: [m(cw), m('nope')] }),
        await set({ teamTalk: 'sometimes' })
      ]
    },
    { id, cw: ID.cw, gpt: ID.gpt }
  )
  assert.deepEqual(errors, [
    'خل في الفريق وكيلًا واحدًا على الأقل.',
    'لازم وكيل واحد على الأقل يشتغل، مو كلهم مراجعين.',
    'الفريق حده ٨ وكلاء.',
    'حساب أحد أعضاء الفريق ما عاد موجود. اختر غيره.',
    'حد الجولات من ١ إلى ٦.',
    'نوع غير معروف.',
    'بيانات الفريق ناقصة.',
    'الحساب غير موجود.',
    'قيمة غير صالحة.'
  ])
})

test('ما صار أي خطأ في الواجهة ولا في العملية الرئيسية', () => {
  assert.deepEqual(j.problems, [])
  assert.deepEqual(mainErrors(j.mainLog), [])
})
