// الذكاءان معًا: كل واحد يشوف محادثة الثاني ويكمل منها، الذكر بـ @، التحويل التلقائي عند التوقف،
// التكملة لما يرجع الحساب، الإيقاف، السقف، وحفظ المفاتيح. الخادم الوهمي مكان Claude و ChatGPT.

import { after, before, test } from 'node:test'
import assert from 'node:assert/strict'
import { readdirSync, readFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { ID, lastChat, mainErrors, replies, sendMessage, startJisr, waitIdle } from './helpers/app.mjs'

let j
let page
let mock
let base
const mainProblems = []
let problems = []

before(async () => {
  j = await startJisr()
  ;({ page, mock, base } = j)
  problems = j.problems
})

after(async () => {
  await j?.close({ keep: true })
  await mock?.close()
  if (base) rmSync(base, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 })
})

const api = (fn, arg) => page.evaluate(fn, arg)

/** محادثة جديدة فاضية في «التسويق»، ومفتوحة. */
async function newThread() {
  const t = await api((g) => window.jisr.threads.create(g), ID.marketing)
  await page.evaluate((id) => localStorage.setItem('jisr.ui', JSON.stringify({ expanded: {}, activeThreadId: id, mode: 'chat' })), t.id)
  await page.reload()
  await page.waitForSelector('.composer')
  return t.id
}

async function useAccount(id) {
  await api((id) => window.jisr.settings.set({ activeProfileId: id }), id)
  await page.reload()
  await page.waitForSelector('.composer')
}

async function openWelcome() {
  await page.evaluate((id) => localStorage.setItem('jisr.ui', JSON.stringify({ expanded: {}, activeThreadId: id, mode: 'chat' })), ID.welcome)
  await page.reload()
  await page.waitForSelector('.thread')
}

test('رد يُبث من الخادم ويُحفظ: المفتاح الصحيح، النموذج، والتعليمات', async () => {
  await newThread()
  await useAccount(ID.cw)
  mock.reset()
  await sendMessage(page, 'مرحبا، عرّف بنفسك')
  await waitIdle(page)
  const r = await replies(page)
  assert.equal(r.length, 1)
  assert.equal(r[0].who, 'Claude · العمل')
  assert.match(r[0].text, /^رد Claude الوهمي على: «مرحبا، عرّف بنفسك»/)
  const req = lastChat(mock, 'anthropic')
  assert.equal(req.key, 'sk-ant-test-work-0000000000000000', 'المفتاح المشفّر انفك صح ووصل للمزوّد فقط')
  assert.equal(req.model, 'claude-opus-5-5')
  assert.equal(req.body.stream, true)
  assert.deepEqual(req.body.cache_control, { type: 'ephemeral' })
  assert.match(req.system, /You are Claude, replying inside Jisr/)
  assert.deepEqual(req.messages, [{ role: 'user', content: 'مرحبا، عرّف بنفسك' }])
  // العنوان من أول رسالة، والاستهلاك انحسب
  await page.waitForFunction(() => document.querySelector('.header-title')?.textContent === 'مرحبا، عرّف بنفسك')
  const used = await api((id) => window.jisr.profiles.list().then((l) => l.find((p) => p.id === id).used.day), ID.cw)
  assert.equal(used, 42000 + 150)
})

