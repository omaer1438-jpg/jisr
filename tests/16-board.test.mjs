// الصبورة: رد فيه أكثر من شاشة ينفتح على مساحة داكنة، كل شاشة بطاقة حية،
// تقرّب وتبعّد وتسحب، تغيّر مقاس البطاقة، تأشّر على جزء منها، وكل شيء ينحفظ. الخادم الوهمي مكان الحسابات.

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

const board = () => page.locator('.board-side')
const card = (key) => page.locator(`.board-card[data-key="${key}"]`)
const frame = (key) => page.frameLocator(`.board-card[data-key="${key}"] iframe`)
const box = async (key) => card(key).boundingBox()
const pct = async () => Number((await page.locator('.board-pct').innerText()).replace(/[٠-٩]/g, (d) => '٠١٢٣٤٥٦٧٨٩'.indexOf(d)).replace(/\D/g, ''))
const near = (a, b, tol = 2) => Math.abs(a - b) <= tol
/** ضغطة ماوس حقيقية على عنصر داخل بطاقة مصغّرة: مكانه داخل التصميم × التقريب + مكان البطاقة. */
const clickIn = async (key, selector) => {
  const ib = await page.locator(`.board-card[data-key="${key}"] iframe`).boundingBox()
  const r = await frame(key).locator(selector).evaluate((el) => {
    const b = el.getBoundingClientRect()
    return { x: b.x + Math.min(20, b.width / 2), y: b.y + b.height / 2, w: innerWidth }
  })
  const z = ib.width / r.w
  await page.mouse.click(ib.x + r.x * z, ib.y + r.y * z)
}

test('رد فيه أكثر من شاشة: الصبورة تنفتح لحالها، وكل شاشة بطاقة حية', async () => {
  await sendMessage(page, '[designs:الرئيسية|الإعدادات] سو لي تطبيق بشاشتين')
  await waitIdle(page)
  await board().waitFor()
  assert.equal(await page.locator('.canvas').count(), 0, 'الشاشة الجانبية ما تنفتح مع الصبورة')
  assert.deepEqual(await page.locator('.board-label strong').allTextContents(), ['الرئيسية', 'الإعدادات'])
  await frame('الرئيسية').locator('#s0').waitFor()
  assert.equal(await frame('الإعدادات').locator('#s1').textContent(), 'الإعدادات')
  const [a, b] = [await box('الرئيسية'), await box('الإعدادات')]
  // نص الشاشة أطول من عرضها: تحت بعض أكبر.
  assert.ok(near(a.x, b.x) && a.y + a.height < b.y && a.width > 400, JSON.stringify([a, b]))
  // كله ظاهر في الشاشة أول ما تنفتح.
  const vp = await page.evaluate(() => ({ width: innerWidth, height: innerHeight }))
  const side = await board().boundingBox()
  for (const r of [a, b]) assert.ok(r.x >= side.x && r.y >= side.y && r.x + r.width <= side.x + side.width && r.y + r.height <= vp.height, JSON.stringify([r, side]))
  // نص الشاشة جنب المحادثة، ومربع الكتابة ظاهر معها.
  assert.ok(side.x === 0 && side.width > vp.width * 0.4 && side.width < vp.width * 0.55, JSON.stringify(side))
  const composer = await page.locator('.composer').boundingBox()
  assert.ok(composer.x >= side.width && composer.width > 300, JSON.stringify(composer))
  assert.match(await page.locator('.board-name').innerText(), /الصبورة[\s\S]*٢ تصميم/)
  // الحسابات تعرف إن الشاشات تنعرض جنب بعض.
  assert.match(lastChat(mock, 'anthropic').system, /its own distinct <title>[\s\S]*zoomable board/)
  assert.deepEqual(await contrastFailures(page), [])
  if (process.env.JISR_SHOT) {
    await sleep(700)
    await page.screenshot({ path: process.env.JISR_SHOT })
  }
})

test('فتح تصميم على الجنب والصبورة مفتوحة: وحدة مكان الثانية، والمحادثة تبقى ظاهرة', async () => {
  await page.locator('.design-card button').first().click()
  await page.locator('.canvas').waitFor()
  assert.equal(await board().count(), 0)
  assert.ok((await page.locator('.composer').boundingBox()).width > 300)
  await page.locator('.canvas').getByRole('button', { name: 'الصبورة' }).click()
  await board().waitFor()
  assert.equal(await page.locator('.canvas').count(), 0)
})

