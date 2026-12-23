// الشاشة الرئيسية من أولها لآخرها: نافذة حقيقية، بيانات تجريبية في مجلد مؤقت، وخادم وهمي مكان
// Claude و ChatGPT. يضغط ويكتب بالكيبورد مثل المستخدم. لا ذكاء اصطناعي حقيقي ولا إنترنت.

import { after, before, test } from 'node:test'
import assert from 'node:assert/strict'
import { rmSync } from 'node:fs'
import { CHATGPT, CLAUDE, ID, drag, mainErrors, startJisr, waitIdle } from './helpers/app.mjs'
import { contrastFailures } from './helpers/checks.mjs'

let j
let app
let page
let cdp
let problems
let requests
let base
let mock
const mainProblems = []

before(async () => {
  j = await startJisr()
  ;({ app, page, problems, requests, base, mock } = j)
  cdp = await page.context().newCDPSession(page)
})

after(async () => {
  await j?.close({ keep: true })
  await mock?.close()
  if (base) rmSync(base, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 })
})

/** يبدأ من حالة معروفة: «صفحة الترحيب» مفتوحة، ChatGPT · شخصي هو الذي يرد، ووضع المحادثة. */
async function fresh({ settle = false } = {}) {
  await page.evaluate(
    async ({ gpt, cw, welcome, marketing }) => {
      await window.jisr.settings.set({ activeProfileId: gpt, duoKind: 'sequential', duoA: cw, duoB: gpt, duoRounds: 3 })
      localStorage.setItem('jisr.ui', JSON.stringify({ expanded: { [marketing]: true }, activeThreadId: welcome, mode: 'chat' }))
    },
    { gpt: ID.gpt, cw: ID.cw, welcome: ID.welcome, marketing: ID.marketing }
  )
  await page.reload()
  await page.waitForSelector('.thread')
  await page.evaluate(() => document.fonts.ready.then(() => true))
  if (settle) await page.waitForTimeout(1600) // تنتهي حركات الدخول
}

const textarea = () => page.locator('#message')
const activeChip = () => page.locator('.active-account').evaluate((el) => el.textContent)
const userBubbles = () => page.locator('.msg-user')
const lastBubble = () => page.locator('.msg-user').last()
const groupBtn = (name) => page.locator('.group-btn', { hasText: name })
const threadBtn = (name) => page.locator('.thread-btn', { hasText: name })
const send = () => page.getByRole('button', { name: 'إرسال' }).click()
const bubbleCount = (n) => page.waitForFunction((n) => document.querySelectorAll('.msg-user').length === n, n)

// ───────────────────────── التشغيل والأمان ─────────────────────────

test('يفتح نافذة واحدة بعنوان «جسر»، عربية من اليمين لليسار', async () => {
  await fresh()
  assert.equal(await page.title(), 'جسر')
  assert.equal(await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().length), 1)
  const html = await page.evaluate(() => ({ lang: document.documentElement.lang, dir: document.documentElement.dir }))
  assert.deepEqual(html, { lang: 'ar', dir: 'rtl' })
})

test('إعدادات الأمان: عزل كامل، بدون Node في الواجهة، والجسر window.jisr فقط', async () => {
  const prefs = await app.evaluate(({ BrowserWindow }) => {
    const p = BrowserWindow.getAllWindows()[0].webContents.getLastWebPreferences()
    return { contextIsolation: p.contextIsolation, nodeIntegration: p.nodeIntegration, sandbox: p.sandbox }
  })
  assert.deepEqual(prefs, { contextIsolation: true, nodeIntegration: false, sandbox: true })
  const env = await page.evaluate(() => ({
    require: typeof window.require,
    process: typeof window.process,
    module: typeof window.module,
    jisr: typeof window.jisr,
    platform: window.jisr?.platform
  }))
  assert.deepEqual(env, { require: 'undefined', process: 'undefined', module: 'undefined', jisr: 'object', platform: process.platform })
})