test('Claude يشوف ردود ChatGPT في نفس المحادثة ويكمل منها، والعكس صحيح', async () => {
  await openWelcome()
  // صفحة الترحيب: Claude ثم ChatGPT ردّا من قبل. الآن Claude يكمل.
  await useAccount(ID.cw)
  mock.reset()
  await sendMessage(page, 'كمّل من حيث وقف ChatGPT')
  await waitIdle(page)
  const toClaude = lastChat(mock, 'anthropic').messages
  assert.deepEqual(toClaude[0], { role: 'user', content: '@Claude اكتب نص صفحة الترحيب، ثم @ChatGPT راجعه.' })
  // رد Claude نفسه بدون اسم، وردود ChatGPT تبدأ بـ [ChatGPT] ومدموجة في دور المساعد.
  assert.equal(toClaude[1].role, 'assistant')
  assert.ok(toClaude[1].content.startsWith('«كل حساباتك، محادثة واحدة.'))
  assert.ok(toClaude[1].content.includes('\n\n[ChatGPT]\nواضح. أقترح «بدون نسخ ولصق»'))
  assert.deepEqual(toClaude[2], { role: 'user', content: 'طبّق الاقتراح وأعطني نسخة إنجليزية قصيرة.' })
  assert.ok(toClaude[3].content.startsWith('[ChatGPT]\n«كل حساباتك، محادثة واحدة، بدون نسخ ولصق.»'))
  assert.deepEqual(toClaude[4], { role: 'user', content: 'كمّل من حيث وقف ChatGPT' })
  assert.equal(toClaude.length, 5)

  // والآن ChatGPT يكمل بعد Claude: يشوف رد Claude الجديد باسمه.
  await useAccount(ID.gpt)
  await sendMessage(page, 'وأنت يا ChatGPT، وش رأيك في رد Claude؟')
  await waitIdle(page)
  const toGpt = lastChat(mock, 'openai').messages
  const claudeReply = toGpt.at(-2)
  assert.equal(claudeReply.role, 'assistant')
  assert.match(claudeReply.content, /^\[Claude\]\nرد Claude الوهمي على: «كمّل من حيث وقف ChatGPT»/)
  assert.ok(toGpt[1].content.startsWith('[Claude]\n«كل حساباتك'), 'أول رد Claude باسمه')
  assert.ok(toGpt[1].content.includes('\n\nواضح. أقترح'), 'رد ChatGPT نفسه بدون اسم')
  assert.match(lastChat(mock, 'openai').system, /You are ChatGPT, replying inside Jisr/)

  const r = await replies(page)
  assert.deepEqual(
    r.slice(-2).map((x) => x.who),
    ['Claude · العمل', 'ChatGPT · شخصي']
  )
  assert.equal(await page.locator('.switch-line').last().textContent(), 'تابعت على ChatGPT · شخصي — السياق كامل')
})

test('@Claude و@ChatGPT في رسالة وحدة: يرد Claude ثم ChatGPT، والثاني يشوف رد الأول', async () => {
  await newThread()
  await useAccount(ID.gpt)
  mock.reset()
  await sendMessage(page, '@Claude اكتب فكرة، ثم @ChatGPT طوّرها')
  await waitIdle(page)
  const r = await replies(page)
  assert.deepEqual(
    r.map((x) => x.who),
    ['Claude · العمل', 'ChatGPT · شخصي']
  )
  const order = mock.chats().map((x) => x.provider)
  assert.deepEqual(order, ['anthropic', 'openai'])
  const toGpt = lastChat(mock, 'openai').messages
  assert.equal(toGpt.length, 3)
  assert.match(toGpt[1].content, /^\[Claude\]\nرد Claude الوهمي/)
  assert.match(toGpt[2].content, /^\[جسر\] رسالة المستخدم الأخيرة موجّهة لأكثر من حساب. Claude ردّ أعلاه، والآن دورك أنت: ChatGPT.$/)
  // الملاحظة لا تُحفظ في المحادثة
  assert.equal(await page.locator('.msg-user').count(), 1)
})

test('الذكر يختار آخر حساب ردّ من نفس المزوّد في المحادثة', async () => {
  await newThread()
  await useAccount(ID.cp) // Claude · شخصي
  await sendMessage(page, 'أول رسالة')
  await waitIdle(page)
  await useAccount(ID.gpt)
  mock.reset()
  await sendMessage(page, '@Claude كمّل')
  await waitIdle(page)
  assert.equal(lastChat(mock, 'anthropic').key, 'sk-ant-test-personal-000000000000')
  assert.equal((await replies(page)).at(-1).who, 'Claude · شخصي')
})

