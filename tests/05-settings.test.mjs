// الإعدادات: الحسابات (إضافة بمفتاح، النموذج، السقف، الحذف)، التحويل، المفاتيح، التعليمات الخفية،
// الأوامر السريعة، المهام المجدولة، والإضافات. وأول تشغيل بدون أي حساب.

import { after, before, test } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { ID, lastChat, mainErrors, replies, sendMessage, startJisr, until, waitIdle } from './helpers/app.mjs'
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

async function openSettings(tab) {
  await page.evaluate(() => localStorage.clear())
  await page.reload()
  await page.waitForSelector('.composer')
  await page.getByRole('button', { name: 'الإعدادات' }).click()
  await page.waitForSelector('.settings')
  if (tab) await page.locator('.tab-btn', { hasText: tab }).click()
}

const toast = (re, timeout = 10_000) =>
  page.waitForFunction((src) => [...document.querySelectorAll('.toast span')].some((t) => new RegExp(src).test(t.textContent)), re.source, {
    timeout
  })
const profiles = () => page.evaluate(() => window.jisr.profiles.list())

async function layoutIssues(width, height) {
  const cdp = await page.context().newCDPSession(page)
  await cdp.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false })
  await page.waitForTimeout(700)
  const issues = await page.evaluate(() => {
    const out = []
    const vw = innerWidth
    for (const el of document.querySelectorAll('body *')) {
      if (el.closest('.sr-only') || el.closest('option')) continue
      const cs = getComputedStyle(el)
      if (cs.display === 'none' || cs.visibility === 'hidden') continue
      const b = el.getBoundingClientRect()
      if (b.width === 0 && b.height === 0) continue
      const name = (typeof el.className === 'string' ? el.className : '') || el.tagName
      if (b.left < -0.5 || b.right > vw + 0.5) out.push(`يطلع عن الشاشة: ${name}`)
      if (!(el instanceof SVGElement) && el.clientWidth > 0 && el.scrollWidth > el.clientWidth + 1 && cs.overflowX === 'visible')
        out.push(`النص يطلع عن حدوده: ${name}`)
    }
    return out
  })
  await cdp.send('Emulation.clearDeviceMetricsOverride')
  await cdp.detach()
  return issues
}

test('الأقسام الأربعة، ورجوع للمحادثات، وكل شيء على جهازك', async () => {
  await openSettings()
  const titles = []
  for (const tab of ['الحسابات والتحويل', 'التعليمات الخفية', 'الجدولة والتكملة', 'الإضافات']) {
    await page.locator('.tab-btn', { hasText: tab }).click()
    assert.equal(await page.locator('.tab-btn', { hasText: tab }).getAttribute('aria-pressed'), 'true')
    titles.push(await page.locator('.settings-title').textContent())
    for (const [w, h] of [
      [1024, 680],
      [1440, 900]
    ]) {
      assert.deepEqual(await layoutIssues(w, h), [], `${tab} على ${w}×${h}`)
    }
    assert.deepEqual(await contrastFailures(page), [], tab)
  }
  assert.deepEqual(titles, ['الحسابات والتحويل', 'التعليمات الخفية', 'الجدولة والتكملة', 'الإضافات'])
  assert.deepEqual(await page.locator('.mono-list div').allTextContents(), ['api.anthropic.com', 'api.openai.com'])
  await page.getByRole('button', { name: 'رجوع للمحادثات' }).click()
  await page.waitForSelector('.composer')
})