test('الواجهة لا تتصل بأي عنوان، ولا تفتح نوافذ، ولا تنتقل لصفحة ثانية', async () => {
  requests.length = 0
  await fresh()
  const external = requests.filter((u) => !/^(file|data|devtools|chrome-extension):/.test(u))
  assert.deepEqual(external, [], 'طلبات من الواجهة عند التشغيل')
  assert.ok(requests.some((u) => u.endsWith('.woff2')), 'الخط يتحمّل من داخل التطبيق')

  const seen = problems.length
  const tries = await page.evaluate(async (mockBase) => {
    const attempt = (url) =>
      fetch(url).then(
        () => 'وصل',
        () => 'محجوب'
      )
    // حتى الخادم الوهمي المحلي وعناوين المزوّدين: الواجهة نفسها ممنوعة من أي اتصال.
    return [await attempt('https://example.com/'), await attempt('https://api.anthropic.com/v1/models'), await attempt(`${mockBase}/openai/v1/models`)]
  }, j.mock.base)
  assert.deepEqual(tries, ['محجوب', 'محجوب', 'محجوب'])
  // الحجب نفسه يطبع رسائل في الكونسول، وهذا المتوقع هنا: لا نحسبها خطأ.
  problems.splice(seen)

  assert.equal(await page.evaluate(() => window.open('https://example.com/') === null), true)
  assert.equal(await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().length), 1)

  // محاولة انتقال لملف من الجهاز (مثل سحب ملف وإفلاته على النافذة): لازم تنمنع والصفحة تبقى شغالة.
  const state = () =>
    app.evaluate(async ({ BrowserWindow }) => {
      const wc = BrowserWindow.getAllWindows()[0].webContents
      return {
        url: wc.getURL(),
        loading: wc.isLoading(),
        alive: await wc.executeJavaScript('document.querySelectorAll(".msg-user").length > 0 && !!document.querySelector(".composer")')
      }
    })
  const beforeNav = await state()
  await app.evaluate(({ BrowserWindow }) =>
    BrowserWindow.getAllWindows()[0].webContents.executeJavaScript('location.href = "file:///C:/Windows/win.ini"; true')
  )
  await new Promise((r) => setTimeout(r, 600))
  const afterNav = await state()
  assert.equal(afterNav.url, beforeNav.url)
  assert.equal(afterNav.loading, false)
  assert.equal(afterNav.alive, true)
})

test('صفحة غريبة لا تقدر تستخدم جسر (IPC مقفول على صفحة التطبيق فقط)', async () => {
  const result = await app.evaluate(async ({ BrowserWindow }) => {
    const preload = BrowserWindow.getAllWindows()[0].webContents.getLastWebPreferences().preload
    const w = new BrowserWindow({ show: false, webPreferences: { preload, sandbox: true, contextIsolation: true } })
    try {
      await w.loadURL('data:text/html,<p>x</p>')
      return await w.webContents.executeJavaScript(
        'window.jisr ? window.jisr.profiles.list().then(() => "مسموح", (e) => String(e.message)) : "بدون جسر"'
      )
    } finally {
      w.destroy()
    }
  })
  assert.notEqual(result, 'مسموح')
})

test('النافذة لا تصغر عن 1024×680', async () => {
  const size = await app.evaluate(({ BrowserWindow }) => {
    const w = BrowserWindow.getAllWindows()[0]
    const original = w.getSize()
    w.setSize(600, 400)
    const small = w.getSize()
    w.setSize(original[0], original[1])
    return small
  })
  assert.ok(size[0] >= 1024 && size[1] >= 680, `الحجم صار ${size}`)
})

// ───────────────────────── التصميم والمقاسات ─────────────────────────

async function layoutAt(width, height, extraPairs = []) {
  await cdp.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false })
  await page.waitForTimeout(150)
  const r = await page.evaluate((extraPairs) => {
    const vw = innerWidth
    const vh = innerHeight
    const rect = (s) => document.querySelector(s).getBoundingClientRect()
    const cls = (el) => (typeof el.className === 'string' ? el.className : el.className?.baseVal) || el.tagName
    const issues = []
    for (const el of document.querySelectorAll('body *')) {
      if (el.closest('.sr-only') || el.closest('option')) continue
      const cs = getComputedStyle(el)
      if (cs.display === 'none' || cs.visibility === 'hidden') continue
      const b = el.getBoundingClientRect()
      if (b.width === 0 && b.height === 0) continue
      if (b.left < -0.5 || b.right > vw + 0.5) issues.push(`يطلع عن الشاشة: ${cls(el)}`)
      if (!(el instanceof SVGElement) && el.clientWidth > 0 && el.scrollWidth > el.clientWidth + 1 && cs.overflowX === 'visible')
        issues.push(`النص يطلع عن حدوده: ${cls(el)}`)
    }
    for (const s of ['.sidebar-top', '.new-chat', '.accounts', '.header', '.composer-wrap']) {
      const b = rect(s)
      if (b.top < 0 || b.bottom > vh + 0.5) issues.push(`مقصوص من فوق أو تحت: ${s}`)
    }
    const overlap = (a, b) => a.left < b.right - 0.5 && b.left < a.right - 0.5 && a.top < b.bottom - 0.5 && b.top < a.bottom - 0.5
    const pairs = [
      ['.header-start', '.mode-switch'],
      ['.mode-switch', '.legend'],
      ['.header-start', '.legend'],
      ['.sidebar', '.main'],
      ['.pane', '.composer-wrap'],
      ['.groups', '.accounts'],
      ['.chips', '.composer'],
      ...extraPairs
    ]
    for (const [a, b] of pairs) if (overlap(rect(a), rect(b))) issues.push(`تداخل: ${a} و ${b}`)
    const cols = getComputedStyle(document.querySelector('.header')).gridTemplateColumns.split(' ').map(parseFloat)
    return {
      issues,
      sidebarWidth: rect('.sidebar').width,
      sidebarOnRight: rect('.sidebar').left >= rect('.main').right - 0.5,
      headerHeight: rect('.header').height,
      headerCols: cols,
      threadWidth: document.querySelector('.thread') ? rect('.thread').width : 0,
      composerWidth: rect('.composer-wrap').width,
      groupsHeight: document.querySelector('.groups-scroll').clientHeight
    }
  }, extraPairs)
  await cdp.send('Emulation.clearDeviceMetricsOverride')
  return r
}