test('التعليمات الخفية: العامة ثم المجموعة ثم الأمر السريع، كلها تصل للنظام', async () => {
  await api(() => window.jisr.settings.set({ globalPrompt: 'رد بالعربية الفصحى.' }))
  await api((id) => window.jisr.groups.setPrompt(id, 'أنت خبير تسويق.'), ID.marketing)
  await api(() => window.jisr.commands.set({ name: 'مختصر', content: 'اختصر في سطرين.' }))
  await newThread()
  await useAccount(ID.gpt)
  mock.reset()
  await sendMessage(page, '/مختصر اشرح جسر')
  await waitIdle(page)
  const sys = lastChat(mock, 'openai').system
  const at = (s) => sys.indexOf(s)
  assert.ok(at('You are ChatGPT') === 0)
  assert.ok(at('رد بالعربية الفصحى.') > 0)
  assert.ok(at('أنت خبير تسويق.') > at('رد بالعربية الفصحى.'))
  assert.ok(at('اختصر في سطرين.') > at('أنت خبير تسويق.'))
  // الأمر السريع لهذا الرد فقط
  mock.reset()
  await sendMessage(page, 'سؤال عادي')
  await waitIdle(page)
  assert.equal(lastChat(mock, 'openai').system.includes('اختصر في سطرين.'), false)
  await api(() => window.jisr.settings.set({ globalPrompt: '' }))
  await api((id) => window.jisr.groups.setPrompt(id, ''), ID.marketing)
  await api(() => window.jisr.commands.remove('مختصر'))
})

test('Claude توقف (حد الطلبات): ChatGPT يكمل تلقائيًا بنفس السياق، والبطاقة توضح', async () => {
  await api(({ cw, gpt }) => window.jisr.routes.set({ from: cw, to: gpt, then: 'stop' }), { cw: ID.cw, gpt: ID.gpt })
  await newThread()
  await useAccount(ID.cw)
  await sendMessage(page, 'رسالة أولى لـ Claude')
  await waitIdle(page)
  mock.setFail('anthropic', '429')
  mock.reset()
  await sendMessage(page, 'كمّل الشغل')
  await waitIdle(page)
  mock.setFail('anthropic', null)

  const r = await replies(page)
  assert.deepEqual(
    r.map((x) => [x.who, x.failed, x.auto]),
    [
      ['Claude · العمل', false, false],
      ['Claude · العمل', true, false],
      ['ChatGPT · شخصي', false, true]
    ]
  )
  assert.match(r[1].text, /وصل هذا الحساب لحد الطلبات/)
  assert.equal(
    await page.locator('.switch-line').last().textContent(),
    'توقف Claude · العمل، فأكمل ChatGPT · شخصي — السياق كامل'
  )
  // ChatGPT استلم المحادثة كاملة، ومنها رد Claude الأول باسمه.
  const toGpt = lastChat(mock, 'openai').messages
  assert.deepEqual(toGpt[0], { role: 'user', content: 'رسالة أولى لـ Claude' })
  assert.match(toGpt[1].content, /^\[Claude\]\nرد Claude الوهمي على: «رسالة أولى/)
  assert.deepEqual(toGpt[2], { role: 'user', content: 'كمّل الشغل' })
  // القاعدة «أوقف وأخبرني»: ما فيه مهمة تكملة.
  assert.equal((await api(() => window.jisr.jobs.list())).length, 0)
})

