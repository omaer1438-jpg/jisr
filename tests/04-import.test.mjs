// استيراد محادثاتك القديمة من التصدير الرسمي لـ Claude و ChatGPT: تلقائيًا من مجلد التنزيلات،
// أو بالزر، بدون تكرار، ثم تكملتها بأي ذكاء، ودمجها، والبحث فيها.

import { after, before, test } from 'node:test'
import assert from 'node:assert/strict'
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { ID, lastChat, mainErrors, replies, sendMessage, startJisr, waitIdle } from './helpers/app.mjs'
import { chatgptConversation, chatgptExport, claudeExport, writeBigChatgptJson, zip } from './helpers/exports.mjs'

let j
let page
let mock
let downloads

before(async () => {
  j = await startJisr()
  ;({ page, mock, downloads } = j)
})

after(async () => {
  await j?.close()
})

const groups = () => page.evaluate(() => window.jisr.groups.list())
const group = async (name) => (await groups()).filter((g) => g.name === name)
const threadsOf = (id) => page.evaluate((id) => window.jisr.threads.list(id, 0, 5000), id)
const toastText = () => page.locator('.toast span').allTextContents()

async function waitToast(re, timeout = 15_000) {
  await page.waitForFunction(
    (src) => [...document.querySelectorAll('.toast span')].some((t) => new RegExp(src).test(t.textContent)),
    re.source,
    { timeout }
  )
}

async function open(threadId) {
  await page.evaluate((id) => localStorage.setItem('jisr.ui', JSON.stringify({ expanded: {}, activeThreadId: id, mode: 'chat' })), threadId)
  await page.reload()
  await page.waitForSelector('.thread')
}

async function useAccount(id) {
  await page.evaluate((id) => window.jisr.settings.set({ activeProfileId: id }), id)
  await page.reload()
  await page.waitForSelector('.composer')
}

test('تصدير Claude ينزل في التنزيلات: جسر يلقاه ويستورده وحده', async () => {
  assert.equal((await group('مستوردة من Claude')).length, 0)
  writeFileSync(join(downloads, 'data-2026-01-02-10-00-00-batch-0000.zip'), claudeExport())
  await waitToast(/^لقيت تصدير Claude في التنزيلات، جاري الاستيراد…$/)
  await waitToast(/^استوردت ٢ محادثة من Claude \(٧ رسالة\)\.$/)
  const [g] = await group('مستوردة من Claude')
  assert.ok(g, 'مجموعة «مستوردة من Claude»')
  assert.equal(g.count, 2)
  // تظهر في الشريط الجانبي بدون إعادة تحميل
  await page.waitForFunction(() => [...document.querySelectorAll('.group-name')].some((e) => e.textContent === 'مستوردة من Claude'))
  const list = await threadsOf(g.id)
  assert.deepEqual(list.map((t) => t.title).sort(), ['خطة رحلة العلا', 'وش الخطأ في هذا الكود؟'].sort())
  assert.ok(list.every((t) => t.origin === 'claude'))
})

test('المحادثة المستوردة تظهر كما هي: الرسائل، المرفقات، والتنسيق', async () => {
  const [g] = await group('مستوردة من Claude')
  const list = await threadsOf(g.id)
  await open(list.find((t) => t.title === 'خطة رحلة العلا').id)
  assert.equal(await page.locator('.header-title').textContent(), 'خطة رحلة العلا')
  assert.deepEqual(await page.locator('.msg-user').allInnerTexts(), ['ساعدني أخطط رحلة إلى العلا لثلاثة أيام', 'وكم الميزانية التقريبية؟'])
  const r = await replies(page)
  assert.deepEqual(
    r.map((x) => x.who),
    ['Claude · مستورد', 'Claude · مستورد']
  )
  assert.equal(await page.locator('.reply-body strong').first().textContent(), 'اليوم الأول')
  assert.equal(await page.locator('.reply-body li').count(), 2)

  await open(list.find((t) => t.title.startsWith('وش الخطأ')).id)
  const first = await page.locator('.msg-user').first().innerText()
  assert.equal(first, 'وش الخطأ في هذا الكود؟\n\n[مرفق: app.py]\nprint("hi"')
  // رسالة فيها صورة فقط: تبقى كإشارة للمرفق، حتى ما يضيع سياقها
  assert.equal(await page.locator('.msg-user').last().innerText(), '[مرفق: screen.png]')
})