for (const [w, h] of [
  [1024, 680],
  [1280, 800],
  [1440, 900],
  [1920, 1080]
]) {
  test(`المقاسات والتداخل على ${w}×${h}`, async () => {
    await fresh({ settle: true })
    const r = await layoutAt(w, h)
    assert.deepEqual(r.issues, [])
    assert.equal(r.sidebarWidth, 288)
    assert.ok(r.sidebarOnRight, 'الشريط الجانبي على اليمين')
    assert.equal(r.headerHeight, 64)
    assert.equal(r.headerCols.length, 3)
    assert.ok(Math.max(...r.headerCols) - Math.min(...r.headerCols) < 1, `أعمدة الرأس غير متساوية: ${r.headerCols}`)
    assert.ok(r.threadWidth <= 720 && r.composerWidth <= 720, 'عمود المحادثة أقصاه 720')
    assert.ok(r.groupsHeight >= 120, `مساحة المجموعات صغيرة: ${r.groupsHeight}`)
  })
}

test('الخط IBM Plex Sans Arabic محمّل ومستخدم، والأيقونات بخط 1.75، وبدون إيموجي', async () => {
  await fresh({ settle: true })
  const r = await page.evaluate(() => {
    const faces = [...document.fonts].filter((f) => f.status === 'loaded').map((f) => `${f.family.replace(/"/g, '')} ${f.weight}`)
    const strokes = [...document.querySelectorAll('svg.lucide')].map((s) => s.getAttribute('stroke-width'))
    return {
      family: getComputedStyle(document.body).fontFamily,
      faces: [...new Set(faces)],
      strokes: [...new Set(strokes)],
      icons: strokes.length,
      emoji: (document.body.innerText.match(/\p{Extended_Pictographic}/gu) || []).join('')
    }
  })
  assert.match(r.family, /^"?IBM Plex Sans Arabic"?/)
  assert.ok(r.faces.includes('IBM Plex Sans Arabic 400') && r.faces.includes('IBM Plex Sans Arabic 600'), r.faces.join(', '))
  assert.ok(r.icons > 10)
  assert.deepEqual(r.strokes, ['1.75'])
  assert.equal(r.emoji, '')
})

test('تباين كل النصوص 4.5:1 على الأقل (والنص الكبير 3:1)', async () => {
  await fresh({ settle: true })
  // نفتح كل المجموعات حتى نفحص كل النصوص
  for (const g of ['تطبيق المتجر', 'التصميم', 'مستوردة من ChatGPT']) await groupBtn(g).click()
  await page.waitForTimeout(900)
  assert.deepEqual(await contrastFailures(page), [])
})

test('كل زر له اسم يقرأه قارئ الشاشة، ومربع الكتابة له label', async () => {
  await fresh()
  const r = await page.evaluate(() => ({
    nameless: [...document.querySelectorAll('button')]
      .filter((b) => !(b.getAttribute('aria-label') || b.textContent.trim()))
      .map((b) => b.className),
    iconOnly: [...new Set([...document.querySelectorAll('button')].filter((b) => !b.textContent.trim()).map((b) => b.getAttribute('aria-label')))],
    label: document.querySelector('label[for="message"]')?.textContent
  }))
  assert.deepEqual(r.nameless, [])
  assert.deepEqual(
    r.iconOnly.sort(),
    ['إرسال', 'إرفاق', 'تكلّم بدل الكتابة', 'الإعدادات', 'بحث', 'مجموعة جديدة', 'إعادة تسمية المحادثة', 'دمج مع محادثات أخرى', 'حذف المحادثة', 'نسخ الرد', 'رد ثاني', 'نسخ رسالتك', 'تعديل رسالتك', 'خيارات المحادثة', 'خيارات المجموعة', 'إضافة حساب'].sort()
  )
  assert.equal(r.label?.trim(), 'رسالتك')
})