test('بدون بديل: يبقى بانتظار الحساب، ويكمل وحده أول ما يرجع', async () => {
  await api(({ cw }) => window.jisr.routes.set({ from: cw, to: null, then: 'wait' }), { cw: ID.cw })
  await newThread()
  await useAccount(ID.cw)
  mock.setFail('anthropic', '429')
  await sendMessage(page, 'مهمة طويلة')
  await page.waitForSelector('.failed-card')
  await page.waitForFunction(() => document.querySelector('.failed-card')?.textContent.includes('ستكمل المحادثة وحدها أول ما يرجع الحساب'))
  const jobs = await api(() => window.jisr.jobs.list())
  assert.equal(jobs.length, 1)
  assert.equal(jobs[0].kind, 'resume')
  assert.equal(jobs[0].status, 'waiting')
  await page.getByRole('button', { name: 'ألغِ الانتظار' }).waitFor({ state: 'visible' })
  await page.getByRole('button', { name: 'أكمل على ChatGPT · شخصي' }).waitFor({ state: 'visible' })
  // المحاولات الفاشلة أثناء الانتظار (كل ٣٠٠ms في الاختبار) ما تترك بطاقات جديدة
  const samples = []
  for (let i = 0; i < 15; i++) {
    samples.push(await page.locator('.failed-card').count())
    await page.waitForTimeout(100)
  }
  assert.deepEqual([...new Set(samples)], [1])
  assert.ok(mock.chats().filter((c) => c.provider === 'anthropic').length >= 3, 'جرّب أكثر من مرة')
  assert.equal((await api((id) => window.jisr.threads.get(id), (await api(() => window.jisr.jobs.list()))[0].threadId)).messages.filter((m) => m.status === 'error').length, 0)

  mock.setFail('anthropic', null)
  await page.waitForFunction(() => document.querySelectorAll('.reply').length === 2, null, { timeout: 10_000 })
  await waitIdle(page)
  const r = await replies(page)
  assert.equal(r[1].who, 'Claude · العمل')
  assert.equal(r[1].auto, true)
  assert.match(r[1].text, /^رد Claude الوهمي على: «مهمة طويلة»/)
  assert.match(r[0].text, /ثم رجع الحساب وكمّل\.$/)
  assert.equal((await api(() => window.jisr.jobs.list())).length, 0)
})

test('«ألغِ الانتظار» و«أكمل على ChatGPT» من بطاقة التوقف', async () => {
  const id = await newThread()
  await useAccount(ID.cw)
  mock.setFail('anthropic', 'quota')
  await sendMessage(page, 'اختبار الرصيد')
  await page.waitForFunction(() => document.querySelector('.failed-card')?.textContent.includes('انتهى رصيد هذا المفتاح'))
  await page.getByRole('button', { name: 'ألغِ الانتظار' }).click()
  await page.waitForFunction(() => !document.querySelector('.failed-card')?.textContent.includes('ستكمل المحادثة'))
  assert.equal((await api(() => window.jisr.jobs.list())).filter((x) => x.threadId === id).length, 0)
  assert.ok(await page.getByRole('button', { name: 'أعد المحاولة' }).isVisible())

  await page.getByRole('button', { name: 'أكمل على ChatGPT · شخصي' }).click()
  await page.waitForFunction(() => document.querySelectorAll('.reply').length === 2)
  await waitIdle(page)
  const r = await replies(page)
  assert.equal(r[1].who, 'ChatGPT · شخصي')
  assert.match(r[1].text, /^رد ChatGPT الوهمي على: «اختبار الرصيد»/)
  mock.setFail('anthropic', null)

  await page.getByRole('button', { name: 'نسخ الرد' }).last().focus()
  assert.equal(await page.locator('.failed-card .card-actions').count(), 0, 'الأزرار على آخر رسالة فقط')
})

test('زر «إيقاف» يقطع الرد في نصه ويحفظ ما وصل', async () => {
  await newThread()
  await useAccount(ID.gpt)
  await sendMessage(page, '[slow] اكتب قصة طويلة')
  await page.waitForSelector('.send-stop')
  await page.waitForFunction(() => (document.querySelector('.reply .reply-body')?.textContent ?? '').length > 30)
  await page.getByRole('button', { name: 'إيقاف' }).click()
  await page.waitForSelector('.send:not(.send-stop)')
  await page.waitForFunction(() => document.querySelector('.reply-body')?.textContent.includes('أوقفته قبل أن يكمل.'))
  const text = await page.locator('.reply-body .md').innerText()
  assert.ok(text.length > 20 && text.length < 600, `وصل ${text.length} حرف`)
  // يبقى محفوظًا بعد إعادة التحميل، ويدخل السياق للرد التالي
  await page.reload()
  await page.waitForSelector('.thread')
  assert.ok((await page.locator('.reply-body').innerText()).includes('أوقفته قبل أن يكمل.'))
  mock.reset()
  await sendMessage(page, 'كمّل')
  await waitIdle(page)
  assert.match(lastChat(mock, 'openai').messages[1].content, /^رد ChatGPT الوهمي على: «\[slow\]/)
})

