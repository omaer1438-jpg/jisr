// خانة النموذج والجهد في مربع الكتابة: لحساب واحد وللوكيلين، ومع حسابات مفاتيح API.

import { after, before, test } from 'node:test'
import assert from 'node:assert/strict'
import { ID, mainErrors, sendMessage, startJisr, until, waitIdle } from './helpers/app.mjs'
import { contrastFailures } from './helpers/checks.mjs'

let j
let page

before(async () => {
  j = await startJisr()
  page = j.page
})

after(async () => {
  await j?.close()
})

const button = (n = 0) => page.locator('.model-btn').nth(n)
const menu = () => page.locator('.model-menu')
const say = async (text) => {
  await sendMessage(page, text)
  await waitIdle(page)
}

test('قائمة قديمة بدون مستويات: تتحدث لحالها أول ما تفتحها، والاختيار يوصل للطلب', async () => {
  await page.locator('.account-btn', { hasText: 'Claude · العمل' }).click()
  await button().click()
  await menu().waitFor()
  await menu().getByRole('button', { name: 'Claude Opus 5.5', exact: true }).click()
  await menu().locator('.effort-item').first().waitFor()
  assert.deepEqual(await menu().locator('.effort-item').allTextContents(), ['تلقائي', 'خفيف', 'متوسط', 'عالي', 'أقصى'])
  await menu().getByRole('button', { name: 'أقصى', exact: true }).click()
  await page.waitForFunction(() => document.querySelector('.model-btn').textContent === 'Claude Opus 5.5أقصى')
  assert.deepEqual(await contrastFailures(page), [])
  const fits = await menu().evaluate((el) => {
    const r = el.getBoundingClientRect()
    return r.left >= 0 && r.top >= 0 && r.right <= innerWidth && r.bottom <= innerHeight
  })
  assert.ok(fits)
  await page.keyboard.press('Escape')
  await menu().waitFor({ state: 'detached' })
  await say('سؤال بجهد أقصى')
  const { body } = j.mock.chats().at(-1)
  assert.deepEqual([body.model, body.output_config], ['claude-opus-5-5', { effort: 'max' }])
})

test('نموذج ما يدعم الجهد: الأزرار تختفي وما ينرسل، ويرجع اختيارك مع النموذج الأول', async () => {
  await button().click()
  await menu().getByRole('button', { name: 'Claude Haiku 5.5', exact: true }).click()
  await menu().locator('.effort-item').first().waitFor({ state: 'detached' })
  await page.locator('.sidebar-top').click()
  await menu().waitFor({ state: 'detached' })
  await say('بدون جهد')
  const { body } = j.mock.chats().at(-1)
  assert.deepEqual([body.model, body.output_config], ['claude-haiku-5-5', undefined])
  await button().click()
  await menu().getByRole('button', { name: 'Claude Opus 5.5', exact: true }).click()
  await menu().locator('.effort-item[aria-pressed="true"]', { hasText: 'أقصى' }).waitFor()
  await page.keyboard.press('Escape')
})

test('الفريق: كل وكيل له نموذج وجهد، ونموذج الحساب نفسه ما يتغير', async () => {
  await page.evaluate(({ a, b }) => window.jisr.settings.set({ duoA: a, duoB: b, team: [] }), { a: ID.cw, b: ID.gpt })
  await page.reload()
  await page.locator('.chips').getByRole('button', { name: 'الفريق', exact: true }).click()
  await page.locator('.agents').waitFor()
  assert.equal(await page.locator('.model-btn').count(), 0, 'النموذج من لوحة الوكلاء')
  const before = await page.evaluate((id) => window.jisr.profiles.list().then((l) => l.find((p) => p.id === id).model), ID.gpt)
  await page.getByRole('button', { name: 'إعدادات المراجع' }).click()
  await page.evaluate((id) => window.jisr.profiles.refreshModels(id), ID.gpt)
  await until(page, async () => !!document.querySelector('[aria-label="نموذج المراجع"] option[value="gpt-5.5"]'))
  await page.getByLabel('نموذج المراجع').selectOption('gpt-5.5')
  await page.getByLabel('جهد المراجع').selectOption('low')
  await page.waitForFunction(() => /gpt-5\.5 · خفيف/.test(document.querySelectorAll('.agent-lines')[1].textContent))
  assert.deepEqual(await contrastFailures(page), [])
  if (process.env.JISR_SHOT) await page.screenshot({ path: process.env.JISR_SHOT })
  await page.locator('#message').fill('اكتبوا لي جملة')
  await page.getByRole('button', { name: 'إرسال' }).click()
  await waitIdle(page)
  const gpt = j.mock.chats().findLast((c) => c.provider === 'openai').body
  assert.equal(gpt.model, 'gpt-5.5')
  assert.equal(gpt.reasoning_effort ?? gpt.reasoning?.effort, 'low')
  const p = await page.evaluate((id) => window.jisr.profiles.list().then((l) => l.find((p) => p.id === id)), ID.gpt)
  assert.deepEqual([p.model, p.effort], [before, null])
})

test('ما صار أي خطأ', () => {
  assert.deepEqual([j.problems, mainErrors(j.mainLog)], [[], []])
})