test('الحركة تتوقف كلها مع prefers-reduced-motion', async () => {
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await fresh()
  const names = await page.evaluate(() =>
    ['.msg-user', '.reply', '.switch-line', '.ring', '.thread-list li'].map((s) => getComputedStyle(document.querySelector(s)).animationName)
  )
  assert.deepEqual([...new Set(names)], ['none'])
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  await fresh()
  const on = await page.evaluate(() => getComputedStyle(document.querySelector('.msg-user')).animationName)
  assert.equal(on, 'up')
})

// ───────────────────────── الشريط الجانبي ─────────────────────────

test('المجموعات: الأسماء والعدد، وتنفتح وتنطوي', async () => {
  await fresh()
  const groups = [
    ['التسويق', '٣', 3, true],
    ['تطبيق المتجر', '٥', 5, false],
    ['التصميم', '٢', 2, false],
    ['مستوردة من ChatGPT', '١٤', 14, false]
  ]
  for (const [name, digits, n, open] of groups) {
    const btn = groupBtn(name)
    assert.equal(await btn.locator('.group-count').evaluate((el) => el.firstChild.textContent), digits)
    assert.equal(await btn.getAttribute('aria-expanded'), String(open))
    const shown = () => btn.evaluate((el) => el.closest('.group').querySelectorAll('.thread-btn').length)
    assert.equal(await shown(), open ? n : 0, `${name}: قبل الضغط`)
    await btn.click()
    assert.equal(await btn.getAttribute('aria-expanded'), String(!open))
    if (!open) await page.waitForFunction(([el, n]) => el.closest('.group').querySelectorAll('.thread-btn').length === n, [await btn.elementHandle(), n])
    assert.equal(await shown(), open ? 0 : n, `${name}: بعد الضغط`)
    if (!open) assert.equal(await btn.getAttribute('aria-controls'), await btn.evaluate((el) => el.closest('.group').querySelector('ul').id))
    await btn.click()
    assert.equal(await btn.getAttribute('aria-expanded'), String(open))
  }
})

test('المجموعة المفتوحة تبقى مفتوحة بعد إعادة التشغيل', async () => {
  await fresh()
  await groupBtn('التصميم').click()
  await page.reload()
  await page.waitForSelector('.thread')
  assert.equal(await groupBtn('التصميم').getAttribute('aria-expanded'), 'true')
  assert.equal(await page.locator('.header-title').textContent(), 'صفحة الترحيب')
})

test('فتح محادثة: الرأس يتغير، وتتعلّم المحادثة الحالية، ونقاط الحسابات صحيحة', async () => {
  await fresh()
  const dots = async (name) => threadBtn(name).locator('.dot').evaluateAll((els) => els.map((e) => getComputedStyle(e).backgroundColor))
  assert.deepEqual(await dots('صفحة الترحيب'), [CLAUDE, CHATGPT])
  assert.deepEqual(await dots('خطة الإطلاق'), [CLAUDE, CHATGPT])
  assert.deepEqual(await dots('أفكار منشورات'), [CHATGPT])
  assert.equal(await threadBtn('صفحة الترحيب').getAttribute('aria-current'), 'page')

  await threadBtn('خطة الإطلاق').click()
  await page.waitForFunction(() => document.querySelector('.header-title')?.textContent === 'خطة الإطلاق')
  assert.equal(await threadBtn('خطة الإطلاق').getAttribute('aria-current'), 'page')
  assert.equal(await threadBtn('صفحة الترحيب').getAttribute('aria-current'), null)
  assert.equal(await page.locator('.msg-user').count(), 1)
  assert.equal(await page.locator('.reply').count(), 2)
  assert.equal(await page.locator('.badge').count(), 1)

  await groupBtn('تطبيق المتجر').click()
  await threadBtn('سلة المشتريات').click()
  await page.waitForFunction(() => document.querySelector('.header-title')?.textContent === 'سلة المشتريات')
  assert.equal(await page.locator('.empty').count(), 1)
})

test('محتوى «صفحة الترحيب» مطابق للتصميم', async () => {
  await fresh()
  const metas = await page.locator('.reply-meta').evaluateAll((els) => els.map((e) => e.childNodes[1].textContent))
  assert.deepEqual(metas, ['Claude · العمل', 'ChatGPT · شخصي', 'ChatGPT · شخصي'])
  assert.equal(await page.locator('.reply').nth(1).locator('.badge').textContent(), 'تلقائي')
  assert.equal(await page.locator('.switch-text').textContent(), 'تابعت على ChatGPT · شخصي — السياق كامل')
  const mentions = await page
    .locator('.msg-user')
    .first()
    .locator('bdi')
    .evaluateAll((els) => els.map((e) => [e.textContent, e.dir, getComputedStyle(e).color]))
  assert.deepEqual(mentions, [
    ['@Claude', 'ltr', CLAUDE],
    ['@ChatGPT', 'ltr', CHATGPT]
  ])
})

