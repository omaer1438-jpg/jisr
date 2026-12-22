// زر «إضافة حساب» في الشاشة الرئيسية: الأربعة قدامك، والاسم جاهز. كله على برامج وخوادم وهمية.

import { after, before, test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { contrastFailures } from './helpers/checks.mjs'
import { mainErrors, root, sleep, startJisr } from './helpers/app.mjs'

const fake = mkdtempSync(join(tmpdir(), 'jisr-fake-claude-'))
let j, page
before(async () => {
  j = await startJisr({ claude: join(root, 'tests/helpers/fake-claude.mjs'), fake })
  page = j.page
})
after(async () => {
  await j?.close()
  await sleep(300)
  rmSync(fake, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 })
})

const box = () => page.locator('.modal')
const open = () => page.getByRole('region', { name: 'الحسابات' }).getByRole('button', { name: 'إضافة حساب' }).click()
const pick = (name) => box().locator('.account-choice', { hasText: name }).click()
const names = (provider) => page.evaluate(async (p) => (await window.jisr.profiles.list()).filter((x) => x.provider === p).map((x) => `${x.kind}:${x.name}`), provider)

test('عندك حسابات: الزر باقي في الشاشة الرئيسية، ويعرض الأربعة', async () => {
  await open()
  assert.equal(await box().locator('.account-choice').count(), 4)
  assert.deepEqual(await contrastFailures(page), [])
  await page.keyboard.press('Escape')
  assert.equal(await box().count(), 0)
})

test('Claude باشتراك: الاسم جاهز، وضغطة وحدة تكفي، وحساب ثاني ياخذ اسمًا ثانيًا', async () => {
  for (const email of ['a@example.com', 'b@example.com']) {
    writeFileSync(join(fake, 'browser.json'), JSON.stringify({ email, plan: 'pro' }))
    await open()
    await pick('Claude')
    await box().getByRole('button', { name: 'سجّل الدخول' }).click()
    await box().waitFor({ state: 'detached' })
  }
  const plans = (await names('anthropic')).filter((n) => n.startsWith('plan:'))
  assert.equal(new Set(plans).size, 2, plans.join())
})

test('Gemini و Muse بالمفتاح من نفس النافذة', async () => {
  for (const [name, provider, key] of [['Gemini', 'google', 'AIzaSyD-good-key-000000000000000000000'], ['Muse', 'meta', 'LLM_0000000000000000_nx9abcdefLJY']]) {
    await open()
    await pick(name)
    await box().getByRole('button', { name: 'عندي مفتاح API بدل تسجيل الدخول' }).click()
    assert.equal(await box().locator('select').count(), 0)
    await box().locator('input[type="password"]').fill(key)
    assert.deepEqual(await contrastFailures(page), [])
    await box().getByRole('button', { name: 'تحقق وأضف' }).click()
    await box().waitFor({ state: 'detached' })
    assert.deepEqual(await names(provider), ['api:شخصي'])
  }
})

test('الرجوع يرجعك للأربعة، والاشتراك تقدر تبدله بمفتاح', async () => {
  await open()
  await pick('ChatGPT')
  await box().getByRole('button', { name: 'عندي مفتاح API بدل تسجيل الدخول' }).click()
  await box().locator('input[type="password"]').waitFor()
  await box().getByRole('button', { name: 'كل الحسابات' }).click()
  assert.equal(await box().locator('.account-choice').count(), 4)
  await page.keyboard.press('Escape')
})

test('ما صار أي خطأ', () => {
  assert.deepEqual([j.problems, mainErrors(j.mainLog)], [[], []])
})
