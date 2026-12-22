// الإرفاق: سحب ملف أو صورة أو محادثة، ولصق صورة بـ Ctrl+V، وزر «+».
// الصورة توصل لكل نوع حساب صورة حقيقية بصيغته. خادم وبرامج وهمية، بدون أي ذكاء حقيقي.

import { after, before, test } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { contrastFailures } from './helpers/checks.mjs'
import { zip as makeZip } from './helpers/exports.mjs'
import { ID, mainErrors, root, sendMessage, sleep, startJisr, until, waitIdle } from './helpers/app.mjs'

const box = mkdtempSync(join(tmpdir(), 'jisr-attach-'))
const claudeFake = mkdtempSync(join(tmpdir(), 'jisr-fake-claude-'))
const codexFake = mkdtempSync(join(tmpdir(), 'jisr-fake-codex-'))
const helper = (n) => join(root, 'tests', 'helpers', n)
const log = (dir) => readFileSync(join(dir, 'log.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l)).filter((l) => l.kind === 'chat')

let j, page, mock
before(async () => {
  j = await startJisr({ claude: helper('fake-claude.mjs'), fake: claudeFake, codex: helper('fake-codex.mjs'), env: { JISR_FAKE_CODEX: codexFake } })
  ;({ page, mock } = j)
})
after(async () => {
  await j?.close()
  await sleep(300)
  for (const d of [box, claudeFake, codexFake]) rmSync(d, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 })
})

const items = () => page.locator('.attached-item:not(.pulse)')
const toast = (re) => page.locator('.toast', { hasText: re }).first().waitFor()
const active = (id) => page.evaluate((x) => window.jisr.settings.set({ activeProfileId: x }), id).then(() => page.reload()).then(() => page.waitForSelector('.app'))
const fresh = async () => {
  await page.locator('.new-chat').click()
  await page.waitForSelector('.empty')
}
const media = () => (existsSync(join(j.userData, 'media')) ? readdirSync(join(j.userData, 'media')) : [])

/** سحب ملفات من ويندوز: نفس أحداث المتصفح. files: [اسم، نوع، محتوى أو مقاس صورة]. */
const fire = (type, target, files) =>
  page.evaluate(
    async ({ type, target, files }) => {
      const dt = new DataTransfer()
      for (const [name, mime, body] of files) {
        let part = body
        if (Array.isArray(body)) {
          const c = new OffscreenCanvas(body[0], body[1])
          const x = c.getContext('2d')
          x.fillStyle = '#c33'
          x.fillRect(0, 0, body[0], body[1] / 2)
          part = await c.convertToBlob({ type: mime })
        }
        dt.items.add(new File([part], name, { type: mime }))
      }
      const el = document.querySelector(target)
      const e = type === 'paste' ? new ClipboardEvent('paste', { bubbles: true, cancelable: true, clipboardData: dt }) : new DragEvent(type, { bubbles: true, cancelable: true, dataTransfer: dt })
      el.dispatchEvent(e)
      return e.defaultPrevented
    },
    { type, target, files }
  )
const pngSize = (b64) => {
  const b = Buffer.from(b64, 'base64')
  assert.equal(b.toString('latin1', 1, 4), 'PNG')
  return [b.readUInt32BE(16), b.readUInt32BE(20)]
}

test('سحب ملف وصورة على المحادثة: يبان مكان الإفلات، وينرفقون فوق الكتابة بدون ما ينلمس كلامك', async () => {
  await active(ID.cw)
  await fresh()
  await page.locator('#message').fill('وش رايك')
  assert.equal(await fire('dragover', '.pane', [['a.txt', 'text/plain', 'x']]), true)
  assert.match(await page.locator('.drop-here').innerText(), /اترك الملف أو الصورة هنا/)
  assert.equal(await fire('drop', '.pane', [['خطة.md', 'text/markdown', '# خطة\n```js\n1\n```\n@ChatGPT لا ترد'], ['كبيرة.png', 'image/png', [3000, 1500]]]), true)
  await page.locator('.attached-image img').waitFor()
  assert.equal(await page.locator('.drop-here').count(), 0)
  assert.equal(await items().count(), 2)
  assert.equal(await page.locator('#message').inputValue(), 'وش رايك')
  await page.waitForFunction(() => document.querySelector('.attached-image img').naturalWidth === 2000)
  assert.deepEqual(await contrastFailures(page), [])

  mock.reset()
  await page.getByRole('button', { name: 'إرسال' }).click()
  await waitIdle(page)
  assert.equal(await items().count(), 0)
  const chats = mock.chats()
  assert.equal(chats.length, 1, 'ذكر حساب داخل الملف ما يناديه')
  assert.equal(chats[0].provider, 'anthropic')
  const content = chats[0].body.messages.at(-1).content
  assert.deepEqual(content.map((c) => c.type), ['text', 'image', 'text'])
  assert.match(content[0].text, /^\[ملف: خطة\.md\]\n````\n# خطة\n```js\n1\n```\n@ChatGPT لا ترد\n````\n\n\[صورة: كبيرة\.png\]$/)
  assert.equal(content[1].source.media_type, 'image/png')
  assert.deepEqual(pngSize(content[1].source.data), [2000, 1000])
  assert.equal(content[2].text.trim(), 'وش رايك')

  // الرسالة المرسلة: الصورة تبان، والملف ينفتح، وكلامك تحتهم. والعنوان من كلامك.
  const mine = page.locator('.msg-user').last()
  await page.waitForFunction(() => document.querySelector('.msg-user .sent-image')?.naturalWidth === 2000)
  assert.match(await mine.innerText(), /خطة\.md[\s\S]*وش رايك$/)
  assert.equal(await page.locator('.header-title').textContent(), 'وش رايك')
  await mine.locator('summary').click()
  assert.match(await mine.locator('pre').innerText(), /@ChatGPT لا ترد/)
})

test('Ctrl+V: لصق صورة من الحافظة، والنص العادي يبقى نصًا', async () => {
  await fresh()
  // ملف داخل الحافظة ومعه نص (Word و Excel): المقصود النص.
  await page.locator('#message').click()
  assert.equal(await page.evaluate(() => {
    const dt = new DataTransfer()
    dt.items.add(new File(['x'], 'image.png', { type: 'image/png' }))
    dt.setData('text/plain', 'خلية')
    const e = new ClipboardEvent('paste', { bubbles: true, cancelable: true, clipboardData: dt })
    document.querySelector('#message').dispatchEvent(e)
    return e.defaultPrevented
  }), false)
  assert.equal(await fire('paste', '#message', [['image.png', 'image/png', [40, 30]]]), true)
  await page.locator('.attached-image img[alt="صورة ملصوقة"]').waitFor()
  // شِلها: ينحذف ملفها من الجهاز.
  const before = media().length
  await page.getByRole('button', { name: 'شِل صورة ملصوقة' }).click()
  assert.equal(await items().count(), 0)
  for (let i = 0; i < 30 && media().length === before; i++) await sleep(50)
  assert.equal(media().length, before - 1)

  // صورة لحالها بدون كلام تنرسل.
  await fire('paste', 'body', [['image.png', 'image/png', [40, 30]]])
  await page.locator('.attached-image').waitFor()
  mock.reset()
  await page.getByRole('button', { name: 'إرسال' }).click()
  await waitIdle(page)
  assert.deepEqual(mock.chats()[0].body.messages.at(-1).content.map((c) => c.type), ['text', 'image'])
  await page.waitForFunction(() => document.querySelector('.header-title').textContent === 'صورة ملصوقة')
  // صورة في رسالة محفوظة ما تنحذف.
  const kept = media().length
  const name = (await page.locator('.sent-image').getAttribute('src')).split('/').at(-1)
  await page.evaluate((n) => window.jisr.media.discard(n), name)
  assert.equal(media().length, kept)
  assert.match(await page.evaluate(() => window.jisr.media.keep(new Uint8Array([1, 2, 3])).catch((e) => e.message)), /صيغة الصورة غير مدعومة/)
})

test('سحب محادثة من الشريط الجانبي: تنرفق كاملة، ومن قائمتها ومن زر «+» بعد', async () => {
  await fresh()
  const row = page.locator('.thread-btn', { hasText: 'وش رايك' }).first()
  await row.dragTo(page.locator('.pane'))
  await items().first().waitFor()
  assert.match(await items().first().innerText(), /وش رايك[\s\S]*محادثة/)

  // زر «+» ← محادثة: آخر المحادثات جاهزة قدامك.
  await page.getByRole('button', { name: 'إرفاق', exact: true }).click()
  await page.getByRole('menuitem', { name: 'محادثة من جسر' }).click()
  const dialog = page.getByRole('dialog', { name: 'أرفق محادثة' })
  await dialog.getByRole('option', { name: /صورة ملصوقة/ }).waitFor()
  await dialog.locator('input').fill('رايك')
  await page.waitForFunction(() => document.querySelectorAll('.search-hit').length === 1)
  await page.keyboard.press('Escape')
  await dialog.waitFor({ state: 'detached' })

  mock.reset()
  await sendMessage(page, 'لخّص اللي فوق')
  await waitIdle(page)
  const content = mock.chats()[0].body.messages.at(-1).content
  const text = content.map((c) => c.text ?? '').join('')
  assert.match(text, /^\[محادثة مرفقة: وش رايك\]\n`{5,}\nالمستخدم:\n\[ملف: خطة\.md\]/)
  assert.match(text, /Claude:\nرد /)
  assert.match(text, /لخّص اللي فوق$/)
  assert.equal(content.filter((c) => c.type === 'image').length, 1, 'صور المحادثة المرفقة توصل معها')

  // المحادثة المفتوحة نفسها ما تنرفق، والنقل بالسحب باقي مثل أول.
  await page.locator('.thread-btn[aria-current="page"]').dragTo(page.locator('.pane'))
  await toast(/مفتوحة عندك أصلًا/)
  assert.equal(await items().count(), 0)
  await page.locator('.thread-btn', { hasText: 'صورة ملصوقة' }).first().click({ button: 'right' })
  await page.getByRole('menuitem', { name: 'أرفقها في المحادثة المفتوحة' }).click()
  await items().first().waitFor()
  await page.getByRole('button', { name: /^شِل/ }).click()
})

test('زر «+» ← ملف: أكثر من واحد مع بعض، واللي ما ينقرأ يقول ليش والباقي يمشي', async () => {
  await fresh()
  writeFileSync(join(box, 'a.csv'), 'اسم,سعر\n')
  writeFileSync(join(box, 'b.pdf'), '%PDF-1.7')
  writeFileSync(join(box, 'd.doc'), 'x')
  writeFileSync(join(box, 'e.exe'), Buffer.from([77, 90, 0, 1]))
  writeFileSync(join(box, 'c.zip'), 'PK')
  await page.getByRole('button', { name: 'إرفاق', exact: true }).click()
  const [chooser] = await Promise.all([page.waitForEvent('filechooser'), page.getByRole('menuitem', { name: 'صورة أو ملف من جهازك' }).click()])
  await chooser.setFiles(['b.pdf', 'c.zip', 'a.csv'].map((f) => join(box, f)))
  await toast(/ما قدرت أفتح «b\.pdf»/)
  await toast(/الملف المضغوط خربان/)
  await items().first().waitFor()
  assert.equal(await items().count(), 1)
  assert.match(await items().innerText(), /a\.csv/)
  // تروح لمحادثة ثانية وترجع: المرفق باقي في مكانه.
  await page.locator('.thread-btn', { hasText: 'لخّص' }).first().click()
  await page.waitForFunction(() => !document.querySelector('.attached-item'))
  await page.locator('.thread-btn', { hasText: 'محادثة جديدة' }).first().click()
  await items().first().waitFor()
  await page.getByRole('button', { name: 'شِل a.csv' }).click()
})

const attachPaths = async (...paths) => {
  await page.locator('input[type="file"]').setInputFiles(paths)
  await page.waitForFunction(() => !document.querySelector('.attached-item.pulse'))
}
const sentText = async () => {
  mock.reset()
  await page.getByRole('button', { name: 'إرسال' }).click()
  await waitIdle(page)
  const c = mock.chats()[0].body.messages.at(-1).content
  return { text: typeof c === 'string' ? c : c.map((x) => x.text ?? '').join(''), images: typeof c === 'string' ? 0 : c.filter((x) => x.type === 'image').length }
}

const ARABIC = 'وصل الدخل 4500 ريال في مارس (زيادة 12.5%) لشركة Apple Inc من الرياض، والله هو.'
const MIXED = 'Total for العميل محمد is 30 SAR'
test('PDF: نصه العربي ينقرأ، والمصوّر توصل صفحاته صورًا', async () => {
  await fresh()
  const print = (html) =>
    j.app.evaluate(async ({ BrowserWindow }, h) => {
      const w = new BrowserWindow({ show: false })
      await w.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(h)}`)
      const pdf = await w.webContents.printToPDF({ printBackground: true })
      w.destroy()
      return pdf.toString('base64')
    }, html)
  writeFileSync(join(box, 'تقرير.pdf'), Buffer.from(await print(`<html dir=rtl><body style="font:16px Tahoma"><h1>تقرير المبيعات السنوي</h1>${['Tahoma', 'Arial', 'Sakkal Majalla'].map((f) => `<p style="font-family:${f}">${ARABIC}</p>`).join('')}<p dir=ltr>${MIXED}</p><p style="break-before:page">Second page</p>`), 'base64'))
  writeFileSync(join(box, 'سكانر.pdf'), Buffer.from(await print('<body><svg width=400 height=400><rect width=400 height=400 fill="#c33"/></svg>'), 'base64'))
  await attachPaths(join(box, 'تقرير.pdf'), join(box, 'سكانر.pdf'))
  assert.equal(await items().count(), 2)
  const { text, images } = await sentText()
  assert.match(text, /^\[ملف: تقرير\.pdf\]\n```\n--- صفحة 1 ---\nتقرير المبيعات السنوي/, text.slice(0, 300))
  assert.equal(text.split(ARABIC).length - 1, 3, text.slice(0, 900))
  assert.ok(text.includes(MIXED), text.slice(0, 900))
  assert.match(text, /--- صفحة 2 ---\nSecond page/)
  assert.match(text, /\[صورة: سكانر\.pdf — صفحة 1\]/)
  assert.equal(images, 1)
})

test('Word و Excel و PowerPoint: الكلام والجداول والتواريخ', async () => {
  await fresh()
  const zip = (name, files) => writeFileSync(join(box, name), makeZip(files))
  zip('عقد.docx', {
    'word/document.xml': '<w:document><w:body><w:p><w:pPr><w:tabs><w:tab w:val="left"/></w:tabs></w:pPr><w:r><w:t>بند </w:t></w:r><w:r><w:t xml:space="preserve">أول &amp; ثاني</w:t></w:r></w:p><w:tbl><w:tr><w:tc><w:p><w:r><w:t>أ</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>ب</w:t></w:r></w:p></w:tc></w:tr></w:tbl><w:p><w:r><w:delText>محذوف</w:delText><w:t>خاتمة</w:t></w:r></w:p></w:body></w:document>'
  })
  zip('مبيعات.xlsx', {
    'xl/workbook.xml': '<workbook><sheets><sheet name="يناير" sheetId="1" r:id="rId7"/></sheets></workbook>',
    'xl/_rels/workbook.xml.rels': '<Relationships><Relationship Id="rId7" Target="worksheets/sheet3.xml"/></Relationships>',
    'xl/sharedStrings.xml': '<sst><si><t>الصنف</t></si><si><r><t>تم</t></r><r><t>ر</t></r></si></sst>',
    'xl/styles.xml': '<styleSheet><cellXfs count="2"><xf numFmtId="0"/><xf numFmtId="14"/></cellXfs></styleSheet>',
    'xl/worksheets/sheet3.xml': '<worksheet><sheetData><row r="1"><c r="A1" t="s"><v>0</v></c><c r="B1" s="1"/><c r="C1" s="1"><v>46378</v></c></row><row r="2"><c r="A2" t="s"><v>1</v></c><c r="C2"><f>1+1</f><v>12.5</v></c></row></sheetData></worksheet>'
  })
  zip('عرض.pptx', { 'ppt/presentation.xml': '<p/>', 'ppt/slides/slide10.xml': '<a:p><a:t>آخر</a:t></a:p>', 'ppt/slides/slide2.xml': '<a:p><a:t>أول</a:t></a:p>' })
  await attachPaths(...['عقد.docx', 'مبيعات.xlsx', 'عرض.pptx'].map((f) => join(box, f)))
  assert.equal(await items().count(), 3)
  const { text } = await sentText()
  assert.match(text, /\[ملف: عقد\.docx\]\n```\nبند أول & ثاني\nأ \| ب\nخاتمة\n```/)
  assert.match(text, /--- ورقة: يناير ---\nالصنف\t\t2026-12-22\nتمر\t\t12\.5\n/)
  assert.match(text, /--- شريحة 1 ---\nأول\n\n--- شريحة 2 ---\nآخر/)
  // صيغ ما تنقرأ: السبب واضح.
  writeFileSync(join(box, 'x.docx'), 'مو zip')
  await attachPaths(join(box, 'x.docx'), join(box, 'd.doc'), join(box, 'e.exe'))
  assert.equal(await items().count(), 0)
  await toast(/«e\.exe» نوعه ما ينقرأ/)
  await toast(/«d\.doc» بصيغة قديمة\. احفظه من Office بصيغة docx/)
})

test('لصق نص طويل: ينرفق ملفًا', async () => {
  await fresh()
  const paste = (text) =>
    page.evaluate((t) => {
      const dt = new DataTransfer()
      dt.setData('text/plain', t)
      return !document.querySelector('#message').dispatchEvent(new ClipboardEvent('paste', { bubbles: true, cancelable: true, clipboardData: dt }))
    }, text)
  assert.equal(await paste('قصير'), false)
  assert.equal(await paste('سطر\n'.repeat(2000)), true)
  assert.match(await items().innerText(), /نص ملصوق/)
  await page.getByRole('button', { name: 'شِل نص ملصوق' }).click()
})

test('عدّل رسالتك: اللي بعدها ينحذف، والمرفق يبقى، والاشتراك ما يتذكر القديم. و«رد ثاني» يبدّل آخر رد', async () => {
  await fresh()
  await fire('drop', '.pane', [['ملف.txt', 'text/plain', 'محتوى']])
  await items().first().waitFor()
  await sendMessage(page, 'سؤال أول')
  await waitIdle(page)
  await sendMessage(page, 'سؤال ثاني')
  await waitIdle(page)
  assert.equal(await page.locator('.reply').count(), 2)
  const mine = page.locator('.mine').first()
  await mine.hover()
  await mine.getByRole('button', { name: 'تعديل رسالتك' }).click()
  const box = page.getByRole('textbox', { name: 'عدّل رسالتك' })
  assert.equal(await box.inputValue(), 'سؤال أول')
  assert.match(await page.locator('.msg-edit').innerText(), /كل اللي بعد هذي الرسالة ينحذف/)
  await page.keyboard.press('Escape')
  assert.equal(await page.locator('.reply').count(), 2, 'Esc ما يغيّر شيء')
  await mine.hover()
  await mine.getByRole('button', { name: 'تعديل رسالتك' }).click()
  await box.fill('سؤال معدّل')
  mock.reset()
  await page.keyboard.press('Enter')
  await page.waitForFunction(() => document.querySelectorAll('.reply').length === 1 && /سؤال معدّل/.test(document.querySelector('.msg-user').innerText))
  await waitIdle(page)
  const sent = mock.chats()
  assert.equal(sent.length, 1)
  assert.equal(sent[0].body.messages.length, 1)
  assert.match(sent[0].body.messages[0].content, /^\[ملف: ملف\.txt\]\n```\nمحتوى\n```\n\nسؤال معدّل$/)

  // «رد ثاني»: نفس السياق بدون الرد القديم، ويبقى رد واحد.
  const id = await page.evaluate(async () => (await window.jisr.threads.get(JSON.parse(localStorage.getItem('jisr.ui')).activeThreadId)).messages.at(-1).id)
  mock.reset()
  await page.locator('.reply').hover()
  await page.getByRole('button', { name: 'رد ثاني' }).click()
  await until(page, async (old) => {
    const m = (await window.jisr.threads.get(JSON.parse(localStorage.getItem('jisr.ui')).activeThreadId)).messages
    return m.length === 2 && m[1].status === 'done' && m[1].id !== old
  }, id)
  await waitIdle(page)
  await page.waitForFunction(() => document.querySelectorAll('.reply').length === 1)
  assert.deepEqual(mock.chats()[0].body.messages.map((m) => m.role), ['user'])

  // فشل الجديد: القديم يبقى.
  mock.setFail('anthropic', '500')
  await page.locator('.reply').hover()
  await page.getByRole('button', { name: 'رد ثاني' }).click()
  await page.locator('.toast').last().waitFor()
  await waitIdle(page)
  mock.setFail('anthropic', null)
  assert.equal(await page.locator('.reply').count(), 1)
  assert.equal(await page.locator('.failed-card').count(), 0)
})

test('الصورة توصل لـ ChatGPT و Gemini و Muse بصيغة كل واحد', async () => {
  for (const [provider, name, apiKey] of [['google', 'جيم', 'AIzaSyD-good-key-000000000000000000000'], ['meta', 'ميوز', 'LLM_0000000000000000_nx9abcdefLJY']]) {
    await page.evaluate((p) => window.jisr.profiles.add(p), { provider, name, apiKey })
  }
  await fresh()
  await fire('drop', '.pane', [['صغيرة.png', 'image/png', [60, 20]]])
  await items().first().waitFor()
  mock.reset()
  await sendMessage(page, '@ChatGPT @Gemini @Muse وش في الصورة؟')
  await waitIdle(page)
  const of = (p) => mock.chats().find((c) => c.provider === p)
  for (const p of ['openai', 'meta']) {
    const parts = of(p).body.messages.find((m) => m.role === 'user').content
    const image = parts.find((c) => /image/.test(c.type))
    const url = image.image_url.url ?? image.image_url
    assert.match(url, /^data:image\/png;base64,/, p)
    assert.deepEqual(pngSize(url.split(',')[1]), [60, 20])
    assert.ok(parts.some((c) => /وش في الصورة/.test(c.text ?? '')))
  }
  const g = of('google').body.contents[0].parts
  assert.equal(g.find((c) => c.inlineData).inlineData.mimeType, 'image/png')
  assert.deepEqual(pngSize(g.find((c) => c.inlineData).inlineData.data), [60, 20])
})

test('الاشتراكات: الصورة توصل لـ Claude Code و Codex، والرسالة بدون صور تبقى مثل أول', async () => {
  writeFileSync(join(claudeFake, 'browser.json'), JSON.stringify({ email: 'c@example.com', plan: 'pro' }))
  const c = await page.evaluate(() => window.jisr.plans.signIn({ provider: 'anthropic', name: 'كلود' }))
  writeFileSync(join(codexFake, 'browser.json'), JSON.stringify({ email: 'g@example.com', plan: 'plus' }))
  const g = await page.evaluate(() => window.jisr.plans.signIn({ provider: 'openai', name: 'جبت' }))
  await until(page, async () => (await window.jisr.profiles.list()).filter((p) => p.kind === 'plan').length === 2)

  await active(c.id)
  await fresh()
  await fire('drop', '.pane', [['لقطة.png', 'image/png', [60, 20]]])
  await items().first().waitFor()
  await sendMessage(page, 'وش هذي؟')
  await waitIdle(page)
  let sent = log(claudeFake).at(-1)
  assert.equal(sent.images.length, 1)
  assert.equal(sent.images[0].type, 'image/png')
  assert.match(sent.prompt, /^\[صورة: لقطة\.png\]<صورة>\s*وش هذي؟$/)
  await sendMessage(page, 'شكرًا')
  await waitIdle(page)
  sent = log(claudeFake).at(-1)
  assert.ok(!sent.args.includes('--input-format'))
  assert.equal(sent.prompt, 'شكرًا')

  // تعديل رسالة على اشتراك: جلسة جديدة بدون الكلام المحذوف.
  await page.locator('.mine').last().hover()
  await page.locator('.mine').last().getByRole('button', { name: 'تعديل رسالتك' }).click()
  await page.getByRole('textbox', { name: 'عدّل رسالتك' }).fill('مشكور')
  await page.keyboard.press('Enter')
  await page.waitForFunction(() => /مشكور/.test([...document.querySelectorAll('.msg-user')].at(-1).innerText))
  await waitIdle(page)
  sent = log(claudeFake).at(-1)
  assert.ok(sent.args.includes('--session-id') && !sent.args.includes('--resume'))
  assert.ok(/وش هذي؟/.test(sent.prompt) && !/شكرًا/.test(sent.prompt) && sent.images.length === 1, sent.prompt)

  await active(g.id)
  await sendMessage(page, 'وأنت وش تشوف؟')
  await waitIdle(page)
  assert.match(log(codexFake).at(-1).history[0][1], /^\[صورة: لقطة\.png\]<data:image\/png;>/, 'الصورة القديمة في المحادثة توصل له')
  await fire('drop', '.pane', [['ثانية.png', 'image/png', [60, 20]]])
  await items().first().waitFor()
  await sendMessage(page, 'وهذي؟')
  await waitIdle(page)
  assert.match(log(codexFake).at(-1).text, /^\[صورة: ثانية\.png\]<data:image\/png;>\s*وهذي؟$/)
})

test('ما صار أي خطأ', () => {
  assert.deepEqual([j.problems, mainErrors(j.mainLog)], [[], []])
})