test('الحسابات: النموذج يتغير ويُحفظ، وتحديث قائمة النماذج من المزوّد', async () => {
  await openSettings()
  const select = page.locator('.profile-row').first().locator('select')
  assert.deepEqual(await select.locator('option').allTextContents(), ['Claude Opus 5.5', 'Claude Sonnet 5.5'])
  await select.selectOption('claude-sonnet-5-5')
  await until(page, async (id) => (await window.jisr.profiles.list()).find((p) => p.id === id).model === 'claude-sonnet-5-5', ID.cw)
  await page.getByRole('button', { name: 'تحديث قائمة النماذج لـ Claude · العمل' }).click()
  await toast(/^حدّثت قائمة النماذج\.$/)
  assert.deepEqual(await select.locator('option').allTextContents(), ['Claude Opus 5.5', 'Claude Sonnet 5.5', 'Claude Haiku 5.5'])
  assert.equal(await select.inputValue(), 'claude-sonnet-5-5', 'اختيارك يبقى بعد التحديث')

  // الرد التالي يروح بالنموذج المختار
  await page.getByRole('button', { name: 'رجوع للمحادثات' }).click()
  await page.evaluate((id) => window.jisr.settings.set({ activeProfileId: id }), ID.cw)
  await page.reload()
  await page.waitForSelector('.composer')
  mock.reset()
  await sendMessage(page, 'أي نموذج أنت؟')
  await waitIdle(page)
  assert.equal(lastChat(mock, 'anthropic').model, 'claude-sonnet-5-5')
  await page.evaluate((id) => window.jisr.profiles.update(id, { model: 'claude-opus-5-5' }), ID.cw)
})

test('السقف اليومي والأسبوعي: يُحفظ عند الخروج من الحقل، والحلقة في الشريط تتبعه', async () => {
  await openSettings()
  const row = page.locator('.profile-row').nth(1) // ChatGPT · شخصي
  const day = row.locator('input').first()
  await day.fill('20000')
  await row.locator('.profile-name').click()
  await until(page, async (id) => (await window.jisr.profiles.list()).find((p) => p.id === id).budgetDay === 20000, ID.gpt)
  await page.getByRole('button', { name: 'رجوع للمحادثات' }).click()
  const usage = await page.locator('.account-btn').nth(1).locator('.account-usage').textContent()
  assert.match(usage, /^اليوم ٩[٠-٩]٪ · الأسبوع ٣[٠-٩]٪$/)
  await page.getByRole('button', { name: 'الإعدادات' }).click()
  await row.locator('input').first().fill('')
  await row.locator('.profile-name').click()
  await until(page, async (id) => (await window.jisr.profiles.list()).find((p) => p.id === id).budgetDay === null, ID.gpt)
  await page.getByRole('button', { name: 'رجوع للمحادثات' }).click()
  assert.match(await page.locator('.account-btn').nth(1).locator('.account-usage').textContent(), /^اليوم .+ رمز · الأسبوع ٣[٠-٩]٪$/)
  await page.evaluate((id) => window.jisr.profiles.update(id, { budgetDay: 100000 }), ID.gpt)
})

test('جدول التحويل: كل حساب ثانٍ يظهر بديلًا، والاختيار يُحفظ', async () => {
  await openSettings()
  const rows = page.locator('.card-table .table-row:not(.table-head)')
  assert.equal(await rows.count(), 3)
  const first = rows.nth(0)
  assert.deepEqual(await first.locator('select').first().locator('option').allTextContents(), ['ChatGPT · شخصي', 'Claude · شخصي (بضغطة منك)', 'لا شيء، انتظر'])
  assert.deepEqual(await rows.nth(1).locator('select').first().locator('option').allTextContents(), [
    'Claude · العمل',
    'Claude · شخصي',
    'لا شيء، انتظر'
  ])
  await first.locator('select').first().selectOption(ID.gpt)
  await first.locator('select').nth(1).selectOption('stop')
  await until(
    page,
    async ({ cw, gpt }) => (await window.jisr.bootstrap()).routes.some((r) => r.from === cw && r.to === gpt && r.then === 'stop'),
    { cw: ID.cw, gpt: ID.gpt }
  )
  await page.reload()
  await page.getByRole('button', { name: 'الإعدادات' }).click()
  assert.equal(await first.locator('select').first().inputValue(), ID.gpt)
  assert.equal(await first.locator('select').nth(1).inputValue(), 'stop')
  // من نفس المزوّد يُحفظ ويبقى بعد إعادة الفتح
  await first.locator('select').first().selectOption(ID.cp)
  await until(page, async ({ cw, cp }) => (await window.jisr.bootstrap()).routes.some((r) => r.from === cw && r.to === cp && r.then === 'stop'), { cw: ID.cw, cp: ID.cp })
  await page.reload()
  await page.getByRole('button', { name: 'الإعدادات' }).click()
  assert.equal(await first.locator('select').first().inputValue(), ID.cp)
  // الحساب لنفسه مرفوض حتى لو وصل الطلب مباشرة
  const err = await page.evaluate((cw) => window.jisr.routes.set({ from: cw, to: cw, then: 'wait' }).then(() => 'ok', (e) => e.message), ID.cw)
  assert.match(err, /غير نفسه/)
  await first.locator('select').first().selectOption(ID.gpt)
  await until(page, async ({ cw, gpt }) => (await window.jisr.bootstrap()).routes.some((r) => r.from === cw && r.to === gpt), { cw: ID.cw, gpt: ID.gpt })
})