test('الحسابات: الاسم والاستهلاك والاختصار والحلقتان', async () => {
  await fresh({ settle: true })
  const rows = await page.locator('.account-btn').evaluateAll((els) =>
    els.map((e) => ({
      name: e.querySelector('.account-name').textContent,
      usage: e.querySelector('.account-usage').textContent,
      key: e.querySelector('.account-key').textContent,
      rings: [...e.querySelectorAll('.ring')].map((c) => c.getAttribute('stroke-dasharray')),
      ringsDone: [...e.querySelectorAll('.ring')].every((c) => c.getAnimations().length === 0),
      inner: e.querySelectorAll('.ring')[1].getAttribute('stroke-opacity'),
      track: getComputedStyle(e.querySelector('circle')).stroke
    }))
  )
  assert.deepEqual(
    rows.map((r) => [r.name, r.usage, r.key, r.rings]),
    [
      ['Claude · العمل', 'اليوم ٤٢٪ · الأسبوع ٦٨٪', 'Ctrl+1', ['68 100', '42 100']],
      ['ChatGPT · شخصي', 'اليوم ١٨٪ · الأسبوع ٣٥٪', 'Ctrl+2', ['35 100', '18 100']],
      ['Claude · شخصي', 'اليوم ٦٪ · الأسبوع ٢٢٪', 'Ctrl+3', ['22 100', '6 100']]
    ]
  )
  for (const r of rows) {
    assert.ok(r.ringsDone, 'الحلقات خلصت امتلاءها')
    assert.equal(r.inner, '0.6')
    assert.equal(r.track, 'rgb(35, 39, 49)')
  }
})

test('اختيار الحساب بالضغط يغيّر الحساب الذي يرد، ويبقى بعد إعادة التحميل', async () => {
  await fresh()
  const accounts = page.locator('.account-btn')
  const pressed = () => accounts.evaluateAll((els) => els.map((e) => e.getAttribute('aria-pressed')))
  assert.deepEqual(await pressed(), ['false', 'true', 'false'])
  await accounts.nth(0).click()
  assert.deepEqual(await pressed(), ['true', 'false', 'false'])
  assert.ok((await activeChip()).endsWith('Claude · العمل'))
  await accounts.nth(2).click()
  assert.deepEqual(await pressed(), ['false', 'false', 'true'])
  assert.ok((await activeChip()).endsWith('Claude · شخصي'))
  await page.waitForTimeout(200)
  await page.reload()
  await page.waitForSelector('.thread')
  assert.deepEqual(await pressed(), ['false', 'false', 'true'])
})

test('Ctrl+1/2/3 من الكيبورد يبدّل الحساب، حتى والكتابة شغالة، وبدون ما يكتب شيء', async () => {
  await fresh()
  await textarea().click()
  await page.keyboard.type('abc')
  await page.keyboard.press('Control+1')
  assert.ok((await activeChip()).endsWith('Claude · العمل'))
  await page.keyboard.press('Control+3')
  assert.ok((await activeChip()).endsWith('Claude · شخصي'))
  await page.keyboard.press('Control+2')
  assert.ok((await activeChip()).endsWith('ChatGPT · شخصي'))
  await page.keyboard.press('Control+4') // ما فيه حساب رابع
  await page.keyboard.press('Control+Shift+1') // مع Shift ما يحسب
  assert.ok((await activeChip()).endsWith('ChatGPT · شخصي'))
  assert.equal(await textarea().inputValue(), 'abc')
  await page.locator('.header-title').click() // والتركيز برا مربع الكتابة
  await page.keyboard.press('Control+1')
  assert.ok((await activeChip()).endsWith('Claude · العمل'))
})

// ───────────────────────── الرأس ─────────────────────────

test('مفتاح «محادثة | فريق» وزر «الفريق»', async () => {
  await fresh()
  const chat = page.getByRole('button', { name: 'محادثة', exact: true })
  const duo = page.getByRole('button', { name: 'فريق', exact: true })
  const chip = page.locator('.chips').getByRole('button', { name: 'الفريق' })
  assert.equal(await chat.getAttribute('aria-pressed'), 'true')
  assert.equal(await textarea().getAttribute('placeholder'), 'اكتب، أو اذكر حسابًا بـ @')
  await duo.click()
  assert.equal(await duo.getAttribute('aria-pressed'), 'true')
  assert.equal(await chat.getAttribute('aria-pressed'), 'false')
  assert.equal(await chip.getAttribute('aria-pressed'), 'true')
  assert.equal(await textarea().getAttribute('placeholder'), 'رسالة للفريق…')
  assert.equal(await activeChip(), 'الوكلاء: الكاتبثمالمراجع')
  await chat.click()
  assert.equal(await chat.getAttribute('aria-pressed'), 'true')
  await chip.click()
  assert.equal(await duo.getAttribute('aria-pressed'), 'true')
  const legend = await page.locator('.legend-item').evaluateAll((els) =>
    els.map((e) => [e.textContent, getComputedStyle(e.querySelector('.dot')).backgroundColor])
  )
  assert.deepEqual(legend, [
    ['Claude', CLAUDE],
    ['ChatGPT', CHATGPT]
  ])
  await chat.click()
})

