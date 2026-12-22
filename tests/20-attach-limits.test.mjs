// حالات الإرفاق والتعديل اللي تضيّع كلامًا أو ملفًا بدون ما تنتبه: سكانر حقيقي، ملف أطول من النموذج،
// تعديل رسالة ما فيها إلا مرفق، ملفات بترميز قديم، والحذف ينظف الصور. خادم وهمي، بدون أي ذكاء حقيقي.

import { after, before, test } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { claudeExport, zip } from './helpers/exports.mjs'
import { fax, jpeg2000 } from './helpers/scans.mjs'
import { ID, mainErrors, sendMessage, sleep, startJisr, until, waitIdle } from './helpers/app.mjs'

const box = mkdtempSync(join(tmpdir(), 'jisr-limits-'))
let j, page, mock
before(async () => {
  j = await startJisr({ contextLimit: 24_000 })
  ;({ page, mock } = j)
  await page.evaluate((x) => window.jisr.settings.set({ activeProfileId: x }), ID.cw)
  await page.reload()
  await page.waitForSelector('.app')
})
after(async () => {
  await j?.close()
  rmSync(box, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 })
})

const items = () => page.locator('.attached-item:not(.pulse)')
const media = () => (existsSync(join(j.userData, 'media')) ? readdirSync(join(j.userData, 'media')).sort() : [])
const messages = () => page.evaluate(async () => (await window.jisr.threads.get(JSON.parse(localStorage.getItem('jisr.ui')).activeThreadId)).messages)
const fresh = async () => {
  await page.locator('.new-chat').click()
  await page.waitForSelector('.empty')
}
const attach = async (...files) => {
  for (const [name, body] of files) writeFileSync(join(box, name), body)
  await page.locator('input[type="file"]').setInputFiles(files.map(([name]) => join(box, name)))
  await page.waitForFunction(() => !document.querySelector('.attached-item.pulse'))
}
const press = async () => {
  await page.getByRole('button', { name: 'إرسال' }).click()
  await waitIdle(page)
}
const asText = (c) => (typeof c === 'string' ? c : c.map((x) => x.text ?? '').join(''))
const editTo = async (text) => {
  await page.locator('.mine').first().hover()
  await page.locator('.mine').first().getByRole('button', { name: 'تعديل رسالتك' }).click()
  await page.getByRole('textbox', { name: 'عدّل رسالتك' }).fill(text)
  await page.keyboard.press('Enter')
}
/** نسبة الأسود في الصورة. */
const dark = (name) =>
  page.evaluate(async (b64) => {
    const bitmap = await createImageBitmap(new Blob([Uint8Array.from(atob(b64), (c) => c.charCodeAt(0))]))
    const c = new OffscreenCanvas(bitmap.width, bitmap.height).getContext('2d')
    c.drawImage(bitmap, 0, 0)
    const { data } = c.getImageData(0, 0, bitmap.width, bitmap.height)
    let n = 0
    for (let i = 0; i < data.length; i += 4) if (data[i] < 100) n++
    return n / (data.length / 4)
  }, readFileSync(join(j.userData, 'media', name)).toString('base64'))

test('سكانر حقيقي (فاكس و JPEG2000): الصفحة توصل بصورتها، مو بيضاء. وما ينرسل ينحذف', async () => {
  await fresh()
  await attach(['فاكس.pdf', Buffer.from(fax, 'base64')], ['حديث.pdf', Buffer.from(jpeg2000, 'base64')])
  assert.equal(await items().count(), 2)
  const files = media()
  assert.equal(files.length, 2)
  for (const f of files) {
    const share = await dark(f)
    assert.ok(share > 0.25 && share < 0.4, `${f}: ${share}`)
  }
  await page.locator('.attached-x').first().click()
  await page.locator('.attached-x').first().click()
  await until(page, () => document.querySelectorAll('.attached-item').length === 0)
  for (let i = 0; i < 20 && media().length; i++) await sleep(100)
  assert.deepEqual(media(), [])
})