test('المفاتيح الثلاثة تتبدل وتنحفظ', async () => {
  await openSettings()
  for (const name of ['انقل تلقائيًا بدون ما تسألني', 'كمّل المهمة أول ما يرجع الحساب', 'اعتبر الحساب متوقفًا عند سقف الميزانية']) {
    const sw = page.getByRole('switch', { name })
    assert.equal(await sw.getAttribute('aria-checked'), 'true')
    await sw.click()
    assert.equal(await sw.getAttribute('aria-checked'), 'false')
    await page.waitForTimeout(350) // تنتهي حركة المقبض
    const knob = await sw.locator('.toggle-knob').evaluate((e) => getComputedStyle(e).transform)
    assert.equal(knob, 'none', 'مطفأ: المقبض يمين')
  }
  const s = await page.evaluate(() => window.jisr.bootstrap().then((b) => b.settings))
  assert.deepEqual([s.autoFallback, s.resumeWhenBack, s.budgetStops], [false, false, false])
  for (const name of ['انقل تلقائيًا بدون ما تسألني', 'كمّل المهمة أول ما يرجع الحساب', 'اعتبر الحساب متوقفًا عند سقف الميزانية']) {
    await page.getByRole('switch', { name }).click()
  }
  await page.waitForTimeout(400)
  const on = await page.getByRole('switch', { name: 'انقل تلقائيًا بدون ما تسألني' }).locator('.toggle-knob').evaluate((e) => getComputedStyle(e).transform)
  assert.equal(on, 'matrix(1, 0, 0, 1, -18, 0)', 'مشغّل: المقبض يسار')
})