// ───────────────────────── مربع الكتابة ─────────────────────────

test('أزرار @Claude و@ChatGPT تكتب الاسم مكان المؤشر', async () => {
  await fresh()
  const claude = page.getByRole('button', { name: '@Claude' })
  const gpt = page.getByRole('button', { name: '@ChatGPT' })
  await claude.click()
  assert.equal(await textarea().inputValue(), '@Claude ')
  await page.waitForFunction(() => document.activeElement?.id === 'message')
  await gpt.click()
  assert.equal(await textarea().inputValue(), '@Claude @ChatGPT ')

  await textarea().fill('أهلا يا صديقي')
  await textarea().evaluate((el) => el.setSelectionRange(4, 4))
  await claude.click()
  assert.equal(await textarea().inputValue(), 'أهلا @Claude يا صديقي')
  await page.waitForTimeout(50)
  assert.equal(await textarea().evaluate((el) => el.selectionStart), 12)
})

test('الإرسال بالزر وبـ Enter (ومعه Ctrl بعد)، وShift+Enter سطر جديد، والفاضي ما يرسل', async () => {
  await fresh()
  const start = await userBubbles().count()

  await textarea().click()
  await page.keyboard.type('سطر أول')
  await page.keyboard.press('Shift+Enter')
  await page.keyboard.type('سطر ثاني')
  assert.equal(await textarea().inputValue(), 'سطر أول\nسطر ثاني')
  assert.equal(await userBubbles().count(), start, 'Shift+Enter ما يرسل')

  await page.keyboard.press('Enter')
  await bubbleCount(start + 1)
  assert.equal(await lastBubble().innerText(), 'سطر أول\nسطر ثاني')
  await page.waitForFunction(() => document.querySelector('#message').value === '')
  assert.equal(await page.evaluate(() => document.activeElement?.id), 'message')
  await waitIdle(page)

  await textarea().fill('مرحبا @Claude')
  await send()
  await bubbleCount(start + 2)
  assert.equal(await lastBubble().innerText(), 'مرحبا @Claude')
  assert.equal(await lastBubble().locator('bdi').evaluate((e) => getComputedStyle(e).color), CLAUDE)
  await waitIdle(page)

  await textarea().fill('   \n  ')
  await send()
  await page.keyboard.press('Control+Enter')
  await page.waitForTimeout(300)
  assert.equal(await userBubbles().count(), start + 2, 'المسافات وحدها ما ترسل')
})

test('مربع الكتابة يكبر مع الأسطر حتى 192px ثم يمرّر، ويرجع بعد الإرسال', async () => {
  await fresh()
  const height = () => textarea().evaluate((el) => el.getBoundingClientRect().height)
  assert.equal(await height(), 32)
  await textarea().fill('١\n٢')
  assert.equal(await height(), 56)
  await textarea().fill(Array.from({ length: 12 }, (_, i) => `سطر ${i + 1}`).join('\n'))
  assert.equal(await height(), 192)
  assert.ok(await textarea().evaluate((el) => el.scrollHeight > el.clientHeight))
  await send()
  await page.waitForFunction(() => document.querySelector('#message').getBoundingClientRect().height === 32)
  await waitIdle(page)
})

test('سطر «تابعت على …» يظهر فقط عند تبديل الحساب', async () => {
  await fresh()
  const lines = page.locator('.switch-line')
  const start = await lines.count()
  const bubbles = await userBubbles().count()

  await textarea().fill('نفس الحساب')
  await send()
  await bubbleCount(bubbles + 1)
  await waitIdle(page)
  assert.equal(await lines.count(), start, 'نفس الحساب: ما فيه سطر جديد')

  await page.keyboard.press('Control+1')
  await textarea().fill('حساب ثاني')
  await send()
  await bubbleCount(bubbles + 2)
  await waitIdle(page)
  assert.equal(await lines.count(), start + 1)
  assert.equal(await lines.last().locator('.switch-text').textContent(), 'تابعت على Claude · العمل — السياق كامل')
  const order = await page.locator('.thread > *').evaluateAll((els) => els.slice(-3).map((e) => e.className.split(' ')[0]))
  assert.deepEqual(order, ['switch-line', 'mine', 'reply'])

  await textarea().fill('ونفسه مرة ثانية')
  await send()
  await bubbleCount(bubbles + 3)
  await waitIdle(page)
  assert.equal(await lines.count(), start + 1)
})