test('السقف اليومي: الحساب يُعتبر متوقفًا بدون أي طلب للمزوّد', async () => {
  await api((id) => window.jisr.profiles.update(id, { budgetDay: 1000 }), ID.cp)
  await api(({ cp }) => window.jisr.routes.set({ from: cp, to: null, then: 'stop' }), { cp: ID.cp })
  await newThread()
  await useAccount(ID.cp)
  mock.reset()
  await sendMessage(page, 'أي شيء')
  await page.waitForFunction(() => document.querySelector('.failed-card')?.textContent.includes('وصل هذا الحساب لسقفه اليومي.'))
  await waitIdle(page)
  assert.equal(mock.chats().length, 0)
  await api((id) => window.jisr.profiles.update(id, { budgetDay: null }), ID.cp)
})

test('رسالة ثانية والأولى شغالة: تنتظر دورها، والفاضي والطويل جدًا مرفوضان', async () => {
  const id = await newThread()
  const errors = await api(
    async ({ id, gpt }) => {
      const out = []
      const tryIt = (p) =>
        p.then(
          () => 'ok',
          (e) => e.message
        )
      out.push(await tryIt(window.jisr.chat.send({ threadId: id, text: '   ', profileId: gpt })))
      out.push(await tryIt(window.jisr.chat.send({ threadId: id, text: 'x'.repeat(400_001), profileId: gpt })))
      out.push(await tryIt(window.jisr.chat.send({ threadId: id, text: '[slow] أولى', profileId: gpt })))
      out.push(await tryIt(window.jisr.chat.send({ threadId: id, text: 'ثانية', profileId: gpt })))
      out.push(await tryIt(window.jisr.chat.send({ threadId: 'not-a-thread', text: 'x', profileId: gpt })))
      out.push((await window.jisr.threads.get(id)).waiting.map((w) => w.content).join())
      const [w] = (await window.jisr.threads.get(id)).waiting
      out.push((await window.jisr.chat.unsend(id, w.id)).text)
      await window.jisr.chat.stop(id)
      return out
    },
    { id, gpt: ID.gpt }
  )
  assert.deepEqual(errors, [
    'اكتب رسالة أولًا.',
    'الرسالة أطول من الحد (٤٠٠ ألف حرف).',
    'ok',
    'ok',
    'المحادثة غير موجودة.',
    'ثانية',
    'ثانية'
  ])
  await waitIdle(page)
})

test('المفاتيح: ما تصل للواجهة أبدًا، ومشفّرة على القرص، ومو موجودة في قاعدة البيانات', async () => {
  const everything = await api(async () => {
    const boot = await window.jisr.bootstrap()
    const profiles = await window.jisr.profiles.list()
    return JSON.stringify({ boot, profiles, storage: { ...localStorage } }) + document.documentElement.outerHTML
  })
  assert.equal(/sk-(ant-)?test/.test(everything), false)
  assert.ok(everything.includes('"hasKey":true'))

  const keys = ['sk-ant-test-work-0000000000000000', 'sk-test-personal-0000000000000000', 'sk-ant-test-personal-000000000000']
  const files = []
  const walk = (dir) => {
    for (const e of readdirSync(dir, { withFileTypes: true })) {
      const p = join(dir, e.name)
      if (e.isDirectory()) walk(p)
      else files.push(p)
    }
  }
  walk(j.userData)
  const vault = files.filter((f) => f.includes(`${join('vault', '')}`))
  assert.equal(vault.length, 3)
  for (const f of files) {
    let data
    try {
      data = readFileSync(f)
    } catch {
      continue // ملف مقفول من Chromium
    }
    for (const k of keys) {
      assert.equal(data.includes(Buffer.from(k, 'utf8')), false, `المفتاح ظاهر كنص في ${f}`)
      assert.equal(data.includes(Buffer.from(k, 'utf16le')), false, `المفتاح ظاهر في ${f}`)
    }
  }
})