test('إضافة حساب: الصيغة الغلط، المفتاح المرفوض، ثم مفتاح صحيح', async () => {
  await openSettings()
  await page.getByRole('button', { name: 'إضافة حساب بمفتاح API' }).click()
  const form = page.locator('.add-form')
  await form.locator('select').selectOption('openai')
  await form.locator('input').first().fill('العائلة')
  const key = form.locator('input[type="password"]')
  assert.equal(await key.getAttribute('placeholder'), 'sk-…')

  await key.fill('sk-ant-api03-thisIsAClaudeKey0000000')
  await form.getByRole('button', { name: 'تحقق وأضف' }).click()
  await toast(/^هذا لا يبدو مفتاح OpenAI\. مفاتيحه تبدأ بـ sk-$/)

  await key.fill('sk-proj-bad-key-000000000000000000')
  await form.getByRole('button', { name: 'تحقق وأضف' }).click()
  await toast(/^المفتاح غير صالح أو انتهت صلاحيته/)
  assert.equal((await profiles()).length, 3)

  mock.reset()
  await key.fill('sk-proj-family-0000000000000000000000')
  await form.getByRole('button', { name: 'تحقق وأضف' }).click()
  await toast(/^أضفت ChatGPT · العائلة\. النموذج: gpt-5\.5$/)
  const added = (await profiles()).find((p) => p.name === 'العائلة')
  assert.deepEqual(
    added.models.map((m) => m.id),
    ['gpt-5.5-mini', 'gpt-5.5', 'gpt-4o']
  )
  assert.equal(added.hasKey, true)
  assert.equal(mock.requests.filter((r) => r.provider === 'openai' && r.path.endsWith('/models')).length, 1)
  assert.equal(mock.chats().length, 0, 'التحقق بقائمة النماذج فقط، بدون محادثة مدفوعة')
  // الواجهة نظّفت المفتاح من الحقل
  assert.equal(await page.locator('.add-form').count(), 0)
  await page.getByRole('button', { name: 'رجوع للمحادثات' }).click()
  assert.deepEqual(await page.locator('.account-key').allTextContents(), ['Ctrl+1', 'Ctrl+2', 'Ctrl+3', 'Ctrl+4'])
  await page.keyboard.press('Control+4')
  assert.ok((await page.locator('.active-account').textContent()).endsWith('ChatGPT · العائلة'))
  mock.reset()
  await sendMessage(page, 'مرحبا من العائلة')
  await waitIdle(page)
  assert.equal(lastChat(mock, 'openai').key, 'sk-proj-family-0000000000000000000000')
})

test('حذف حساب: بعد التأكيد يختفي هو ومفتاحه، والمحادثات تبقى', async () => {
  const family = (await profiles()).find((p) => p.name === 'العائلة')
  const vault = join(j.userData, 'vault', `${family.id}.bin`)
  assert.ok(existsSync(vault))
  await openSettings()
  await page.getByRole('button', { name: 'حذف ChatGPT · العائلة' }).click()
  const dialog = page.getByRole('dialog')
  assert.equal(await dialog.locator('h2').textContent(), 'حذف الحساب؟')
  assert.equal(await page.evaluate(() => document.activeElement?.textContent), 'إلغاء', 'Enter بالغلط ما يحذف')
  await page.keyboard.press('Escape')
  await page.waitForFunction(() => !document.querySelector('.modal'))
  assert.equal((await profiles()).length, 4, 'Escape يلغي')
  await page.getByRole('button', { name: 'حذف ChatGPT · العائلة' }).click()
  await page.getByRole('dialog').getByRole('button', { name: 'حذف' }).click()
  await until(page, async () => (await window.jisr.profiles.list()).length === 3)
  assert.equal(existsSync(vault), false)
  assert.equal(readdirSync(join(j.userData, 'vault')).length, 3)
  // الرد القديم باقٍ باسم المزوّد
  await page.getByRole('button', { name: 'رجوع للمحادثات' }).click()
  await page.waitForSelector('.thread')
  const last = (await replies(page)).at(-1)
  assert.equal(last.who, 'ChatGPT')
  assert.match(last.text, /مرحبا من العائلة/)
  // الحساب المحذوف كان الذي يرد: جسر يختار غيره
  const active = await page.evaluate(() => window.jisr.bootstrap().then((b) => b.settings.activeProfileId))
  assert.ok([ID.cw, ID.gpt, ID.cp].includes(active), String(active))
})