test('تكمل محادثة Claude القديمة مع ChatGPT: يستلمها كاملة وردود Claude باسمه', async () => {
  const [g] = await group('مستوردة من Claude')
  const trip = (await threadsOf(g.id)).find((t) => t.title === 'خطة رحلة العلا')
  await open(trip.id)
  await useAccount(ID.gpt)
  mock.reset()
  await sendMessage(page, 'كمّل الخطة وأضف أماكن الأكل')
  await waitIdle(page)
  const msgs = lastChat(mock, 'openai').messages
  assert.deepEqual(
    msgs.map((m) => m.role),
    ['user', 'assistant', 'user', 'assistant', 'user']
  )
  assert.equal(msgs[0].content, 'ساعدني أخطط رحلة إلى العلا لثلاثة أيام')
  assert.ok(msgs[1].content.startsWith('[Claude]\nأكيد! **اليوم الأول**'))
  assert.equal(msgs[3].content, '[Claude]\nتقريبًا ٣٠٠٠ ريال للشخص.')
  assert.equal(msgs[4].content, 'كمّل الخطة وأضف أماكن الأكل')
  assert.equal((await replies(page)).at(-1).who, 'ChatGPT · شخصي')
  // ويرجع لـ Claude فيشوف رد ChatGPT الجديد
  await useAccount(ID.cw)
  mock.reset()
  await sendMessage(page, 'راجع اقتراح ChatGPT')
  await waitIdle(page)
  const toClaude = lastChat(mock, 'anthropic').messages
  assert.ok(toClaude[1].content.startsWith('أكيد! **اليوم الأول**'), 'ردود Claude المستوردة بدون اسم عنده')
  assert.match(toClaude.at(-2).content, /^\[ChatGPT\]\nرد ChatGPT الوهمي/)
})

test('تصدير ChatGPT بزر «افحص التنزيلات الآن»: الفرع الظاهر فقط، بدون الأدوات والمخفي وعلامات المصادر', async () => {
  // الاستيراد التلقائي مطفأ: الملف ما يُستورد حتى تضغط الزر.
  await page.evaluate(() => window.jisr.settings.set({ autoImport: false }))
  writeFileSync(join(downloads, 'chatgpt-export.zip'), chatgptExport())
  await page.waitForTimeout(4500)
  const before = (await group('مستوردة من ChatGPT'))[0]
  assert.equal(before.count, 14)

  await page.evaluate(() => localStorage.clear())
  await page.reload()
  await page.waitForSelector('.composer')
  await page.getByRole('button', { name: 'الإعدادات' }).click()
  const toggle = page.getByRole('switch', { name: 'استورد أي تصدير جديد تلقائيًا' })
  assert.equal(await toggle.getAttribute('aria-checked'), 'false')
  assert.equal(await page.locator('.card-import .mono-inline').textContent(), downloads)
  await page.getByRole('button', { name: 'افحص التنزيلات الآن' }).click()
  await waitToast(/^استوردت ١ محادثة من ChatGPT \(٤ رسالة\)\.$/)

  const [g] = await group('مستوردة من ChatGPT')
  assert.equal(g.id, ID.imported, 'نفس المجموعة، ما تتكرر')
  assert.equal(g.count, 15)
  const kabsa = (await threadsOf(g.id)).find((t) => t.title === 'وصفة كبسة')
  const detail = await page.evaluate((id) => window.jisr.threads.get(id), kabsa.id)
  assert.deepEqual(
    detail.messages.map((m) => [m.role, m.content, m.model]),
    [
      ['user', 'كيف أسوي كبسة دجاج؟', null],
      ['assistant', 'المقادير: رز، دجاج، بهارات كبسة.', 'gpt-5'],
      ['user', 'وكم دقيقة على النار؟', null],
      ['assistant', 'حوالي ٤٥ دقيقة على نار هادئة.', 'gpt-5']
    ]
  )
  assert.ok(detail.messages.every((m) => m.source === 'import' && m.status === 'done'))

  // فحص ثاني: ما فيه جديد
  await page.getByRole('button', { name: 'افحص التنزيلات الآن' }).click()
  await waitToast(/^ما لقيت تصديرًا جديدًا في التنزيلات\.$/)
  await page.getByRole('switch', { name: 'استورد أي تصدير جديد تلقائيًا' }).click()
  await page.waitForFunction(() => document.querySelector('[role="switch"][aria-label="استورد أي تصدير جديد تلقائيًا"]').getAttribute('aria-checked') === 'true')
})