test('النص يُعرض كنص فقط (ما ينفذ HTML) حتى في رد الذكاء، والكلمة الطويلة ما تطلع عن الفقاعة', async () => {
  await fresh()
  const bubbles = await userBubbles().count()
  await textarea().fill('<img src=x onerror="window.__hacked=1"><b>عريض</b>')
  await send()
  await bubbleCount(bubbles + 1)
  await waitIdle(page)
  assert.equal(await lastBubble().innerText(), '<img src=x onerror="window.__hacked=1"><b>عريض</b>')
  // الخادم الوهمي يعيد النص نفسه في رده: لازم ما يتحول لـ HTML.
  assert.equal(await page.locator('.thread img, .thread b').count(), 0)
  assert.equal(await page.evaluate(() => window.__hacked), undefined)

  await textarea().fill('ا'.repeat(400) + 'x'.repeat(400))
  await send()
  await bubbleCount(bubbles + 2)
  await waitIdle(page)
  const fit = await page.evaluate(() => {
    const thread = document.querySelector('.thread').getBoundingClientRect()
    const inside = (el) => {
      const b = el.getBoundingClientRect()
      return b.left >= thread.left - 0.5 && b.right <= thread.right + 0.5
    }
    const pane = document.querySelector('.pane')
    return {
      bubble: inside([...document.querySelectorAll('.msg-user')].pop()),
      reply: inside([...document.querySelectorAll('.reply')].pop()),
      noScrollX: pane.scrollWidth <= pane.clientWidth
    }
  })
  assert.deepEqual(fit, { bubble: true, reply: true, noScrollX: true })
})

test('المحادثة تنزل لآخر رسالة تلقائيًا', async () => {
  await fresh()
  for (let i = 1; i <= 8; i++) {
    await textarea().fill(`رسالة رقم ${i}`)
    await page.keyboard.press('Control+Enter')
    await waitIdle(page)
  }
  await page.waitForTimeout(150)
  const gap = await page.locator('.pane').evaluate((el) => el.scrollHeight - el.clientHeight - el.scrollTop)
  assert.ok(gap <= 1, `باقي ${gap}px تحت`)
  assert.equal(await lastBubble().innerText(), 'رسالة رقم 8')
})

// ───────────────────────── محادثة جديدة ─────────────────────────

test('«محادثة جديدة»: تطلع فاضية في «الأخيرة»، وتاخذ عنوانها من أول رسالة، وتنتقل وتتثبت', async () => {
  await fresh()
  const newChat = page.locator('.new-chat')
  const count = (g) => groupBtn(g).locator('.group-count').evaluate((el) => el.firstChild.textContent)
  const recent = page.locator('section[aria-labelledby="recent-label"]')
  const menu = page.getByRole('menu')
  const item = (name) => menu.getByRole('menuitem', { name, exact: true })
  assert.equal(await recent.locator('.list-empty').count(), 1)

  await page.getByRole('button', { name: 'فريق', exact: true }).click()
  await newChat.click()
  assert.equal(await page.getByRole('button', { name: 'محادثة', exact: true }).getAttribute('aria-pressed'), 'true')
  assert.equal(await page.locator('.header-title').textContent(), 'محادثة جديدة')
  assert.equal(await count('التسويق'), '٣', 'ما تنحط في المجموعة المفتوحة')
  assert.equal(await recent.locator('.thread-btn').count(), 1)
  assert.equal(await page.locator('.empty').count(), 1)
  assert.equal(await page.locator('.title-actions').count(), 0, 'محادثة فاضية: ما فيه إعادة تسمية أو حذف')
  assert.equal(await recent.locator('.thread-btn[aria-current="page"] .thread-title').textContent(), 'محادثة جديدة')
  await page.waitForFunction(() => document.activeElement?.id === 'message', null, { timeout: 5000 })

  await newChat.click() // الفاضية ما تتكرر
  assert.equal(await recent.locator('.thread-btn').count(), 1)

  await textarea().fill('خطة تسعير للباقة السنوية والشهرية مع مقارنة واضحة بينهم\nتفاصيل إضافية')
  await send()
  const title = 'خطة تسعير للباقة السنوية والشهرية مع مقا…'
  await page.waitForFunction((t) => document.querySelector('.header-title')?.textContent === t, title)
  await page.waitForFunction((t) => document.querySelector('.thread-btn[aria-current="page"] .thread-title')?.textContent === t, title)
  await waitIdle(page)
  assert.equal(await page.locator('.empty').count(), 0)
  await page.waitForFunction(() => document.querySelectorAll('.thread-btn[aria-current="page"] .dot').length === 1)
  assert.equal(await page.locator('.thread-btn[aria-current="page"] .dot').evaluate((e) => getComputedStyle(e).backgroundColor), CHATGPT)

  // نقلها لمجموعة من الضغط اليمين، والقائمة تمشي بالأسهم.
  await recent.locator('.thread-btn').first().click({ button: 'right' })
  await menu.waitFor()
  assert.equal(await page.evaluate(() => document.activeElement?.textContent), 'تثبيت فوق')
  await page.keyboard.press('ArrowDown')
  assert.equal(await page.evaluate(() => document.activeElement?.textContent), 'نقل إلى…')
  await page.keyboard.press('Enter')
  await item('تطبيق المتجر').click()
  await page.waitForFunction(() => document.querySelector('section[aria-labelledby="recent-label"] .list-empty'))
  assert.equal(await count('تطبيق المتجر'), '٦')
  assert.equal(await groupBtn('تطبيق المتجر').getAttribute('aria-expanded'), 'true')
  assert.equal(await page.locator('#group-' + ID.store + ' .thread-btn[aria-current="page"] .thread-title').textContent(), title)

  // تثبيت من زر الخيارات، وإلغاؤه من قسم المثبتة.
  const row = page.locator('#group-' + ID.store + ' .thread-row', { hasText: 'صفحة الدفع' })
  await row.hover()
  await row.getByRole('button', { name: 'خيارات المحادثة' }).click()
  await item('تثبيت فوق').click()
  const pinned = page.locator('section[aria-labelledby="pinned-label"]')
  await pinned.waitFor()
  assert.deepEqual(await pinned.locator('.thread-title').allTextContents(), ['صفحة الدفع'])
  await pinned.locator('.thread-btn').click({ button: 'right' })
  await item('إلغاء التثبيت').click()
  await pinned.waitFor({ state: 'detached' })

  // Esc يقفل القائمة ويرجع التركيز لزرها.
  await row.hover()
  const more = row.getByRole('button', { name: 'خيارات المحادثة' })
  await more.click()
  await page.keyboard.press('Escape')
  await menu.waitFor({ state: 'detached' })
  await page.waitForFunction(() => document.activeElement?.getAttribute('aria-label') === 'خيارات المحادثة')

  // محادثة جديدة داخل مجموعة من خياراتها.
  await groupBtn('تطبيق المتجر').click({ button: 'right' })
  await item('محادثة جديدة هنا').click()
  await page.waitForFunction(() => document.querySelector('.header-title')?.textContent === 'محادثة جديدة')
  assert.equal(await count('تطبيق المتجر'), '٧')
  assert.equal(await recent.locator('.thread-btn').count(), 0)
})