test('تقريب وتبعيد بالأزرار والعجلة، وسحب الصبورة والبطاقة، ومقاس الجوال، وكله ينحفظ', async () => {
  const z0 = await pct()
  await page.getByRole('button', { name: 'قرّب' }).click()
  assert.ok((await pct()) > z0)
  await page.getByRole('button', { name: 'بعّد' }).click()
  assert.equal(await pct(), z0)

  // العجلة على مكان فاضي تقرّب عند الماوس.
  const vp = await page.evaluate(() => ({ w: innerWidth, h: innerHeight }))
  await page.mouse.move(40, vp.h - 40)
  await page.mouse.wheel(0, -240)
  await page.waitForFunction((z) => Number(document.querySelector('.board-pct').textContent.replace(/[٠-٩]/g, (d) => '٠١٢٣٤٥٦٧٨٩'.indexOf(d)).replace(/\D/g, '')) > z, z0)
  await page.getByRole('button', { name: 'اعرض الكل' }).click()
  assert.equal(await pct(), z0)

  // سحب المساحة الفاضية يحرك كل شيء.
  const before = await box('الرئيسية')
  await page.mouse.move(40, vp.h - 40)
  await page.mouse.down()
  await page.mouse.move(140, vp.h - 10, { steps: 5 })
  await page.mouse.up()
  const moved = await box('الرئيسية')
  assert.ok(near(moved.x, before.x + 100) && near(moved.y, before.y + 30), JSON.stringify([before, moved]))

  // سحب رأس البطاقة يحركها هي بس.
  const other = await box('الرئيسية')
  const head = page.locator('.board-label', { hasText: 'الإعدادات' }).locator('strong')
  const h = await head.boundingBox()
  await page.mouse.move(h.x + 10, h.y + h.height / 2)
  await page.mouse.down()
  await page.mouse.move(h.x - 110, h.y + h.height / 2 + 40, { steps: 6 })
  await page.mouse.up()
  const s1 = await box('الإعدادات')
  assert.deepEqual(await box('الرئيسية'), other)

  // مقاس جوال.
  await page.getByRole('button', { name: 'مقاس جوال: الإعدادات' }).click()
  assert.equal(await page.getByRole('button', { name: 'مقاس جوال: الإعدادات' }).getAttribute('aria-pressed'), 'true')
  const mobile = await box('الإعدادات')
  assert.ok(near(mobile.width / mobile.height, 390 / 844, 0.01), JSON.stringify(mobile))
  assert.ok(near(mobile.x, s1.x) && near(mobile.y, s1.y))

  // تقفلها وترجع لها من الشاشة الجانبية: نفس الأماكن والمقاس.
  await page.keyboard.press('Escape')
  await board().waitFor({ state: 'detached' })
  await page.locator('.design-card-main').first().click()
  await page.locator('.canvas').waitFor()
  await page.locator('.canvas').getByRole('button', { name: 'الصبورة' }).click()
  await board().waitFor()
  await page.waitForFunction(() => document.querySelectorAll('.board-card iframe').length === 2)
  await sleep(700) // حركة دخول البطاقات
  const again = await box('الإعدادات')
  assert.ok(near(again.x, mobile.x) && near(again.y, mobile.y) && near(again.width, mobile.width), JSON.stringify([mobile, again]))
  assert.equal(await page.locator('.canvas').count(), 0)

  // على الشاشة كلها، وترجع نص: كل البطاقات ظاهرة في الحالتين.
  await page.getByRole('button', { name: 'كبّر الصبورة' }).click()
  await page.waitForFunction(() => document.querySelector('.board-side').clientWidth === innerWidth)
  await sleep(200)
  await page.locator('.board').press('Escape')
  await page.waitForFunction(() => document.querySelector('.board-side').clientWidth < innerWidth * 0.55)
  await sleep(200)
  const half = await board().boundingBox()
  for (const k of ['الرئيسية', 'الإعدادات']) {
    const r = await box(k)
    assert.ok(r.x >= 0 && r.x + r.width <= half.width, JSON.stringify([k, r, half]))
  }
  // حدها ينسحب، وتكبر معه.
  await page.mouse.move(half.width, 400)
  await page.mouse.down()
  await page.mouse.move(half.width + 80, 400, { steps: 4 })
  await page.mouse.up()
  assert.ok(near((await board().boundingBox()).width, half.width + 80, 4))

  // «كبّر» تقرّب على البطاقة لين تملى الشاشة.
  await page.getByRole('button', { name: 'كبّر الرئيسية' }).click()
  const big = await box('الرئيسية')
  const vp2 = await page.evaluate(() => ({ w: document.querySelector('.board').clientWidth, h: innerHeight }))
  assert.ok(big.width > vp2.w * 0.6 || big.height > vp2.h * 0.6, JSON.stringify(big))
  // «رتّب»: ترجع لترتيبها التلقائي. وعلى الشاشة كلها جنب بعض، الأولى على اليمين.
  // بطاقة صغيرة: أزرارها تطلع لما تمر على اسمها.
  await page.locator('.board-label', { hasText: 'الإعدادات' }).hover()
  await page.getByRole('button', { name: 'مقاس كمبيوتر: الإعدادات' }).click()
  await page.getByRole('button', { name: 'رتّب البطاقات' }).click()
  await sleep(100)
  const [c, d] = [await box('الرئيسية'), await box('الإعدادات')]
  assert.ok(near(c.x, d.x) && c.y < d.y, JSON.stringify([c, d]))
  await page.getByRole('button', { name: 'كبّر الصبورة' }).click()
  await page.waitForFunction(() => document.querySelector('.board-side').clientWidth === innerWidth)
  await sleep(200)
  const [e, f] = [await box('الرئيسية'), await box('الإعدادات')]
  assert.ok(near(e.y, f.y) && e.x > f.x && e.width > c.width, JSON.stringify([e, f]))
  await page.getByRole('button', { name: 'صغّر الصبورة' }).click()
  await page.waitForFunction(() => document.querySelector('.board-side').clientWidth < innerWidth * 0.6)
  await sleep(200)
})