test('تصدير أحدث لنفس الحساب: يضيف الجديد فقط، بدون تكرار', async () => {
  const newer = chatgptConversation({ id: 'gpt-conv-new' })
  newer.title = 'خطة مذاكرة'
  writeFileSync(join(downloads, 'chatgpt-export (1).zip'), chatgptExport({ extra: true, more: [newer] }))
  await waitToast(/^استوردت ١ محادثة من ChatGPT وحدّثت ١ \(٦ رسالة\)\.$/)
  const [g] = await group('مستوردة من ChatGPT')
  assert.equal(g.count, 16)
  const kabsa = (await threadsOf(g.id)).filter((t) => t.title === 'وصفة كبسة')
  assert.equal(kabsa.length, 1)
  const detail = await page.evaluate((id) => window.jisr.threads.get(id), kabsa[0].id)
  assert.equal(detail.messages.length, 6)
  assert.equal(detail.messages[4].content, 'وأقدر أستبدل الدجاج باللحم؟')
  // نفس ملف Claude مرة ثانية باسم آخر: ولا شيء جديد
  writeFileSync(join(downloads, 'claude-again.zip'), claudeExport())
  await waitToast(/^محادثات Claude مستوردة من قبل، ولا جديد فيها\.$/)
  assert.equal((await group('مستوردة من Claude'))[0].count, 2)
})

test('ملفات التنزيلات الأخرى (zip عادي، json، ملف خربان) تُتجاهل بهدوء', async () => {
  const groupsBefore = (await groups()).length
  const toastsBefore = (await toastText()).length
  writeFileSync(join(downloads, 'photos.zip'), zip({ 'a.txt': 'hello', 'b/c.json': '{}' }))
  writeFileSync(join(downloads, 'conversations.json'), '{"not":"an export"}')
  writeFileSync(join(downloads, 'broken.zip'), Buffer.from('PK\u0003\u0004 not really a zip'))
  await page.waitForTimeout(5000)
  assert.equal((await groups()).length, groupsBefore)
  const errors = await page.locator('.toast-error').count()
  assert.equal(errors, 0, (await toastText()).slice(toastsBefore).join(' | '))
})

test('«اختر ملف التصدير»: ملف JSON مباشر، والملف الغلط يعطي رسالة واضحة', async () => {
  const jsonPath = join(j.base, 'conversations.json')
  const other = chatgptConversation({ id: 'gpt-conv-json' })
  other.title = 'مستوردة من ملف JSON'
  writeFileSync(jsonPath, JSON.stringify([other]))
  const pick = (path) =>
    j.app.evaluate(({ dialog }, path) => {
      dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [path] })
    }, path)

  await pick(jsonPath)
  await page.getByRole('button', { name: 'اختر ملف التصدير' }).click()
  await waitToast(/^استوردت ١ محادثة من ChatGPT \(٤ رسالة\)\.$/)
  assert.ok((await threadsOf(ID.imported)).some((t) => t.title === 'مستوردة من ملف JSON'))

  const badPath = join(j.base, 'notes.zip')
  writeFileSync(badPath, zip({ 'notes.txt': 'x' }))
  await pick(badPath)
  await page.getByRole('button', { name: 'اختر ملف التصدير' }).click()
  await waitToast(/^ما لقيت conversations\.json في هذا الملف\. تأكد أنه ملف التصدير الرسمي\.$/)

  await j.app.evaluate(({ dialog }) => {
    dialog.showOpenDialog = async () => ({ canceled: true, filePaths: [] })
  })
  await page.getByRole('button', { name: 'رجوع للمحادثات' }).click()
})