test('سحب محادثة وإسقاطها على مجموعة ينقلها', async () => {
  const source = page.locator('#group-' + ID.store + ' .thread-row', { hasText: 'صفحة الدفع' })
  await drag(page, source, page.locator('section[aria-labelledby="recent-label"]'))
  await page.waitForFunction(() => [...document.querySelectorAll('section[aria-labelledby="recent-label"] .thread-title')].some((e) => e.textContent === 'صفحة الدفع'))
  await drag(page, page.locator('section[aria-labelledby="recent-label"] .thread-row').first(), page.locator('.group-btn', { hasText: 'تطبيق المتجر' }))
  await page.waitForFunction(() => document.querySelector('section[aria-labelledby="recent-label"] .list-empty'))
  assert.equal(await page.locator('.group-btn', { hasText: 'تطبيق المتجر' }).locator('.group-count').evaluate((el) => el.firstChild.textContent), '٧')
})

test('المحادثة الجديدة الفاضية تنحذف عند إعادة التشغيل، والمحادثات المسمّاة تبقى', async () => {
  const before = await page.evaluate((id) => window.jisr.threads.list(id, 0, 50), ID.store)
  assert.equal(before.filter((t) => t.title === 'محادثة جديدة').length, 1)
  mainProblems.push(...mainErrors(j.mainLog))
  await j.close({ keep: true })
  const again = await startJisr({ dir: base, mock })
  try {
    const after = await again.page.evaluate((id) => window.jisr.threads.list(id, 0, 50), ID.store)
    assert.equal(after.filter((t) => t.title === 'محادثة جديدة').length, 0)
    assert.equal(after.length, 6)
    assert.deepEqual(again.problems, [])
    mainProblems.push(...mainErrors(again.mainLog))
  } finally {
    await again.close({ keep: true })
  }
  // تشغيل ثالث يكمل عليه الاختبار الأخير.
  const earlier = problems
  j = await startJisr({ dir: base, mock })
  ;({ app, page } = j)
  j.problems.unshift(...earlier)
  problems = j.problems
})

// ───────────────────────── في الأخير ─────────────────────────

test('ما صار أي خطأ أو تحذير في الواجهة ولا في العملية الرئيسية طول الاختبار', () => {
  assert.deepEqual(problems, [])
  assert.deepEqual([...mainProblems, ...mainErrors(j.mainLog)], [])
})