test('ترميز الملف: العربي القديم ويونيكود ويندوز ينقرون صح', async () => {
  await fresh()
  const old = Buffer.from([0xc7, 0xe1, 0xd3, 0xda, 0xd1, 0x2c, 0x35]) // «السعر,5» بترميز windows-1256
  await attach(['قديم.csv', old], ['باور شل.txt', Buffer.from('\ufeffنتيجة الأمر', 'utf16le')], ['عادي.txt', '\ufeffمرحبا'])
  mock.reset()
  await press()
  const sent = asText(mock.chats()[0].body.messages.at(-1).content)
  assert.match(sent, /\nالسعر,5\n/)
  assert.match(sent, /\nنتيجة الأمر\n/)
  assert.match(sent, /\nمرحبا\n/)
})

test('Excel فيه عشرات الآلاف من الصفوف الفاضية المنسّقة: ينقرأ على طول', async () => {
  await fresh()
  const blank = Array.from({ length: 60_000 }, (_, i) => `<row r="${i + 2}" ht="20" customHeight="1"/>`).join('')
  const at = Date.now()
  await attach([
    'كبير.xlsx',
    zip({
      'xl/workbook.xml': '<workbook><sheets><sheet name="و" sheetId="1" r:id="r1"/></sheets></workbook>',
      'xl/_rels/workbook.xml.rels': '<Relationships><Relationship Id="r1" Target="worksheets/sheet1.xml"/></Relationships>',
      'xl/worksheets/sheet1.xml': `<worksheet><sheetData><row r="1"><c r="A1"><v>7</v></c></row>${blank}<row r="70000"><c r="A70000"><v>8</v></c></row></sheetData></worksheet>`
    })
  ])
  assert.ok(Date.now() - at < 5_000, `${Date.now() - at}`)
  mock.reset()
  await press()
  assert.match(asText(mock.chats()[0].body.messages.at(-1).content), /--- ورقة: و ---\n7\n8\n/)
})

test('تعديل رسالة ما فيها إلا صورة: الصورة تبقى صورة، والحذف ينظف ملفها', async () => {
  await fresh()
  await attach(['فاكس.pdf', Buffer.from(fax, 'base64')])
  await press()
  mock.reset()
  await editTo('وش هذي؟')
  await page.waitForFunction(() => /وش هذي؟/.test(document.querySelector('.msg-user')?.innerText ?? ''))
  await waitIdle(page)
  assert.equal(await page.locator('.msg-user .sent-image').count(), 1)
  assert.equal((await page.locator('.msg-user').innerText()).trim(), 'وش هذي؟')
  const parts = mock.chats()[0].body.messages[0].content
  assert.equal(parts.filter((p) => p.type === 'image').length, 1)
  assert.equal(media().length, 1)

  // تعديل ينرفض: كلامك يبقى في المربع، والردود ما تنلمس.
  await editTo('@Gemini وش رايك')
  await page.locator('.toast', { hasText: /ما عندك حساب Gemini/ }).waitFor()
  assert.equal(await page.getByRole('textbox', { name: 'عدّل رسالتك' }).inputValue(), '@Gemini وش رايك')
  assert.equal(await page.locator('.reply').count(), 1)
  await page.keyboard.press('Escape')

  await page.evaluate(() => window.jisr.threads.remove(JSON.parse(localStorage.getItem('jisr.ui')).activeThreadId))
  for (let i = 0; i < 20 && media().length; i++) await sleep(100)
  assert.deepEqual(media(), [])
  await page.reload()
  await page.waitForSelector('.app')
})

