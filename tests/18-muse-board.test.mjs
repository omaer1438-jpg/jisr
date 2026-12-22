// Muse من Meta بمفتاح، وسبورات Obsidian لكل الحسابات.
// خادم وهمي مكان Meta ومخزن Obsidian مؤقت: لا ذكاء اصطناعي حقيقي، ولا إنترنت، وما نلمس مخزنك.

import { after, before, test } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { contrastFailures } from './helpers/checks.mjs'
import { ID, mainErrors, replies, sendMessage, sleep, startJisr, waitIdle } from './helpers/app.mjs'

const box = realpathSync.native(mkdtempSync(join(tmpdir(), 'jisr-muse-')))
const home = join(box, 'home')
const vault = join(box, 'مخزن')
const conf = join(box, 'obsidian.json')
mkdirSync(home, { recursive: true })
mkdirSync(join(vault, 'مشاريع'), { recursive: true })
mkdirSync(join(vault, '.obsidian'), { recursive: true })
writeFileSync(conf, JSON.stringify({ vaults: { a: { path: join(box, 'ما موجود'), ts: 1 }, b: { path: vault, ts: 2, open: true } } }))

// سبورة مضغوطة فاضية (قالب الإضافة نفسه)، وسبورة json فيها نص، بنهايات أسطر ويندوز.
const ZIPPED = 'N4KAkARALgngDgUwgLgAQQQDwMYEMA2AlgCYBOuA7hADTgQBuCpAzoQPYB2KqATLZMzYBXUtiRoIACyhQ4zZAHoFAc0JRJQgEYA6bGwC2CgF7N6hbEcK4OCtptbErHALRY8RMpWdx8Q1TdIEfARcZgRmBShcZQUebQBmAAZtAEYaOiCEfQQOKGZuAG0AXX4IXDg4AGUoqHFUUDBIdSy6iGJcUgBrdMaGQgQKACFcbE7lUmEOYgBhNnw2Um4IAGIAM3WNnshsEUDcgEla/WqJzoRZ+cWJZZSEW9utiB3SPahDrOHR8cmZuYWlqDkDjMOAdHJQR7PV7vfQAMUI+Hw1RgwSWgg8kN24Jh1XMnRgHDYtRObDOF3+13udyQ/G2WIORxJZwA6iR1ABpBAwJbZRxCfSYl7YxmA0kIABqHSsmgRam5Ej0wKiuUF0JFpwQyNREnRJFVwqyACVhMpJBxwvk0ClaU96W8jgB5UHYOXcFKJRI2qEGuGcKCw3D6BHy1AAVi9dphsL9lUIRjqPE94DpQoZWQAKlgoABBIjKLgSYKrCER1P2rLVDo5l5sCiSELEbgcISI0tqrIAUSm2ZrdYbSw6EyobZ9PaH6fgrQmQim+rTcPI2WN2tQzdbyYgzGwE0RAA1uAAORIAThtW53+AAmtwACwAdgAbNo76G7weUjxwxujGwDNwGr09AEEIdQpMmAC+I7zsaM7EOazCWug06zja4wkLG8bcImqGkOhtRwNwX69GhxAALJsMQCBdrgmjBI2aCrAQYQ4SQ5JXPUyaQIMcz0UhyiaLgAAUKR3qeqAiWJEnUKgyShgAlFskCGggygth0SykPxQmJje0k6XpiS6TJ2jyRAEFen8pDpmwcAAAp4ohAGQJk2S5EydRrvgtLOcErlQJ8YzIbxnneRAmhCKMCD+gi+BNi2XmcZuUB4jAAByRKaqKZxxeujQCMloxpRlAXfLBOX4OZG6rH61l2Q55VQVA7lOslnCISFVWLggylTEwhAcMo/6JTkNF0dwgIgaF2BEARaATQgoUcIGdTzaFwhQEQ5rjaQk2JfoHRnKQqXLdtu15RA+1dEw1G0QgvHzZVvR2AAVgg2B5JUS1wORlE3WNDFMQtG4jMljDWXMQ3nbAiBopk73sFwU1CMwUAGBOMNoB153zJFvGMfgzGJasEzHHDrUFqg+OE9joQ5vDYO/rFmPxY9kCOMwo3nH6WakTkQjcFTQO9DKUz9cotmBKsTA5GISwjbdjY2oQzCkSQcBsP1TVfXAYt/Xdp1C5AmhsJglRkwjP2tIqUT9Y8/VwEIUAACIIGYssSLgjtsI8zCSLWAASmuIQ9YCQXQqwIuE/7gSA4FAA'
const head = (tags) => ['---', '', 'excalidraw-plugin: parsed', `tags: [${tags}]`, '', '---', '', '# Excalidraw Data', '', '## Text Elements']
const zipped = [...head('excalidraw'), '%%', '## Drawing', '```compressed-json', ZIPPED.match(/.{1,512}/g).join('\n\n'), '```', '%%', ''].join('\n')
const oldText = { id: 'OldText1', type: 'text', x: 0, y: 0, width: 300, height: 25, text: 'شي قديم', originalText: 'شي قديم', fontSize: 20, fontFamily: 2, isDeleted: false }
const scene = { type: 'excalidraw', version: 2, source: 'x', elements: [oldText], appState: { theme: 'dark' }, files: { img1: { mimeType: 'image/png', id: 'img1' } } }
const plain = [...head('excalidraw, جسر'), 'شي قديم ^OldText1', '', '%%', '## Drawing', '```json', JSON.stringify(scene), '```', '%%', ''].join('\r\n')
writeFileSync(join(vault, 'مشاريع', 'خطة.excalidraw.md'), plain)
writeFileSync(join(vault, 'فاضية.excalidraw.md'), zipped)
writeFileSync(join(vault, '.obsidian', 'سرية.excalidraw.md'), zipped)
// مجلد مربوط داخل المخزن يودّي لبرا (OneDrive يسويها أحيانًا)
const outside = join(box, 'برا')
mkdirSync(outside, { recursive: true })
symlinkSync(outside, join(vault, 'رابط'), 'junction')
// سبورة فيها عنصر ناقص (بدون مقاس، وواحد بدون مكان) سواه برنامج ثاني
const broken = { ...scene, elements: [{ id: 'NoSize01', type: 'text', x: 10, y: 10, text: 'ناقص', isDeleted: false }, { id: 'NoPlace1', type: 'rectangle', isDeleted: false }] }
writeFileSync(join(vault, 'ناقصة.excalidraw.md'), [...head('excalidraw'), '%%', '## Drawing', '```json', JSON.stringify(broken), '```', '%%', ''].join('\n'))