test('التعليمات الخفية: العامة ولكل مجموعة تُحفظ عند الخروج من الحقل', async () => {
  await openSettings('التعليمات الخفية')
  await page.locator('#p-all').fill('رد دائمًا بإيجاز.')
  await page.locator('.settings-title').click()
  await toast(/^حفظت التعليمات العامة\.$/)
  await page.locator(`#gp-${ID.store}`).fill('ركّز على تجربة المشتري.')
  await page.locator('.settings-title').click()
  await toast(/^حفظت تعليمات «تطبيق المتجر»\.$/)
  await page.reload()
  await page.getByRole('button', { name: 'الإعدادات' }).click()
  await page.locator('.tab-btn', { hasText: 'التعليمات الخفية' }).click()
  assert.equal(await page.locator('#p-all').inputValue(), 'رد دائمًا بإيجاز.')
  assert.equal(await page.locator(`#gp-${ID.store}`).inputValue(), 'ركّز على تجربة المشتري.')
  assert.equal(await page.locator(`#gp-${ID.marketing}`).inputValue(), '')

  // تصل مع محادثة في «تطبيق المتجر»، ولا تصل مع «التسويق» إلا العامة
  const t = await page.evaluate((g) => window.jisr.threads.create(g), ID.store)
  await page.evaluate(({ t, gpt }) => window.jisr.chat.send({ threadId: t, text: 'سؤال', profileId: gpt }), { t: t.id, gpt: ID.gpt })
  await page.waitForFunction(() => !document.querySelector('.send-stop'))
  await page.waitForTimeout(500)
  const sys = lastChat(mock, 'openai').system
  assert.ok(sys.includes('رد دائمًا بإيجاز.') && sys.includes('ركّز على تجربة المشتري.'))
  await page.locator('#p-all').fill('')
  await page.locator(`#gp-${ID.store}`).fill('')
  await page.locator('.settings-title').click()
  await page.waitForTimeout(300)
})

test('الأوامر السريعة: إضافة، اقتراح عند «/» في مربع الكتابة، وحذف', async () => {
  await openSettings('التعليمات الخفية')
  assert.equal(await page.locator('.command-chips .muted-text').textContent(), 'ما فيه أوامر بعد.')
  const form = page.locator('.command-form')
  await form.locator('input').first().fill('مراجعة_كود')
  await form.locator('input').nth(1).fill('راجع الكود وابحث عن الأخطاء.')
  await form.getByRole('button', { name: 'إضافة' }).click()
  await page.waitForSelector('.command-chip')
  assert.equal(await page.locator('.command-chip bdi').textContent(), '/مراجعة_كود')
  // اسم فيه مسافة مرفوض
  await form.locator('input').first().fill('اسم بمسافة')
  await form.locator('input').nth(1).fill('x')
  await form.getByRole('button', { name: 'إضافة' }).click()
  await page.waitForSelector('.toast-error')

  await page.getByRole('button', { name: 'رجوع للمحادثات' }).click()
  await page.locator('#message').fill('/مر')
  await page.waitForSelector('.chip-mono')
  assert.equal(await page.locator('.chip-mono').textContent(), '/مراجعة_كود')
  await page.locator('.chip-mono').click()
  assert.equal(await page.locator('#message').inputValue(), '/مراجعة_كود ')
  await page.locator('#message').fill('')

  await page.getByRole('button', { name: 'الإعدادات' }).click()
  await page.locator('.tab-btn', { hasText: 'التعليمات الخفية' }).click()
  await page.getByRole('button', { name: 'حذف الأمر مراجعة_كود' }).click()
  await page.waitForFunction(() => document.querySelectorAll('.command-chip').length === 0)
})

