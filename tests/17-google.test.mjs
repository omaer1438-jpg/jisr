// Gemini من Google بمفتاح: إضافة الحساب، الرد، ‎@Gemini، مستوى التفكير، الأدوات، والفريق.
// خادم وهمي مكان Google: لا ذكاء اصطناعي حقيقي، ولا إنترنت.

import { after, before, test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { contrastFailures } from './helpers/checks.mjs'
import { ID, lastChat, mainErrors, replies, sendMessage, sleep, startJisr, waitIdle } from './helpers/app.mjs'

const box = realpathSync.native(mkdtempSync(join(tmpdir(), 'jisr-google-')))
const home = join(box, 'home')
const project = join(box, 'مشروع')
mkdirSync(home, { recursive: true })
mkdirSync(project, { recursive: true })
writeFileSync(join(project, 'a.txt'), 'محتوى الملف')

let j, page, mock
before(async () => {
  j = await startJisr({ env: { USERPROFILE: home, HOME: home } })
  ;({ page, mock } = j)
})
after(async () => {
  await j?.close()
  await sleep(300)
  rmSync(box, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 })
})

const toast = (re) => page.locator('.toast', { hasText: re }).first().waitFor()
const profiles = () => page.evaluate(() => window.jisr.profiles.list())
const last = async () => (await replies(page)).at(-1)
const gemini = async () => (await profiles()).find((p) => p.provider === 'google')

test('إضافة Gemini: المفتاح الغلط يترفض، والصحيح يجيب نماذج Gemini بس، والتحقق بدون محادثة', async () => {
  await page.getByRole('button', { name: 'الإعدادات' }).click()
  await page.getByRole('button', { name: 'إضافة حساب بمفتاح API' }).click()
  const form = page.locator('.add-form')
  await form.locator('select').selectOption('google')
  await form.locator('input').first().fill('بحث')
  const key = form.locator('input[type="password"]')
  assert.equal(await key.getAttribute('placeholder'), 'AIza…')

  await key.fill('sk-proj-notAGoogleKey000000000000000')
  await form.getByRole('button', { name: 'تحقق وأضف' }).click()
  await toast(/^هذا لا يبدو مفتاح Gemini\. مفاتيح Google AI Studio تبدأ بـ AIza$/)

  await key.fill('AIzaSyBad-bad-key-00000000000000000000')
  await form.getByRole('button', { name: 'تحقق وأضف' }).click()
  await toast(/^المفتاح غير صالح أو انتهت صلاحيته/)
  assert.equal(await gemini(), undefined)

  mock.reset()
  await key.fill('AIzaSyD-good-key-000000000000000000000')
  await form.getByRole('button', { name: 'تحقق وأضف' }).click()
  await toast(/^أضفت Gemini · بحث\. النموذج: gemini-3-pro$/)
  const g = await gemini()
  assert.deepEqual(g.models.map((m) => m.id), ['gemini-3-pro', 'gemini-3-pro-preview-11-2026', 'gemini-3-flash'])
  assert.deepEqual(g.models[0].efforts, ['low', 'high'])
  assert.equal(g.hasKey, true)
  assert.deepEqual(mock.requests.map((r) => [r.provider, r.method, r.path, r.key]), [['google', 'GET', '/google/v1beta/models', 'AIzaSyD-good-key-000000000000000000000']])
  await page.getByRole('button', { name: 'رجوع للمحادثات' }).click()
})

test('يرد Gemini: بلونه وباسمه، والتفكير ما يطلع في الرد، والتعليمات تعرّفه بجسر', async () => {
  const g = await gemini()
  await page.locator('.account-btn', { hasText: 'Gemini · بحث' }).click()
  assert.match(await page.locator('.legend').innerText(), /Gemini/)
  await page.locator('.new-chat').click()
  await sendMessage(page, 'مرحبا')
  await waitIdle(page)
  const r = await last()
  assert.match(r.text, /^رد Gemini الوهمي على: «مرحبا»/)
  assert.ok(!r.text.includes('أفكر'), 'التفكير مخفي')
  const c = lastChat(mock, 'google')
  assert.equal(c.model, 'gemini-3-pro')
  assert.equal(c.key, 'AIzaSyD-good-key-000000000000000000000')
  assert.match(c.system, /^You are Gemini, replying inside Jisr/)
  assert.equal(c.body.generationConfig.maxOutputTokens, 65536)
  assert.equal(c.body.generationConfig.thinkingConfig, undefined, 'الجهد تلقائي لين تختاره')
  const dot = await page.locator('.reply').last().locator('.dot').first().evaluate((e) => getComputedStyle(e).backgroundColor)
  assert.equal(dot, 'rgb(138, 180, 248)')
  assert.deepEqual(await contrastFailures(page), [])

  // مستوى التفكير يوصل له.
  await page.evaluate((id) => window.jisr.profiles.update(id, { effort: 'high' }), g.id)
  await sendMessage(page, 'فكر زين')
  await waitIdle(page)
  assert.deepEqual(lastChat(mock, 'google').body.generationConfig.thinkingConfig, { thinkingLevel: 'high' })
  // المحادثة كاملة توصل بأدوار Gemini: user و model.
  assert.deepEqual(lastChat(mock, 'google').body.contents.map((x) => x.role), ['user', 'model', 'user'])
})