test('دمج محادثة Claude مع محادثة ChatGPT: محادثة جديدة فيها الاثنتان، وأي ذكاء يكمل يقرأها كلها', async () => {
  const [cg] = await group('مستوردة من Claude')
  const trip = (await threadsOf(cg.id)).find((t) => t.title === 'خطة رحلة العلا')
  await open(trip.id)
  await page.getByRole('button', { name: 'دمج مع محادثات أخرى' }).click()
  await page.locator('#merge-q').fill('كبسة')
  const item = page.getByRole('checkbox', { name: /وصفة كبسة/ })
  await item.click()
  assert.equal(await item.getAttribute('aria-checked'), 'true')
  await page.getByRole('button', { name: 'ادمج (٢)' }).click()
  await waitToast(/^دمجت ٢ محادثات\.$/)
  await page.waitForFunction(() => document.querySelector('.header-title')?.textContent === 'دمج: خطة رحلة العلا + وصفة كبسة')
  const lines = await page.locator('.switch-line').allTextContents()
  assert.ok(lines.includes('من محادثة: خطة رحلة العلا'))
  assert.ok(lines.includes('من محادثة: وصفة كبسة'))
  assert.ok(lines.indexOf('من محادثة: خطة رحلة العلا') < lines.indexOf('من محادثة: وصفة كبسة'), 'بترتيب البداية')
  // الأصلية باقية
  assert.equal((await threadsOf(cg.id)).filter((t) => t.title === 'خطة رحلة العلا').length, 1)

  await useAccount(ID.cw)
  mock.reset()
  await sendMessage(page, 'اربط بين الرحلة والكبسة في خطة واحدة')
  await waitIdle(page)
  const msgs = lastChat(mock, 'anthropic').messages
  const all = msgs.map((m) => m.content).join('\n---\n')
  assert.ok(msgs[0].content.startsWith('[— من محادثة: خطة رحلة العلا —]'))
  assert.ok(all.includes('[— من محادثة: وصفة كبسة —]'))
  assert.ok(all.includes('[ChatGPT]\nالمقادير: رز، دجاج، بهارات كبسة.'), 'ردود ChatGPT المستوردة باسمه')
  assert.ok(all.includes('أكيد! **اليوم الأول**'))
  assert.equal(msgs.at(-1).content, 'اربط بين الرحلة والكبسة في خطة واحدة')
})

test('البحث (Ctrl+K) يلقى الكلمة داخل الرسائل المستوردة ويفتح المحادثة', async () => {
  await page.locator('#message').click()
  await page.keyboard.press('Control+KeyK')
  // تكتب مباشرة بعد Ctrl+K: التركيز في مربع البحث
  await page.waitForSelector('#search-q')
  assert.equal(await page.evaluate(() => document.activeElement?.id), 'search-q')
  await page.keyboard.type('نار هادئة')
  await page.waitForSelector('.search-hit')
  const hits = await page.locator('.search-hit').evaluateAll((els) => els.map((e) => e.querySelector('.hit-title').textContent))
  assert.ok(hits.includes('وصفة كبسة'), hits.join(' | '))
  assert.ok((await page.locator('.hit-snippet').first().textContent()).includes('نار هادئة'))
  await page.keyboard.press('Enter')
  await page.waitForFunction(() => !document.querySelector('.modal'))
  assert.ok(['وصفة كبسة', 'دمج: خطة رحلة العلا + وصفة كبسة'].includes(await page.locator('.header-title').textContent()))
  // Escape يقفل البحث، والكلمة الغريبة ما تكسر شيء
  await page.keyboard.press('Control+KeyK')
  await page.locator('#search-q').fill('%_\\')
  await page.waitForTimeout(400)
  await page.keyboard.press('Escape')
  await page.waitForFunction(() => !document.querySelector('.modal'))
  assert.equal(await page.evaluate(() => document.activeElement?.id), 'message', 'التركيز يرجع لمربع الكتابة')
})

test('تصدير كبير (٣٠٠٠ محادثة): يُقرأ متدفقًا، والشريط يعرض أول ٥٠ وزر «عرض المزيد»', async () => {
  const before = (await threadsOf(ID.imported)).length
  const started = Date.now()
  writeBigChatgptJson(join(downloads, 'conversations-001.json'), 3000)
  await waitToast(/^استوردت ٣٬?٠٠٠ محادثة من ChatGPT/, 60_000)
  const took = Date.now() - started
  assert.ok(took < 45_000, `أخذ ${took}ms`)
  const [g] = await group('مستوردة من ChatGPT')
  assert.equal(g.count, before + 3000)
  await page.evaluate((id) => localStorage.setItem('jisr.ui', JSON.stringify({ expanded: { [id]: true }, activeThreadId: null, mode: 'chat' })), ID.imported)
  await page.reload()
  await page.waitForSelector('.more-btn')
  const shown = () => page.locator(`#group-${ID.imported} .thread-btn`).count()
  assert.equal(await shown(), 50)
  await page.locator('.more-btn').click()
  await page.waitForFunction((id) => document.querySelectorAll(`#group-${id} .thread-btn`).length === 100, ID.imported)
})

test('ما صار أي خطأ في الواجهة ولا في العملية الرئيسية', () => {
  assert.deepEqual(j.problems, [])
  assert.deepEqual(mainErrors(j.mainLog), [])
})