test('كل شيء يبقى بعد قفل البرنامج وفتحه: المحادثات، الحساب، والمفاتيح تشتغل', async () => {
  const id = await newThread()
  await useAccount(ID.gpt)
  await sendMessage(page, 'رسالة قبل القفل')
  await waitIdle(page)
  mainProblems.push(...mainErrors(j.mainLog))
  const earlier = problems
  await j.close({ keep: true })

  j = await startJisr({ dir: base, mock })
  page = j.page
  j.problems.unshift(...earlier)
  problems = j.problems
  // يفتح على آخر محادثة كنت فيها
  await page.waitForFunction(() => document.querySelector('.header-title')?.textContent === 'رسالة قبل القفل')
  const r = await replies(page)
  assert.equal(r.length, 1)
  assert.match(r[0].text, /رسالة قبل القفل/)
  assert.ok((await page.locator('.active-account').textContent()).endsWith('ChatGPT · شخصي'))
  mock.reset()
  await sendMessage(page, 'وبعد الفتح')
  await waitIdle(page)
  assert.equal(lastChat(mock, 'openai').key, 'sk-test-personal-0000000000000000')
  assert.equal(lastChat(mock, 'openai').messages.length, 3)
  assert.equal((await api((id) => window.jisr.threads.get(id), id)).messages.length, 4)
})

test('ما صار أي خطأ في الواجهة ولا في العملية الرئيسية', () => {
  assert.deepEqual(problems, [])
  assert.deepEqual([...mainProblems, ...mainErrors(j.mainLog)], [])
})

// ───────────────────────── محادثة أطول من نافذة النموذج ─────────────────────────

test('محادثة طويلة جدًا: يلخّص القديم مرة واحدة ويرسل الملخص مع آخر الرسائل', async () => {
  const small = await startJisr({ contextLimit: 12_000 })
  try {
    const p = small.page
    const t = await p.evaluate((g) => window.jisr.threads.create(g), ID.marketing)
    await p.evaluate((id) => localStorage.setItem('jisr.ui', JSON.stringify({ expanded: {}, activeThreadId: id, mode: 'chat' })), t.id)
    await p.reload()
    await p.waitForSelector('.composer')
    for (let i = 1; i <= 12; i++) {
      await sendMessage(p, `فقرة ${i}: ` + 'نص طويل للاختبار '.repeat(40))
      await waitIdle(p)
    }
    const chats = small.mock.chats().filter((c) => c.provider === 'openai')
    const summaries = chats.filter((c) => JSON.stringify(c.body.messages).includes('لخّص المحادثة التالية'))
    assert.ok(summaries.length >= 1, 'طلب تلخيص واحد على الأقل')
    const last = lastChat(small.mock, 'openai')
    assert.ok(last.messages[0].content.startsWith('[ملخص ما سبق في هذه المحادثة]\nملخص وهمي من ChatGPT.'))
    assert.ok(last.messages.at(-1).content.startsWith('فقرة 12:'))
    // الملخص المحفوظ يُستخدم مرة ثانية بدون طلب جديد لنفس الجزء
    const n = summaries.length
    await sendMessage(p, 'سؤال قصير')
    await waitIdle(p)
    const again = small.mock.chats().filter((c) => JSON.stringify(c.body.messages).includes('لخّص المحادثة التالية')).length
    assert.ok(again <= n + 1)
    assert.deepEqual(small.problems, [])
  } finally {
    await small.close()
  }
})