test('«أشّر على جزء» من بطاقة: تكتب طلبك وهي جنبك، والنسخة الجديدة تطلع عليها', async () => {
  await page.getByRole('button', { name: 'أشّر على جزء من الرئيسية' }).click()
  await page.locator('.board-hint').waitFor()
  await page.keyboard.press('Escape')
  await page.locator('.board-hint').waitFor({ state: 'detached' })
  assert.equal(await board().count(), 1, 'Esc أثناء التأشير يلغي التأشير بس')
  await page.getByRole('button', { name: 'أشّر على جزء من الرئيسية' }).click()
  await clickIn('الرئيسية', '#s0')
  await page.locator('.picked').waitFor()
  assert.equal(await board().count(), 1, 'تبقى مفتوحة جنب المحادثة')
  assert.match(await page.locator('.picked').innerText(), /أشّرت على h1#s0 «الرئيسية» في «الرئيسية»/)
  await page.waitForFunction(() => document.activeElement?.id === 'message')

  await sendMessage(page, '[design:الرئيسية] كبّر العنوان')
  await waitIdle(page)
  await board().waitFor()
  assert.match(lastChat(mock, 'anthropic').messages.at(-1).content, /^\[أشير إلى جزء من التصميم «الرئيسية» \(نسخة 1\)\]\nالعنصر: h1#s0/)
  await frame('الرئيسية').locator('#logo').waitFor()
  const versions = page.getByRole('group', { name: 'نسخ الرئيسية' })
  assert.match(await versions.innerText(), /نسخة ٢/)
  await versions.getByRole('button', { name: 'النسخة السابقة' }).click()
  await frame('الرئيسية').locator('#s0').waitFor()
})

test('«قفل الصبورة»: التصاميم الجاية ترجع للشاشة الجانبية، وتغيير المحادثة يقفلها', async () => {
  await page.getByRole('button', { name: 'قفل الصبورة' }).click()
  await board().waitFor({ state: 'detached' })
  await sendMessage(page, '[design:شعار] شعار')
  await waitIdle(page)
  await page.locator('.canvas').waitFor()
  await sleep(300)
  assert.equal(await board().count(), 0)

  await page.locator('.canvas').getByRole('button', { name: 'الصبورة' }).click()
  await board().waitFor()
  assert.equal(await page.locator('.board-card').count(), 3)
  await page.locator('.new-chat').click()
  await sleep(300)
  assert.equal(await board().count(), 0)
  assert.equal(await page.locator('.canvas').count(), 0)
})

test('ما صار أي خطأ', () => {
  assert.deepEqual([j.problems, mainErrors(j.mainLog)], [[], []])
})