test('مهمة مجدولة: تنضاف، تشتغل وتكتب نتيجتها في محادثة باسمها، تتوقف، وتنحذف', async () => {
  await openSettings('الجدولة والتكملة')
  assert.equal(await page.locator('.table-note').textContent(), 'ما فيه مهام بعد.')
  await page.getByRole('button', { name: 'مهمة مجدولة' }).click()
  const dialog = page.getByRole('dialog')
  assert.equal(await page.evaluate(() => document.activeElement?.placeholder), 'ملخص صباحي', 'التركيز في حقل الاسم')
  // بدون اسم: رسالة واضحة
  await dialog.getByRole('button', { name: 'أضف المهمة' }).click()
  await toast(/^اكتب اسمًا للمهمة/)
  await dialog.locator('input').first().click()
  await page.keyboard.type('ملخص صباحي')
  await dialog.locator('textarea').fill('لخّص لي أخبار التقنية')
  await dialog.locator('select').nth(0).selectOption(ID.gpt)
  await dialog.locator('select').nth(1).selectOption(ID.design)
  await dialog.locator('select').nth(2).selectOption('weekly')
  await dialog.locator('select').nth(3).selectOption('0')
  await dialog.locator('input[type="time"]').fill('08:30')
  await dialog.getByRole('button', { name: 'أضف المهمة' }).click()
  await page.waitForFunction(() => !document.querySelector('.modal'))

  const row = page.locator('.cols-jobs:not(.table-head)').first()
  assert.equal(await row.locator('.cell-stack span').first().textContent(), 'ملخص صباحي')
  assert.equal(await row.locator('.cell-name').textContent(), 'ChatGPT · شخصي')
  assert.match(await row.locator('.cell-muted').textContent(), /^الأحد ٨:٣٠/)

  // في الاختبار تشتغل مرة مباشرة: محادثة «ملخص صباحي» في «التصميم» فيها الطلب والرد
  await until(
    page,
    async (g) => {
      const list = await window.jisr.threads.list(g, 0, 50)
      const t = list.find((x) => x.title === 'ملخص صباحي')
      if (!t) return false
      const d = await window.jisr.threads.get(t.id)
      return d.messages.length === 2 && d.messages[1].status === 'done'
    },
    ID.design,
    15_000
  )
  const job = (await page.evaluate(() => window.jisr.jobs.list()))[0]
  assert.ok(job.nextRun > Date.now() + 60_000, `الموعد التالي هو الأحد الجاي، مو الآن: ${JSON.stringify(job)} الآن ${Date.now()}`)
  assert.equal(new Date(job.nextRun).getDay(), 0)
  assert.equal(new Date(job.nextRun).getHours(), 8)
  assert.equal(new Date(job.nextRun).getMinutes(), 30)

  const status = row.locator('.status')
  assert.equal(await status.textContent(), 'مفعّلة')
  await status.click()
  await page.waitForFunction(() => document.querySelector('.cols-jobs:not(.table-head) .status')?.textContent === 'متوقفة')
  await page.locator('.cols-jobs:not(.table-head) .status').click()
  await page.waitForFunction(() => document.querySelector('.cols-jobs:not(.table-head) .status')?.textContent === 'مفعّلة')
  await page.getByRole('button', { name: 'حذف المهمة ملخص صباحي' }).click()
  await page.waitForSelector('.table-note')
})

test('الإضافات: المتجر لاشتراك Claude، وما بقي شي «قريبًا» ولا نماذج محلية', async () => {
  await openSettings('الإضافات')
  assert.match(await page.locator('.plugin-empty').textContent(), /اشتراك Claude أو ChatGPT/)
  const text = await page.locator('main, .settings').last().textContent()
  assert.doesNotMatch(text, /قريبًا|Ollama/i)
  const toggles = page.locator('.plugin-card [role="switch"]')
  assert.ok((await toggles.count()) > 0)
  // اللي تحتاج مجلدًا أو مفتاحًا ما تشتغل قبله
  const extras = await page.evaluate(() => window.jisr.extras.get())
  assert.deepEqual(extras.folders, [])
  const refused = await page.evaluate((id) => window.jisr.profiles.update(id, { tools: true }).catch((e) => e.message), ID.gpt)
  assert.match(refused, /لحسابات الاشتراك فقط/)
})

test('«من أين أجيب المفتاح؟» يفتح صفحة المزوّد في المتصفح، وروابط غير الويب مرفوضة', async () => {
  await j.app.evaluate(({ shell }) => {
    globalThis.__opened = []
    shell.openExternal = async (url) => {
      globalThis.__opened.push(url)
    }
  })
  await openSettings()
  await page.getByRole('button', { name: 'إضافة حساب بمفتاح API' }).click()
  await page.getByRole('button', { name: 'من أين أجيب المفتاح؟' }).click()
  await page.locator('.add-form select').selectOption('openai')
  await page.getByRole('button', { name: 'من أين أجيب المفتاح؟' }).click()
  await page.waitForTimeout(200)
  const opened = await j.app.evaluate(() => globalThis.__opened)
  assert.deepEqual(opened, ['https://console.anthropic.com/settings/keys', 'https://platform.openai.com/api-keys'])
  const err = await page.evaluate(() =>
    window.jisr.openExternal('file:///C:/Windows/System32/calc.exe').then(
      () => 'فتح',
      (e) => e.message
    )
  )
  assert.equal(err, 'يُفتح في المتصفح روابط الويب فقط.')
  await page.getByRole('button', { name: 'إلغاء' }).click()
})