test('‎@Gemini من حساب ثاني يخلي Gemini يرد، ويقرأ كلام Claude قبله', async () => {
  await page.locator('.account-btn').first().click()
  await page.locator('.new-chat').click()
  await sendMessage(page, 'سؤال أول')
  await waitIdle(page)
  await sendMessage(page, '@Gemini وش رأيك؟')
  await waitIdle(page)
  assert.match((await last()).text, /^رد Gemini الوهمي/)
  const c = lastChat(mock, 'google')
  assert.match(c.messages.at(-2).content, /^\[Claude\]/)
  assert.ok(await page.locator('.chip', { hasText: '@Gemini' }).count())
})

test('الأدوات: Gemini يقرأ ملف من مجلدك، وتواقيع تفكيره ترجع له مثل ما هي', async () => {
  await j.app.evaluate(({ dialog }, p) => {
    dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [p] })
  }, project)
  await page.evaluate(() => window.jisr.extras.addFolder())
  await page.locator('.account-btn', { hasText: 'Gemini · بحث' }).click()
  await page.locator('.new-chat').click()
  await sendMessage(page, `اقرأ [use:read_file ${JSON.stringify({ path: 'a.txt' })}]`)
  await waitIdle(page)
  assert.match((await last()).text, /رجع لي: .*محتوى الملف/s)
  const calls = mock.chats().filter((r) => r.provider === 'google').slice(-2)
  assert.ok(calls[0].body.tools[0].functionDeclarations.some((t) => t.name === 'read_file'))
  const parts = calls[1].body.contents.at(-2).parts
  assert.deepEqual(parts.find((p) => p.functionCall), { functionCall: { name: 'read_file', args: { path: 'a.txt' } }, thoughtSignature: 'sig-call_0' })
  assert.equal(calls[1].body.contents.at(-1).parts[0].functionResponse.name, 'read_file')
})

test('Gemini في الفريق: يكتب و Claude يراجع، ولما يوصل حده تطلع رسالة واضحة', async () => {
  const g = await gemini()
  await page.evaluate(
    ([gid, cid]) =>
      window.jisr.settings.set({
        team: [
          { profileId: gid, role: 'الكاتب', job: '', reviews: false },
          { profileId: cid, role: 'المراجع', job: '', reviews: true }
        ],
        duoKind: 'sequential',
        duoRounds: 1
      }),
    [g.id, ID.cw]
  )
  await page.reload()
  await page.waitForSelector('.app')
  await page.locator('.new-chat').click()
  await page.getByRole('button', { name: 'فريق', exact: true }).click()
  await sendMessage(page, 'اكتب جملة')
  await waitIdle(page)
  const cells = await page.locator('.duo-cell').allInnerTexts()
  assert.ok(cells.some((t) => /رد Gemini الوهمي/.test(t)), cells.join('\n'))
  assert.ok(cells.some((t) => /ملاحظة من Claude/.test(t)), cells.join('\n'))

  // حد Gemini: الرسالة واضحة.
  await page.getByRole('button', { name: 'محادثة', exact: true }).click()
  await page.locator('.account-btn', { hasText: 'Gemini · بحث' }).click()
  await sendMessage(page, '[429] مرة ثانية')
  await waitIdle(page)
  assert.match(await page.locator('.reply').last().innerText(), /حد الطلبات|انتظر|يكمل/)
})

test('حذف حساب Gemini يشيله من كل مكان، وما صار أي خطأ', async () => {
  const g = await gemini()
  await page.evaluate((id) => window.jisr.profiles.remove(id), g.id)
  await page.reload()
  await page.waitForSelector('.app')
  assert.equal(await gemini(), undefined)
  assert.doesNotMatch(await page.locator('.legend').innerText(), /Gemini/)
  assert.equal(await page.locator('.chip', { hasText: '@Gemini' }).count(), 0)
  assert.deepEqual([j.problems, mainErrors(j.mainLog)], [[], []])
})
