// الشاشة الجانبية للتصاميم، مثل Claude: تنفتح لحالها وهو يكتب، معاينة تتفاعل معها، نسخ،
// الكود، «أشّر على جزء» ينرسل مع رسالتك، والقفل والتكبير وتغيير العرض. الخادم الوهمي مكان الحسابات.

import { after, before, test } from 'node:test'
import assert from 'node:assert/strict'
import { contrastFailures } from './helpers/checks.mjs'
import { ID, lastChat, mainErrors, sendMessage, sleep, startJisr, waitIdle } from './helpers/app.mjs'

let j, page, mock
before(async () => {
  j = await startJisr()
  ;({ page, mock } = j)
  await page.evaluate((id) => window.jisr.settings.set({ activeProfileId: id }), ID.cw)
  await page.reload()
  await page.waitForSelector('.app')
  await page.locator('.new-chat').click()
})
after(async () => {
  await j?.close()
})

const canvas = () => page.locator('.canvas')
const frame = () => page.frameLocator('.canvas iframe')
const version = () => page.locator('.canvas-version').innerText()
const lastPrompt = () => lastChat(mock, 'anthropic').messages.at(-1).content

test('يطلب تصميم: الشاشة تنفتح وهو يكتب والكود يبان، وبعدها معاينة تتفاعل معها', async () => {
  await sendMessage(page, '[slow][design:هوية قهوة] صمم لي هوية مقهى')
  await page.locator('.canvas-live').waitFor()
  assert.equal(await page.getByRole('button', { name: 'الكود', exact: true }).getAttribute('aria-pressed'), 'true')
  assert.match(await page.locator('.canvas-code').innerText(), /^</)
  assert.match(await page.locator('.design-card').innerText(), /يكتب… [٠-٩]+ سطر/)
  // الكود خلص والرد لسا يكمل: المعاينة تجي، وما ننتظر آخر الرد.
  await page.locator('.canvas iframe').waitFor({ timeout: 20_000 })
  await page.getByRole('button', { name: 'إيقاف' }).click()
  await waitIdle(page)
  assert.equal(await page.locator('.canvas-title strong').textContent(), 'هوية قهوة')
  assert.equal(await version(), 'نسخة ١ من ١ · Claude')
  assert.equal(await frame().locator('#logo').textContent(), 'Claude')
  await frame().locator('#b').click()
  assert.equal(await frame().locator('#b').textContent(), 'ضغطت', 'التصميم تفاعلي')
  assert.match(await page.locator('.design-card').innerText(), /هوية قهوة[\s\S]*مفتوح على الجنب/)
  assert.equal(await page.locator('.reply-body pre').count(), 0, 'الكود مطوي تحت البطاقة')
  // الحسابات تعرف إن التصميم ينفتح على الجنب، وتعطي الملف كامل.
  assert.match(lastChat(mock, 'anthropic').system, /live, interactive panel next to the chat[\s\S]*send the whole updated file again with the same <title>/)
  assert.deepEqual(await contrastFailures(page), [])
})

test('تعديل: نسخة جديدة تنفتح لحالها، وتتنقل بين النسخ، وبطاقة كل رد تفتح نسخته', async () => {
  await sendMessage(page, '[design:هوية قهوة] كبّر الشعار')
  await waitIdle(page)
  await page.waitForFunction(() => document.querySelector('.canvas-version')?.textContent.startsWith('نسخة ٢ من ٢'))
  await frame().locator('.tag', { hasText: 'نسخة 2' }).waitFor()
  await page.getByRole('button', { name: 'النسخة السابقة' }).click()
  assert.match(await version(), /^نسخة ١ من ٢/)
  await frame().locator('.tag', { hasText: 'نسخة 1' }).waitFor()
  assert.equal(await page.getByRole('button', { name: 'النسخة السابقة' }).isDisabled(), true)
  // بطاقة الرد الثاني ترجعك للنسخة الأخيرة.
  await page.locator('.design-card-main').last().click()
  await page.waitForFunction(() => document.querySelector('.canvas-version')?.textContent.startsWith('نسخة ٢ من ٢'))
  assert.match(await page.locator('.design-card').first().innerText(), /نسخة ١ · اضغط تفتحه/)
  assert.match(await page.locator('.design-card').last().innerText(), /نسخة ٢ · مفتوح على الجنب/)
})