test('ما صار أي خطأ في الواجهة ولا في العملية الرئيسية', () => {
  assert.deepEqual(j.problems, [])
  assert.deepEqual(mainErrors(j.mainLog), [])
})

// ───────────────────────── أول تشغيل: بدون أي حساب ─────────────────────────

test('أول تشغيل: تعريف واضح، إضافة أول حساب، وأول رد', async () => {
  const fresh = await startJisr({ seed: null })
  try {
    const p = fresh.page
    await p.waitForSelector('.empty')
    assert.equal(await p.locator('.group-name').allTextContents().then((x) => x.join()), 'عام')
    assert.equal(await p.locator('.account-empty').textContent(), 'أضف حسابك الأول')
    assert.ok(await p.getByRole('button', { name: 'اربط حساباتك' }).isVisible())
    assert.ok(await p.getByRole('button', { name: 'استورد محادثاتك القديمة' }).isVisible())

    // إرسال بدون حساب: رسالة واضحة، والنص يبقى
    await p.locator('#message').fill('مرحبا')
    await p.getByRole('button', { name: 'إرسال' }).click()
    await p.waitForFunction(() => document.querySelector('.toast-error span')?.textContent === 'أضف حسابًا من الإعدادات أولًا.')
    assert.equal(await p.locator('#message').inputValue(), 'مرحبا')

    // الوكيلان يحتاجان حسابين
    await p.getByRole('button', { name: 'فريق', exact: true }).click()
    assert.match(await p.locator('.duo-empty .empty-text').textContent(), /^الفريق يحتاج حسابًا واحدًا على الأقل/)
    await p.getByRole('button', { name: 'محادثة', exact: true }).click()

    await p.getByRole('button', { name: 'اربط حساباتك' }).click()
    assert.equal(await p.locator('.local-box p').textContent(), 'الردود من حساباتك في Claude وChatGPT، والمحادثات والمفاتيح محفوظة على جهازك. لا يوجد أي اتصال خارجي حتى تضيف حسابًا.')
    const form = p.locator('.add-form')
    assert.equal(await form.getByRole('button', { name: 'إلغاء' }).count(), 0, 'أول حساب: النموذج مفتوح دائمًا')
    await form.locator('input').first().fill('العمل')
    await form.locator('input[type="password"]').fill('sk-ant-api03-firstKey-000000000000000')
    await form.getByRole('button', { name: 'تحقق وأضف' }).click()
    await p.waitForSelector('.profile-row')
    assert.deepEqual(await p.locator('.mono-list div').allTextContents(), ['api.anthropic.com'])
    assert.equal(await p.locator('.profile-row select').inputValue(), 'claude-opus-5-5')

    await p.getByRole('button', { name: 'رجوع للمحادثات' }).click()
    assert.equal(await p.locator('.empty-actions').count(), 0)
    await p.getByRole('button', { name: 'إرسال' }).click()
    await p.waitForSelector('.reply')
    await waitIdle(p)
    const r = await replies(p)
    assert.equal(r[0].who, 'Claude · العمل')
    assert.match(r[0].text, /^رد Claude الوهمي على: «مرحبا»/)
    assert.equal(lastChat(fresh.mock, 'anthropic').key, 'sk-ant-api03-firstKey-000000000000000')
    assert.deepEqual(fresh.problems, [])
    assert.deepEqual(mainErrors(fresh.mainLog), [])
  } finally {
    await fresh.close()
  }
})