let j, page, mock
before(async () => {
  j = await startJisr({ env: { USERPROFILE: home, HOME: home, JISR_TEST_OBSIDIAN: conf } })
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
const modal = () => page.getByRole('dialog')
const use = (name, input) => `[use:${name} ${JSON.stringify(input)}]`
const order = [ID.cw, ID.gpt, ID.cp]
const active = (id) => page.locator('.account-btn').nth(order.indexOf(id)).click()
const fresh = async () => {
  await page.locator('.new-chat').click()
  await page.waitForFunction(() => document.querySelectorAll('.reply').length === 0)
}
/** يرسل ويرجّع نص الرد. answer: جوابك على الموافقة، وقبله before يشتغل والسؤال مفتوح. */
async function ask(text, answer, beforeAnswer) {
  const n = await page.locator('.reply').count()
  await sendMessage(page, text)
  let shown = null
  if (answer) {
    await modal().waitFor()
    shown = await modal().textContent()
    if (beforeAnswer) await beforeAnswer()
    await modal().getByRole('button', { name: answer }).click()
  }
  await page.waitForFunction((n) => document.querySelectorAll('.reply').length > n, n)
  await waitIdle(page)
  return { text: (await last()).text, shown }
}
const board = (rel) => readFileSync(join(vault, rel), 'utf8')
const backups = () => (existsSync(join(home, 'Jisr', 'board-backups')) ? readdirSync(join(home, 'Jisr', 'board-backups')) : [])

test('إضافة Muse: المفتاح الغلط يترفض، والصحيح يجيب نماذج المحادثة بس، وأحدث Spark هو الأساسي', async () => {
  await page.getByRole('button', { name: 'الإعدادات' }).click()
  await page.getByRole('button', { name: 'إضافة حساب بمفتاح API' }).click()
  const form = page.locator('.add-form')
  await form.locator('select').selectOption('meta')
  assert.equal(await form.locator('input[placeholder="LLM_…"]').count(), 1)
  await form.locator('input').first().fill('ميوز')
  await form.locator('input[type="password"]').fill('sk-proj-notmeta1234567890')
  await form.getByRole('button', { name: 'تحقق وأضف' }).click()
  await toast(/^هذا لا يبدو مفتاح Muse\. مفاتيح Meta تبدأ بـ LLM_$/)
  await form.locator('input[type="password"]').fill('LLM_1_bad-bad-key-000')
  await form.getByRole('button', { name: 'تحقق وأضف' }).click()
  await toast(/^المفتاح غير صالح أو انتهت صلاحيته/)
  mock.reset()
  await form.locator('input[type="password"]').fill('LLM_0000000000000000_nx9abcdefLJY')
  await form.getByRole('button', { name: 'تحقق وأضف' }).click()
  await page.waitForFunction(async () => (await window.jisr.profiles.list()).some((p) => p.provider === 'meta'))
  const p = (await profiles()).find((x) => x.provider === 'meta')
  assert.deepEqual(p.models.map((m) => m.id), ['muse-spark-1.3', 'muse-spark-1.2', 'muse-ember-1.1'])
  assert.equal(p.model, 'muse-spark-1.3')
  assert.deepEqual(p.models[0].efforts, ['low', 'medium', 'high', 'xhigh', 'max'])
  assert.deepEqual(p.models[1].efforts, ['low', 'medium', 'high', 'xhigh'])
  const asked = mock.requests.filter((r) => r.provider === 'meta')
  assert.ok(asked.length > 0 && asked.every((r) => r.path === '/meta/v1/models' && r.key === 'LLM_0000000000000000_nx9abcdefLJY'), 'التحقق بقائمة النماذج بس، بدون محادثة')
  assert.equal(await page.evaluate(() => document.body.innerText.includes('LLM_0000000000000000')), false, 'المفتاح ما يطلع في الواجهة')
  await page.getByRole('button', { name: 'رجوع للمحادثات' }).click()
})

test('@Muse يرد باسمه ولونه، والطلب يروح لـ Meta بمفتاحه', async () => {
  await fresh()
  assert.equal(await page.locator('.chip', { hasText: '@Muse' }).count(), 1)
  assert.equal(await page.locator('.legend-item', { hasText: 'Muse' }).count(), 1)
  mock.reset()
  const r = await ask('@Muse وش رايك في الفكرة؟')
  assert.match(r.text, /رد Muse الوهمي/)
  assert.ok((await page.evaluate(() => window.jisr.bootstrap())).hosts.includes('api.meta.ai'), 'الإعدادات تبين اتصال Meta')
  const sent = mock.chats().filter((x) => x.provider === 'meta')
  assert.equal(sent.length, 1)
  assert.equal(sent[0].body.model, 'muse-spark-1.3')
  assert.ok(sent[0].path.startsWith('/meta/v1/'))
  assert.equal(mock.chats().filter((x) => x.provider !== 'meta').length, 0, 'ما راح لغيره')
  assert.deepEqual(await contrastFailures(page), [])
})

test('أدوات السبورة: تنعرض لكل حساب، والقائمة تشوف السبورات بدون إعدادات Obsidian', async () => {
  await fresh()
  await active(ID.cw)
  const r = await ask(`${use('board_list', {})} وش السبورات؟`)
  const tools = (mock.chats().at(-1).body.tools ?? []).map((t) => t.name)
  for (const t of ['board_list', 'board_read', 'board_add']) assert.ok(tools.includes(t), t)
  assert.match(r.text, /مشاريع\/خطة/)
  assert.match(r.text, /فاضية/)
  assert.doesNotMatch(r.text, /سرية/)
  assert.match((await last()).text, /سبورات Obsidian/)
})

test('القراءة بموافقتك، وما تطلع برا المخزن ولا تدخل .obsidian', async () => {
  await fresh()
  const r = await ask(`${use('board_read', { board: 'مشاريع/خطة' })} اقرأها`, 'اسمح هذه المرة')
  assert.match(r.shown, /مشاريع\/خطة/)
  assert.match(r.text, /شي قديم/)
  assert.match(r.text, /1 elements/)
  for (const bad of ['../home/x', '.obsidian/سرية', 'C:/Windows/x']) {
    const t = await ask(`${use('board_read', { board: bad })} اقرأ`)
    assert.match(t.text, /outside the vault|Invalid board name/, bad)
  }
  assert.equal(await modal().count(), 0)
})

test('الكتابة: تضيف تحت اللي فيها بدون ما تغيّره، ونسخة قبلها، والسبورة الجديدة تنسوى', async () => {
  await fresh()
  await active(ID.gpt)
  const before = board('مشاريع/خطة.excalidraw.md')
  const input = { board: 'مشاريع/خطة', heading: 'خطة الفريق', notes: [{ title: 'Claude', text: 'يكتب الخطة', color: 'blue' }, { text: 'ChatGPT يراجع' }, { text: 'Muse يرتب', color: 'purple' }], links: [[0, 1], [1, 2]] }
  const r = await ask(`${use('board_add', input)} اكتبها`, 'اسمح هذه المرة')
  assert.match(r.shown, /خطة الفريق/)
  assert.match(r.shown, /Muse يرتب/)
  assert.match(r.text, /Added 3 cards/)
  const after = board('مشاريع/خطة.excalidraw.md')
  assert.ok(after.includes('\r\n## Drawing\r\n'), 'نهايات الأسطر نفسها')
  assert.ok(after.includes('شي قديم ^OldText1'), 'القديم باقي')
  assert.ok(after.includes('\u200Fخطة الفريق ^'), 'العنوان في قسم النصوص بعلامة الاتجاه')
  const json = JSON.parse(/```json\r\n([\s\S]*?)\r\n```/.exec(after)[1])
  assert.deepEqual(json.elements[0], oldText, 'العنصر القديم ما تغيّر')
  assert.deepEqual(Object.keys(json.files), ['img1'], 'الصور باقية')
  const added = json.elements.slice(1)
  assert.equal(added.filter((e) => e.type === 'rectangle').length, 3)
  assert.equal(added.filter((e) => e.type === 'arrow').length, 2)
  assert.ok(added.every((e) => e.y > 25), 'تحت اللي موجود')
  const cards = added.filter((e) => e.type === 'rectangle')
  assert.ok(cards[0].x > cards[1].x && cards[1].x > cards[2].x, 'من اليمين لليسار')
  const copies = backups()
  assert.equal(copies.length, 1)
  assert.equal(readFileSync(join(home, 'Jisr', 'board-backups', copies[0]), 'utf8'), before, 'النسخة هي اللي قبل')

  // المضغوطة تنقرأ، والجديدة تنسوى في مجلد جديد
  await ask(`${use('board_add', { board: 'فاضية', notes: [{ text: 'أول بطاقة' }] })} اكتب`, 'اسمح هذه المرة')
  assert.ok(board('فاضية.excalidraw.md').includes('```json\n'), 'ترجع json والإضافة تضغطها')
  await ask(`${use('board_add', { board: 'جديد/سبورة الفكرة.excalidraw.md', notes: [{ text: 'فكرة' }] })} سو سبورة`, 'اسمح هذه المرة')
  const made = board('جديد/سبورة الفكرة.excalidraw.md')
  assert.match(made, /excalidraw-plugin: parsed/)
  assert.ok(made.includes('\u200Fفكرة ^'))
  assert.equal(backups().length, 2, 'الجديدة ما تحتاج نسخة')
})

test('مجلد مربوط لبرا المخزن مرفوض حتى للسبورة الجديدة، و``` في البطاقة ما يخرب السبورة، والعنصر الناقص ما يخرب المكان', async () => {
  await fresh()
  const out = await ask(`${use('board_add', { board: 'رابط/خطة', notes: [{ text: 'برا' }] })} اكتب`)
  assert.match(out.text, /outside the vault/)
  assert.deepEqual(readdirSync(outside), [])

  const code = 'مثال:\n```js\nconst x = `a`\n```'
  await ask(`${use('board_add', { board: 'فاضية', notes: [{ text: code }] })} اكتب`, 'اسمح هذه المرة')
  const read = await ask(`${use('board_read', { board: 'فاضية' })} اقرأ`, 'اسمح هذه المرة')
  assert.match(read.text, /const x = `a`/)
  assert.doesNotMatch(read.text, /could not be read/)

  await ask(`${use('board_add', { board: 'ناقصة', notes: [{ text: 'جديدة' }, { text: 'ثانية' }], links: [[0, 1]] })} اكتب`, 'اسمح هذه المرة')
  const json = JSON.parse(/```json\n([\s\S]*?)\n```/.exec(board('ناقصة.excalidraw.md'))[1])
  const added = json.elements.slice(2)
  assert.equal(added.length > 0, true)
  for (const e of added) for (const k of ['x', 'y', 'width', 'height']) assert.ok(Number.isFinite(e[k]), `${e.type}.${k}`)
  assert.ok(added.every((e) => e.y > 10), 'تحت العنصر اللي له مكان')
})

test('لو تغيّرت السبورة وأنت تقرأ الطلب (Muse عدّلها مثلًا) ما يكتب فوقها، والرفض ما يكتب شيء', async () => {
  await fresh()
  const path = join(vault, 'مشاريع', 'خطة.excalidraw.md')
  const input = { board: 'مشاريع/خطة', notes: [{ text: 'متأخرة' }] }
  let edited
  const r = await ask(`${use('board_add', input)} اكتب`, 'اسمح هذه المرة', async () => {
    edited = readFileSync(path, 'utf8').replace('شي قديم ^OldText1', 'عدّلها Muse ^OldText1')
    writeFileSync(path, edited)
  })
  assert.match(r.text, /board changed/)
  assert.equal(board('مشاريع/خطة.excalidraw.md'), edited)
  const n = backups().length
  const no = await ask(`${use('board_add', input)} اكتب`, 'ارفض')
  assert.match(no.text, /declined/)
  assert.equal(board('مشاريع/خطة.excalidraw.md'), edited)
  assert.equal(backups().length, n)
})

test('بطاقات غلط تترفض قبل السؤال، وطفي الإضافة يشيل الأدوات', async () => {
  await fresh()
  for (const bad of [{ board: 'x', notes: [] }, { board: 'x', notes: [{ text: 'a', color: 'red' }] }, { board: 'x', notes: [{ text: 'a' }], links: [[0, 5]] }, { board: 'x', notes: 'نص' }]) {
    const t = await ask(`${use('board_add', bad)} اكتب`)
    assert.match(t.text, /notes|color|Link|must be/, JSON.stringify(bad))
  }
  assert.equal(await modal().count(), 0)
  await page.evaluate(() => window.jisr.extras.set('obsidian', false))
  await ask('سلام')
  assert.equal((mock.chats().at(-1).body.tools ?? []).some((t) => t.name.startsWith('board_')), false)
  await page.evaluate(() => window.jisr.extras.set('obsidian', true))
  assert.deepEqual([j.problems, mainErrors(j.mainLog)], [[], []])
})