test('«أشّر على جزء»: تضغط على عنصر في التصميم، وينرسل وصفه مع رسالتك', async () => {
  await page.getByRole('button', { name: 'أشّر على جزء' }).click()
  await page.locator('.canvas-hint').waitFor()
  // Esc يلغي.
  await page.keyboard.press('Escape')
  await page.locator('.canvas-hint').waitFor({ state: 'detached' })
  await page.getByRole('button', { name: 'أشّر على جزء' }).click()
  await frame().locator('#logo').click()
  await page.locator('.picked').waitFor()
  assert.match(await page.locator('.picked').innerText(), /أشّرت على h1#logo «Claude» في «هوية قهوة»/)
  assert.equal(await page.locator('#message').getAttribute('placeholder'), 'وش تبي تغيّر في هذا الجزء؟')
  assert.equal(await frame().locator('#b').textContent(), 'اضغط', 'الضغطة للتأشير، ما وصلت للتصميم')
  await sendMessage(page, 'خله أزرق')
  await waitIdle(page)
  const sent = lastPrompt()
  assert.match(sent, /^\[أشير إلى جزء من التصميم «هوية قهوة» \(نسخة 2\)\]\nالعنصر: h1#logo\nنصه: Claude\n```html\n<h1 id="logo" class="brand main">Claude<\/h1>\n```\n\nخله أزرق$/)
  assert.equal(await page.locator('.picked').count(), 0, 'انرسل مرة وحدة')
  // في المحادثة: سطر صغير بدل الكود.
  const bubble = page.locator('.msg-user').last()
  assert.match(await bubble.locator('.msg-picked').innerText(), /أشّرت على h1#logo «Claude» في «هوية قهوة» · نسخة ٢/)
  assert.ok(!(await bubble.innerText()).includes('```'))
  assert.match(await bubble.innerText(), /خله أزرق$/)
  // وتقدر تشيله قبل الإرسال.
  await page.getByRole('button', { name: 'أشّر على جزء' }).click()
  await frame().locator('.tag').click()
  await page.getByRole('button', { name: 'شيل الجزء المختار' }).click()
  assert.equal(await page.locator('.picked').count(), 0)
})

test('الكود، النسخ، التكبير، وتغيير العرض ينحفظ', async () => {
  await canvas().getByRole('button', { name: 'الكود', exact: true }).click()
  assert.match(await page.locator('.canvas-code').innerText(), /<title>هوية قهوة<\/title>/)
  await canvas().getByRole('button', { name: 'المعاينة' }).click()
  await page.locator('.canvas iframe').waitFor()
  await page.getByRole('button', { name: 'كبّر الشاشة' }).click()
  const wide = await canvas().boundingBox()
  assert.ok(wide.width >= 1000, `${wide.width}`)
  await page.getByRole('button', { name: 'صغّر الشاشة' }).click()
  const before = (await canvas().boundingBox()).width
  const grip = await page.locator('.canvas-grip').boundingBox()
  await page.mouse.move(grip.x + grip.width / 2, grip.y + 200)
  await page.mouse.down()
  await page.mouse.move(grip.x - 80, grip.y + 200, { steps: 4 })
  await page.mouse.up()
  const after = (await canvas().boundingBox()).width
  assert.ok(Math.abs(before - after - 80) < 6, `${before} → ${after}`)
  assert.equal(Number(await page.evaluate(() => localStorage.getItem('jisr.canvasWidth'))), Math.round(after))
  if (process.env.JISR_SHOT) await page.screenshot({ path: process.env.JISR_SHOT })
  assert.deepEqual(await contrastFailures(page), [])
})

test('تقفلها وهو يكتب: ما ترجع تنفتح لنفس الرد، والرد الجاي يفتحها', async () => {
  await sendMessage(page, '[slow][design:ملصق] ملصق')
  await page.locator('.canvas-live').waitFor()
  await page.getByRole('button', { name: 'قفل الشاشة' }).click()
  await sleep(1500)
  assert.equal(await canvas().count(), 0)
  await page.getByRole('button', { name: 'إيقاف' }).click()
  await waitIdle(page)
  assert.equal(await canvas().count(), 0)
  await sendMessage(page, '[design:ملصق] غيّر الخلفية')
  await waitIdle(page)
  await page.waitForFunction(() => document.querySelector('.canvas-title strong')?.textContent === 'ملصق')
  // تصاميم ثانية من نفس المحادثة في القائمة.
  await page.getByRole('combobox', { name: 'تصميم ثاني من نفس المحادثة' }).selectOption({ label: 'هوية قهوة' })
  await page.waitForFunction(() => document.querySelector('.canvas-title strong')?.textContent === 'هوية قهوة')
})

test('محادثة ثانية تقفل الشاشة، والمعاينة مطفية: كود عادي بدون شاشة', async () => {
  await page.locator('.new-chat').click()
  await page.waitForFunction(() => !document.querySelector('.canvas'))
  await page.evaluate(() => window.jisr.extras.set('preview', false))
  await page.reload()
  await page.waitForSelector('.app')
  await sendMessage(page, '[design:بدون] صفحة')
  await waitIdle(page)
  await sleep(500)
  assert.equal(await canvas().count(), 0)
  assert.equal(await page.locator('.design-card').count(), 0)
  assert.equal(await page.locator('.reply-body pre').count(), 1)
  await page.evaluate(() => window.jisr.extras.set('preview', true))
})

test('ما صار أي خطأ', () => {
  assert.deepEqual([j.problems, mainErrors(j.mainLog)], [[], []])
})
