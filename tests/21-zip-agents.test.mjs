// الملف المضغوط: تسحبه مرة، والحساب يشوف قائمته ويقرأ ويبحث ويشوف صوره، مع كل المزوّدين.
// إصدارات النماذج بأرقامها، ولوحة الوكلاء. خادم وبرامج وهمية، بدون أي ذكاء حقيقي.

import { after, before, test } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { deflateSync } from 'node:zlib'
import { contrastFailures } from './helpers/checks.mjs'
import * as exportsKit from './helpers/exports.mjs'
import { ID, mainErrors, root, sendMessage, sleep, startJisr, until, waitIdle } from './helpers/app.mjs'

const { zip } = exportsKit
const box = mkdtempSync(join(tmpdir(), 'jisr-zip-'))
const claudeFake = mkdtempSync(join(tmpdir(), 'jisr-fake-claude-'))
const codexFake = mkdtempSync(join(tmpdir(), 'jisr-fake-codex-'))
const helper = (n) => join(root, 'tests', 'helpers', n)
const log = (dir) => readFileSync(join(dir, 'log.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l))

/** PNG صحيحة بلون واحد. */
function png(w, h) {
  const crcTable = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0 })
  const crc = (b) => { let c = 0xffffffff; for (const x of b) c = crcTable[(c ^ x) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0 }
  const chunk = (type, data) => {
    const body = Buffer.concat([Buffer.from(type, 'latin1'), data])
    const out = Buffer.alloc(body.length + 8)
    out.writeUInt32BE(data.length, 0)
    body.copy(out, 4)
    out.writeUInt32BE(crc(body), body.length + 4)
    return out
  }
  const head = Buffer.alloc(13)
  head.writeUInt32BE(w, 0); head.writeUInt32BE(h, 4); head[8] = 8; head[9] = 2
  const rows = Buffer.alloc((w * 3 + 1) * h, 120)
  for (let y = 0; y < h; y++) rows[y * (w * 3 + 1)] = 0
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', head), chunk('IDAT', deflateSync(rows)), chunk('IEND', Buffer.alloc(0))])
}

const LONG = `بداية\n${'سطر طويل من الشرح\n'.repeat(5000)}نهاية الملف`
const kit = {
  'kit/PROMPT.md': '# المطلوب\nابنِ تطبيق مواعيد هادئ، وشف الصور في screens.',
  'kit/START-HERE.txt': 'ابدأ من PROMPT.md',
  'kit/screens/home.png': png(300, 200),
  'kit/screens/big.png': png(3000, 1500),
  'kit/screens/broken.png': Buffer.from('مو صورة'),
  'kit/screens/cut.png': png(9, 9).subarray(0, 12),
  'kit/a/README.md': 'الكبير',
  'kit/a/readme.md': 'الصغير',
  'kit/src/app.js': 'const color = "teal"\nfunction start() {}\n',
  'kit/src/long.txt': LONG,
  'kit/.env': 'API_KEY=secret-123',
  'kit/fonts/a.ttf': Buffer.from([0, 1, 0, 0, 5]),
  ...Object.fromEntries(Array.from({ length: 30 }, (_, i) => [`kit/node_modules/x/${i}.js`, 'x']))
}
writeFileSync(join(box, 'Kit.zip'), zip(kit))
writeFileSync(join(box, 'خربان.zip'), 'هذا مو ملف مضغوط')
writeFileSync(join(box, 'شي.rar'), 'Rar!')

let j, page, mock, zipThread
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
/** ملف حقيقي من القرص، مثل ما يجي من ويندوز: جسر ياخذ مساره. */
const pick = (...names) => page.getByLabel('ملفات للإرفاق').setInputFiles(names.map((n) => join(box, n)))
const media = () => (existsSync(join(j.userData, 'media')) ? readdirSync(join(j.userData, 'media')).filter((f) => f.endsWith('.zip')) : [])
const lastReply = () => page.locator('.reply').last().innerText()
const ask = async (text) => {
  const n = await page.locator('.reply').count()
  await sendMessage(page, text)
  await page.waitForFunction((n) => document.querySelectorAll('.reply').length > n, n)
  await waitIdle(page)
}
const use = (name, input) => ask(`شف [use:${name} ${JSON.stringify(input)}]`)

test('ترفق ZIP: بطاقة وحدة بعدد ملفاته، والرسالة فيها القائمة والبرومبت', async () => {
  await active(ID.cw)
  await fresh()
  await pick('Kit.zip')
  await items().first().waitFor()
  assert.match(await items().first().innerText(), /Kit\.zip\s*٤٢ ملف/)
  assert.equal(media().length, 1)
  assert.deepEqual(await contrastFailures(page), [])
  mock.reset()
  await ask('وش المطلوب؟')
  const { messages, tools } = mock.chats().at(-1).body
  const text = messages.at(-1).content.map?.((b) => b.text).join('') ?? messages.at(-1).content
  assert.match(text, /^\[ملف مضغوط: Kit\.zip \| [0-9a-f-]{36}\.zip\]/)
  assert.match(text, /kit\/screens\/home\.png/)
  assert.match(text, /ابنِ تطبيق مواعيد هادئ/, 'البرومبت مقروء بدون ما يطلبه')
  assert.match(text, /kit\/node_modules\/ — 30 files/, 'المجلدات الكبيرة عددها بس')
  assert.ok(!text.includes('secret-123') && !text.includes('سطر طويل'))
  assert.deepEqual(tools.map((t) => t.name).filter((n) => n.startsWith('zip_')).sort(), ['zip_extract', 'zip_list', 'zip_look', 'zip_read', 'zip_search'], 'يستكشفه ويفكه في مجلد المحادثة')
  assert.equal(await page.locator('.msg-user .sent-file').count(), 1)
  zipThread = await page.evaluate(() => JSON.parse(localStorage.getItem('jisr.ui')).activeThreadId)
})

test('يقرأ ويكمل الملف الطويل، ويبحث، وما يفتح شي برّا الملف', async () => {
  await use('zip_read', { path: 'src/app.js' })
  assert.match(await lastReply(), /const color = "teal"/)
  await use('zip_read', { path: 'kit/src/long.txt' })
  assert.match(await lastReply(), /Continue with offset 60000/)
  await use('zip_read', { path: 'kit/src/long.txt', offset: 60000 })
  assert.match(await lastReply(), /نهاية الملف/)
  await use('zip_search', { query: 'TEAL' })
  assert.match(await lastReply(), /kit\/src\/app\.js:1: const color = "teal"/)
  await use('zip_search', { query: 'secret-123' })
  assert.match(await lastReply(), /No matches/, 'البحث ما يطلّع الأسرار')
  await use('zip_read', { path: '../../../Windows/win.ini' })
  assert.match(await lastReply(), /No such file in the zip/)
  await use('zip_read', { path: 'kit/fonts/a.ttf' })
  assert.match(await lastReply(), /binary file/)
  await use('zip_list', { folder: 'screens' })
  assert.match(await lastReply(), /4 files/)
  await use('zip_read', { path: 'kit/a/readme.md' })
  assert.match(await lastReply(), /الصغير/)
})

test('ملف فيه أسرار: ما ينقرأ إلا بموافقتك', async () => {
  await sendMessage(page, 'شف [use:zip_read {"path":"kit/.env"}]')
  const dialog = page.getByRole('dialog').filter({ hasText: '.env' })
  await dialog.waitFor()
  await dialog.getByRole('button', { name: /ارفض|لا/ }).first().click()
  await waitIdle(page)
  assert.ok(!(await lastReply()).includes('secret-123'))
})

test('يشوف الصور فعلًا: Claude و ChatGPT و Gemini و Muse، والكبيرة تصغر', async () => {
  const look = { paths: ['kit/screens/home.png', 'big.png', 'kit/screens/broken.png', 'cut.png'] }
  await use('zip_look', look)
  const blocks = mock.chats().at(-1).body.messages.at(-1).content[0].content
  assert.deepEqual(blocks.map((b) => b.type), ['text', 'image', 'image'])
  assert.match(blocks[0].text, /Image 1: kit\/screens\/home\.png\nImage 2: kit\/screens\/big\.png\nkit\/screens\/broken\.png: This is not a PNG or JPEG image\.\ncut\.png: This image is too large to open/)
  const b = Buffer.from(blocks[2].source.data, 'base64')
  assert.deepEqual([b.readUInt32BE(16), b.readUInt32BE(20)], [1400, 700])

  for (const [provider, name, apiKey] of [['google', 'جيم', 'AIzaSyD-good-key-000000000000000000000'], ['meta', 'ميوز', 'LLM_0000000000000000_nx9abcdefLJY']]) {
    await page.evaluate((p) => window.jisr.profiles.add(p), { provider, name, apiKey })
  }
  for (const who of ['ChatGPT', 'Gemini', 'Muse']) {
    await use('zip_look', { paths: ['home.png'] }).catch(() => undefined)
    await ask(`@${who} شف [use:zip_look ${JSON.stringify({ paths: ['home.png'] })}]`)
    assert.match(await lastReply(), /Image 1: kit\/screens\/home\.png\s*<image\/png>/, who)
  }
  const g = mock.chats().findLast((c) => c.provider === 'google').body.contents.at(-1).parts
  assert.equal(g[0].functionResponse.parts[0].inlineData.mimeType, 'image/png', 'Gemini 3: الصورة داخل رد الأداة')
})

test('الاشتراكات: Claude Code و Codex يستكشفون الملف ويشوفون صوره', async () => {
  writeFileSync(join(claudeFake, 'browser.json'), JSON.stringify({ email: 'c@example.com', plan: 'pro' }))
  const c = await page.evaluate(() => window.jisr.plans.signIn({ provider: 'anthropic', name: 'كلود' }))
  writeFileSync(join(codexFake, 'browser.json'), JSON.stringify({ email: 'g@example.com', plan: 'plus' }))
  const g = await page.evaluate(() => window.jisr.plans.signIn({ provider: 'openai', name: 'جبت' }))
  for (const id of [c.id, g.id]) {
    await active(id)
    await use('zip_look', { paths: ['home.png'] })
    assert.match(await lastReply(), /Image 1: kit\/screens\/home\.png/)
  }
  const call = log(claudeFake).findLast((l) => l.kind === 'use')
  assert.equal(call.allowed, true)
  assert.deepEqual(call.answer.result.content.map((x) => [x.type, x.mimeType]), [['text', undefined], ['image', 'image/png']])
})

test('خربان و rar: رسالة واضحة، وما يبقى له أثر. وحذف المحادثة يحذف نسختها', async () => {
  await fresh()
  const before = media().length
  await pick('خربان.zip')
  await toast(/الملف المضغوط خربان/)
  await pick('شي.rar')
  await toast(/اضغطه بصيغة ZIP/)
  assert.equal(await items().count(), 0)
  assert.equal(media().length, before)
  await pick('Kit.zip')
  await items().first().waitFor()
  await page.getByRole('button', { name: 'شِل Kit.zip' }).click()
  await until(page, () => document.querySelectorAll('.attached-item').length === 0)
  for (let i = 0; i < 30 && media().length !== before; i++) await sleep(100)
  assert.equal(media().length, before)
  const old = zipThread
  await page.evaluate((id) => window.jisr.threads.remove(id), old)
  for (let i = 0; i < 30 && media().length; i++) await sleep(100)
  assert.equal(media().length, 0)
})

test('تصدير محادثاتك: يسألك، وما يستورد شي بدون ما تضغط', async () => {
  const path = join(box, 'claude-export.zip')
  writeExport(path)
  const count = () => page.evaluate(() => window.jisr.bootstrap().then((b) => b.groups.reduce((n, g) => n + g.count, 0)))
  const start = await count()
  await pick('claude-export.zip')
  const dialog = page.getByRole('dialog', { name: 'هذا تصدير محادثاتك' })
  await dialog.waitFor()
  await dialog.getByRole('button', { name: 'إلغاء' }).click()
  await dialog.waitFor({ state: 'detached' })
  assert.equal(await items().count(), 0)
  assert.equal(await count(), start)

  await pick('claude-export.zip')
  await dialog.getByRole('button', { name: 'أرفقه مع الرسالة' }).click()
  await items().first().waitFor()
  assert.equal(await count(), start)
  await page.locator('.attached-x').click()

  await pick('claude-export.zip')
  await dialog.getByRole('button', { name: 'استورد المحادثات' }).click()
  await dialog.waitFor({ state: 'detached' })
  assert.ok((await count()) > start)
  assert.equal(media().length, 0)
})
test('محادثات Claude Code المصدّرة، حتى لو كل وحدة داخل ZIP ثاني: تنستورد مرة وحدة', async () => {
  const session = (id, title, ask) => {
    const line = (o) => JSON.stringify({ cwd: 'E:\\Games\\Orbit', sessionId: id, ...o })
    return [
      line({ type: 'user', uuid: `${title}-u`, origin: { kind: 'human' }, message: { role: 'user', content: ask }, timestamp: '2026-12-01T10:00:01Z' }),
      line({ type: 'assistant', uuid: `${title}-a`, message: { role: 'assistant', model: 'claude-opus-5-6', content: [{ type: 'text', text: 'أبدأ.' }] }, timestamp: '2026-12-01T10:00:02Z' }),
      line({ type: 'custom-title', customTitle: title })
    ].join('\n')
  }
  const pack = (id, title, ask) => {
    const text = session(id, title, ask)
    return zip({ 'transcript.jsonl': text, [`${id}.jsonl`]: text, [`${id}/subagents/agent-a1.jsonl`]: session(id, 'فرعي', 'فرعي'), 'metadata.json': '{}' })
  }
  const a = '1f6bcbd7-e12a-4e4b-9870-a8930476df07', b = '40197bd8-cd06-4d59-9125-951fc8d1ac8b'
  writeFileSync(join(box, 'chats.zip'), zip({ 'ORBIT/ORBIT-claude-export.zip': pack(a, 'أوربت', 'ابنِ أوربت'), 'ORBIT/ORBIT.md': '# أوربت', 'Lua/Lua.zip': pack(b, 'لوا', 'ابنِ لوا'), 'other/pics.zip': zip({ 'a.png': png(4, 4) }) }))
  await fresh()
  const dialog = page.getByRole('dialog', { name: 'هذا تصدير محادثاتك' })
  for (const [n, said] of [[1, /استوردت ٢ من محادثات Claude Code \(٤ رسالة\)/], [2, /مستوردة من قبل/]]) {
    await pick('chats.zip')
    await dialog.waitFor()
    assert.match(await dialog.innerText(), /فيه ٢ من محادثاتك في Claude Code/)
    await dialog.getByRole('button', { name: 'استورد المحادثات' }).click()
    await toast(said)
    await dialog.waitFor({ state: 'detached' })
    const titles = await page.evaluate(async () => {
      const g = (await window.jisr.bootstrap()).groups.find((x) => x.name === 'Orbit')
      return (await window.jisr.threads.list(g.id, 0, 10)).map((t) => t.title).sort()
    })
    assert.deepEqual(titles, ['أوربت', 'لوا'], `مرة ${n}`)
  }
  assert.equal(media().length, 0)
})

test('Ctrl+K والنافذة مفتوحة ما يعلّق الإرسال، والاستيراد اللي يفشل يخليك ترفقه', async () => {
  await fresh()
  const dialog = page.getByRole('dialog', { name: 'هذا تصدير محادثاتك' })
  await pick('claude-export.zip')
  await dialog.waitFor()
  await page.keyboard.press('Control+KeyK')
  assert.equal(await dialog.count(), 1)
  await page.keyboard.press('Escape')
  await dialog.waitFor({ state: 'detached' })
  await page.locator('.attached-item.pulse').waitFor({ state: 'detached' })
  for (let i = 0; i < 30 && media().length; i++) await sleep(100)
  assert.equal(media().length, 0)

  await pick('claude-export.zip')
  await dialog.waitFor()
  const file = join(j.userData, 'media', media()[0])
  const good = readFileSync(file)
  writeFileSync(file, 'خرب')
  await dialog.getByRole('button', { name: 'استورد المحادثات' }).click()
  await page.locator('.toast').last().waitFor()
  await dialog.getByRole('button', { name: 'استورد المحادثات' }).waitFor()
  writeFileSync(file, good)
  await dialog.getByRole('button', { name: 'أرفقه مع الرسالة' }).click()
  await items().first().waitFor()
  await page.locator('.attached-x').click()
  for (let i = 0; i < 30 && media().length; i++) await sleep(100)
  assert.equal(media().length, 0)
})

test('ملف مضغوط في محادثة ترفقها بمحادثة ثانية: ينفتح منها، وينحذف مع آخر وحدة تذكره', async () => {
  await active(ID.cw)
  await fresh()
  await pick('Kit.zip')
  await items().first().waitFor()
  await ask('الأصل')
  const here = () => page.evaluate(() => JSON.parse(localStorage.getItem('jisr.ui')).activeThreadId)
  const a = await here()
  await fresh()
  const b = await here()
  const t = await page.evaluate((id) => window.jisr.threads.transcript(id), a)
  await page.evaluate(({ b, t, id }) => window.jisr.chat.send({ threadId: b, text: 'شف [use:zip_read {"path":"kit/a/README.md"}]', before: `[محادثة مرفقة: ${t.name}]\n~~~~~~\n${t.content}\n~~~~~~\n\n`, profileId: id }), { b, t, id: ID.cw })
  await page.locator('.reply').first().waitFor()
  await waitIdle(page)
  assert.match(await lastReply(), /الكبير/)
  await page.evaluate((id) => window.jisr.threads.remove(id), a)
  await sleep(300)
  assert.equal(media().length, 1)
  await page.evaluate((id) => window.jisr.threads.remove(id), b)
  for (let i = 0; i < 30 && media().length; i++) await sleep(100)
  assert.equal(media().length, 0)
  await page.reload()
  await page.waitForSelector('.app')
})

test('قائمة الحساب فيها قديم وجديد: الأحدث فوق، وما يتكرر شي', async () => {
  const model = (value, resolvedModel) => ({ value, resolvedModel, displayName: value, description: '', supportsEffort: true })
  writeFileSync(join(claudeFake, 'control.json'), JSON.stringify({ models: [model('default', 'claude-opus-5-6'), model('sonnet', 'claude-sonnet-5-6'), model('a', 'claude-opus-5-5'), model('haiku', 'claude-haiku-5-5'), model('b', 'claude-haiku-4-5-20251001'), model('c', 'claude-opus-5')] }))
  const p = await page.evaluate(async () => window.jisr.profiles.refreshModels((await window.jisr.profiles.list()).find((p) => p.name === 'كلود').id))
  rmSync(join(claudeFake, 'control.json'))
  const labels = p.models.map((m) => m.label)
  assert.equal(new Set(labels).size, labels.length, labels.join())
  assert.deepEqual(p.models.filter((m) => !m.older).map((m) => m.label), ['Opus 5.6', 'Sonnet 5.6', 'Haiku 5.5'])
  await page.evaluate((id) => window.jisr.profiles.refreshModels(id), p.id)
})

test('تحديث القائمة وأنت تختار: اختيارك وإصدارك يبقون', async () => {
  const p = await page.evaluate(async () => {
    const id = (await window.jisr.profiles.list()).find((p) => p.name === 'كلود').id
    const slow = window.jisr.profiles.refreshModels(id)
    const model = await window.jisr.profiles.addModel(id, 'opus 4.9')
    await window.jisr.profiles.update(id, { model })
    return slow
  })
  assert.equal(p.model, 'claude-opus-4-9')
  assert.ok(p.models.some((m) => m.id === 'claude-opus-4-9' && m.custom))
  await page.evaluate((id) => window.jisr.profiles.removeModel(id, 'claude-opus-4-9'), p.id)
  await page.evaluate((id) => window.jisr.profiles.update(id, { model: 'claude-sonnet-5-6' }), p.id)
  await page.reload()
  await page.waitForSelector('.app')
})

function writeExport(path) {
  const make = exportsKit.claudeExport ?? exportsKit.writeClaudeExport
  const made = make(path)
  if (made && !existsSync(path)) writeFileSync(path, Buffer.isBuffer(made) ? made : zip(made))
}

test('الإصدارات بأرقامها: Opus 5.6 موجود، والأقدم تحته، وتكتب إصدارًا ثانيًا', async () => {
  const id = (await page.evaluate(() => window.jisr.profiles.list())).find((p) => p.name === 'كلود').id
  await active(id)
  await fresh()
  await page.locator('.model-btn').click()
  const menu = page.locator('.model-menu')
  const group = (t) => menu.getByRole('group', { name: t }).locator('bdi').allTextContents()
  assert.deepEqual(await group('الحالية'), ['Sonnet 5.6', 'Opus 5.6', 'Haiku 5.5', 'Fable 5.2'])
  assert.ok((await group('إصدارات أقدم')).includes('Opus 5.5'))
  assert.match(await menu.getByRole('button', { name: /Fable 5\.2/ }).innerText(), /يحتاج رصيد استخدام/)
  await menu.getByLabel('رقم إصدار ثاني').fill('كلام')
  await page.keyboard.press('Enter')
  await toast(/ما فهمت الإصدار/)
  await menu.getByLabel('رقم إصدار ثاني').fill('opus ٥.٧')
  await page.keyboard.press('Enter')
  await page.waitForFunction(() => /^Opus 5\.7/.test(document.querySelector('.model-btn').textContent))
  assert.deepEqual(await group('أضفتها أنت'), ['Opus 5.7'])
  assert.deepEqual(await contrastFailures(page), [])
  if (process.env.JISR_SHOT) await page.screenshot({ path: process.env.JISR_SHOT })
  await page.keyboard.press('Escape')
  await ask('هلا')
  const { args } = log(claudeFake).filter((l) => l.kind === 'chat').at(-1)
  assert.equal(args[args.indexOf('--model') + 1], 'claude-opus-5-7')
  // تحديث القائمة ما يشيله، وشيله يرجع لنموذج موجود.
  await page.evaluate((id) => window.jisr.profiles.refreshModels(id), id)
  let p = (await page.evaluate(() => window.jisr.profiles.list())).find((x) => x.id === id)
  assert.equal(p.model, 'claude-opus-5-7')
  await page.locator('.model-btn').click()
  await menu.getByRole('button', { name: 'شِل Opus 5.7' }).click()
  await page.waitForFunction(() => /^Sonnet 5\.6/.test(document.querySelector('.model-btn').textContent))
  // اسم بدون رقم من نسخة قديمة: يتحول لرقمه الحالي.
  await page.evaluate((id) => window.jisr.profiles.update(id, { model: 'opus' }).catch(() => null), id)
  p = await page.evaluate((id) => window.jisr.profiles.refreshModels(id), id)
  assert.match(p.model, /^claude-(opus|sonnet)-5-6$/)
})

test('لوحة الوكلاء: توقيف وتشغيل، ونموذج لكل واحد، ووكيل واحد يكفي', async () => {
  const id = (await page.evaluate(() => window.jisr.profiles.list())).find((p) => p.name === 'كلود').id
  const m = (role, reviews = false) => ({ profileId: id, role, job: '', reviews })
  await page.evaluate((team) => window.jisr.settings.set({ team, duoKind: 'sequential', duoRounds: 1, teamTalk: 'all' }), [m('المبرمج'), m('المصمم'), m('المراجع', true)])
  await page.reload()
  await page.waitForSelector('.app')
  await fresh()
  await page.locator('.chips').getByRole('button', { name: 'الفريق', exact: true }).click()
  const panel = page.getByRole('complementary', { name: 'الوكلاء' })
  await panel.waitFor()
  const side = await panel.boundingBox()
  assert.equal(side.x, 0, 'على اليسار')
  await panel.getByRole('switch', { name: 'تشغيل المصمم' }).click()
  await panel.getByRole('button', { name: 'إعدادات المبرمج' }).click()
  await panel.getByLabel('نموذج المبرمج').selectOption('claude-opus-5-5')
  await panel.getByLabel('جهد المبرمج').selectOption('high')
  // إصدار ثاني من اللوحة نفسها.
  await panel.getByRole('button', { name: 'إعدادات المراجع' }).click()
  await panel.getByLabel('نموذج المراجع').selectOption('+')
  await page.getByRole('dialog').getByRole('textbox').fill('sonnet 5')
  await page.getByRole('dialog').getByRole('button', { name: 'استخدمه' }).click()
  await until(page, async () => (await window.jisr.bootstrap()).settings.team[2].model === 'claude-sonnet-5')
  assert.match(await panel.innerText(), /٢ من ٣ يشتغلون/)
  assert.deepEqual(await contrastFailures(page), [])

  const chats = () => log(claudeFake).filter((l) => l.kind === 'chat').map((l) => l.args[l.args.indexOf('--model') + 1] + '/' + (l.args.includes('--effort') ? l.args[l.args.indexOf('--effort') + 1] : ''))
  const n = chats().length
  await page.locator('#message').fill('سووا صفحة')
  await page.getByRole('button', { name: 'إرسال' }).click()
  await page.waitForSelector('.duo-prompt')
  await waitIdle(page)
  assert.deepEqual(chats().slice(n), ['claude-opus-5-5/high', 'claude-sonnet-5/'], 'المصمم موقّف ما اشتغل')
  assert.match(await page.locator('.lane-role').first().textContent(), /Opus 5\.5 · عالي/)

  // كلهم موقّفين: ما يرسل ويقول ليش. ووكيل واحد يشتغل لحاله.
  await panel.getByRole('switch', { name: 'تشغيل المراجع' }).click()
  await panel.getByRole('switch', { name: 'تشغيل المبرمج' }).click()
  await panel.getByText('كل الوكلاء موقّفين').waitFor()
  await page.locator('#message').fill('لحالك')
  await page.getByRole('button', { name: 'إرسال' }).click()
  await toast(/كل الوكلاء موقّفين/)
  await panel.getByRole('switch', { name: 'تشغيل المبرمج' }).click()
  await page.getByRole('button', { name: 'إرسال' }).click()
  await page.waitForFunction(() => document.querySelectorAll('.run').length === 2)
  await waitIdle(page)
  const last = log(claudeFake).filter((l) => l.kind === 'chat').at(-1).prompt
  assert.ok(last.endsWith('لحالك') && !last.includes('أنت في فريق من 1'), last)

  await panel.getByRole('button', { name: 'اقفل لوحة الوكلاء' }).click()
  await panel.waitFor({ state: 'detached' })
  await page.locator('.duo-bar').getByRole('button', { name: 'الوكلاء' }).click()
  await panel.waitFor()
})

test('ما صار أي خطأ', () => {
  assert.deepEqual([j.problems, mainErrors(j.mainLog)], [[], []])
})