test('ملف أطول من النموذج: في السؤال الثاني يبقى أوله وينقال لك، ما يختفي', async () => {
  await fresh()
  await attach(['كتاب.txt', `البداية المهمة\n${'سطر من الكتاب الطويل. '.repeat(2500)}`])
  await page.locator('#message').fill('لخّصه')
  await press()
  mock.reset()
  await sendMessage(page, 'وش كانت بدايته؟')
  await waitIdle(page)
  const list = mock.chats()[0].body.messages
  assert.equal(list.length, 3)
  const first = asText(list[0].content)
  assert.match(first, /^\[ملف: كتاب\.txt\]\n```\nالبداية المهمة\n/)
  assert.match(first, /\[… بقية الملف انقصّت لأن المحادثة طالت على هذا النموذج\]\n```\n\nلخّصه$/)
  assert.ok(first.length > 4_000 && first.length < 30_000, `${first.length}`)
  await page.locator('.toast', { hasText: /انقصّ جزء من «كتاب\.txt»/ }).waitFor()
  // المحفوظ عندك كامل.
  assert.ok((await messages())[0].content.length > 50_000)
})

test('«رد ثاني» يوصل معه الأمر السريع، ودور الحساب إذا ذكرت أكثر من واحد', async () => {
  await page.evaluate(() => window.jisr.commands.set({ name: 'اختصار', content: 'رد بسطر واحد دائمًا يا مختبر.' }))
  await fresh()
  await sendMessage(page, '/اختصار @Claude @ChatGPT وش رايكم؟')
  await waitIdle(page)
  await page.waitForFunction(() => document.querySelectorAll('.reply').length === 2)
  const before = mock.chats().at(-1).body
  mock.reset()
  await page.locator('.reply').last().hover()
  await page.getByRole('button', { name: 'رد ثاني' }).click()
  await page.waitForTimeout(300)
  await waitIdle(page)
  const again = mock.chats()
  assert.equal(again.length, 1)
  assert.equal(again[0].provider, 'openai')
  const strip = (b) => JSON.stringify(b.messages ?? b.input)
  assert.match(JSON.stringify(again[0].body), /رد بسطر واحد دائمًا يا مختبر/)
  assert.match(strip(again[0].body), /Claude ردّ أعلاه، والآن دورك أنت: ChatGPT/)
  assert.equal(strip(again[0].body), strip(before), 'نفس الطلب الأول بالضبط')
})

test('محادثة مستوردة عدّلت فيها رسالة: استيراد أحدث ما يرجّع المحذوف', async () => {
  writeFileSync(join(j.downloads, 'data-2026-01-02-10-00-00-batch-0000.zip'), claudeExport())
  const find = () =>
    page.evaluate(async () => {
      const g = (await window.jisr.groups.list()).find((x) => x.name === 'مستوردة من Claude')
      const t = g && (await window.jisr.threads.list(g.id, 0, 50)).find((x) => x.title === 'خطة رحلة العلا')
      return t ? (await window.jisr.threads.get(t.id)).messages : []
    })
  await until(page, async () => (await window.jisr.groups.list()).some((x) => x.name === 'مستوردة من Claude' && x.count === 2))
  const old = await find()
  assert.equal(old.length, 4)
  await page.evaluate(({ id, p }) => window.jisr.chat.edit({ id, text: 'خطة ليومين بس', profileId: p }), { id: old[0].id, p: ID.cw })
  await sleep(500)
  for (let i = 0; i < 50 && (await find()).at(-1).status !== 'done'; i++) await sleep(100)
  assert.equal((await find()).length, 2)
  await page.locator('.toast').first().waitFor({ state: 'detached', timeout: 15_000 }).catch(() => undefined)
  writeFileSync(join(j.downloads, 'data-2026-02-02-10-00-00-batch-0000.zip'), claudeExport())
  await page.locator('.toast', { hasText: /جاري الاستيراد|ما فيه جديد|لا جديد|محدّث/ }).first().waitFor({ timeout: 15_000 })
  await sleep(1500)
  const now = await find()
  assert.deepEqual(now.map((m) => m.role), ['user', 'assistant'])
  assert.equal(now[0].content, 'خطة ليومين بس')
})

test('ما صار أي خطأ', () => {
  assert.deepEqual(j.problems, [])
  assert.deepEqual(mainErrors(j.mainLog), [])
})
