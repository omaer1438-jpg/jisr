// البناء من المحادثة: كل محادثة لها مجلد مشروع، والحسابات تكتب وتشغّل فيه. خوادم وهمية ومجلد مستخدم مؤقت.
// الأوامر «الخطرة» هنا ما تسوي شيء حتى لو اشتغلت بالغلط (‎-WhatIf أو عرض المساعدة).

import { after, before, test } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync, spawn } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { once } from 'node:events'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { contrastFailures } from './helpers/checks.mjs'
import { zip } from './helpers/exports.mjs'
import { ID, lastChat, mainErrors, replies, sendMessage, sleep, startJisr, until, waitIdle } from './helpers/app.mjs'

const box = realpathSync.native(mkdtempSync(join(tmpdir(), 'jisr-build-')))
const home = join(box, 'home')
const mine = join(box, 'my-project')
const projects = join(home, 'Jisr', 'projects')
for (const d of [home, mine]) mkdirSync(d, { recursive: true })
writeFileSync(join(mine, 'old.txt'), 'قديم')
writeFileSync(join(box, 'Pure Kit.zip'), zip({ 'Kit/PROMPT.md': '# ابنِ', 'Kit/src/app.js': 'console.log(1)\n', 'Kit/.git/hooks/pre-commit': 'x' }))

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

const use = (name, input) => `[use:${name} ${JSON.stringify(input)}]`
const modal = () => page.getByRole('dialog')
const order = [ID.cw, ID.gpt, ID.cp]
const active = (id) => page.locator('.account-btn').nth(order.indexOf(id)).click()
const fresh = async () => {
  await page.locator('.new-chat').click()
  await page.waitForFunction(() => document.querySelectorAll('.reply').length === 0)
}
const say = async (text, answer) => {
  const n = await page.locator('.reply').count()
  await sendMessage(page, text)
  let buttons = null
  if (answer) {
    await modal().waitFor()
    buttons = await modal().locator('.modal-actions button').allTextContents()
    await modal().getByRole('button', { name: answer }).click()
  }
  await page.waitForFunction((n) => document.querySelectorAll('.reply').length > n, n)
  await waitIdle(page)
  return { text: (await replies(page)).at(-1).text, buttons }
}
const onDisk = async (path) => {
  for (let i = 0; i < 60 && !existsSync(path); i++) await sleep(100)
  await sleep(200)
}
const threadId = () => page.evaluate(async () => (await window.jisr.threads.list('inbox', 0, 1))[0].id)
const work = async () => page.evaluate(async (id) => (await window.jisr.threads.get(id)).work, await threadId())
const made = () => (existsSync(projects) ? readdirSync(projects) : [])
const pickFolder = (dir) =>
  j.app.evaluate(({ dialog }, dir) => {
    dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [dir] })
  }, dir)

test('محادثة عادية: الأدوات جاهزة والحساب يعرف مجلده، وما ينعمل شيء على جهازك', async () => {
  await fresh()
  await active(ID.cw)
  await say('السلام عليكم')
  const c = lastChat(mock, 'anthropic')
  const tools = c.body.tools.map((t) => t.name)
  for (const t of ['write_file', 'edit_file', 'read_file', 'run_command']) assert.ok(tools.includes(t), t)
  assert.ok(!tools.includes('zip_extract'), 'بدون مرفق ما فيه فك')
  assert.match(c.system, /project folder on the user's Windows PC: .*Jisr[\\/]projects[\\/]project-\d{4}-\d{4}/)
  assert.match(c.system, /never say that you cannot create files or run commands/)
  assert.match(c.system, /The user approves commands/)
  assert.deepEqual(made(), [])
  assert.equal(await page.locator('.work-name').textContent(), 'المشروع')
})

test('يكتب بدون سؤال، والأمر يسأل مرة: «اسمح بكل الأوامر هنا»، والخطر يسأل دايمًا', async () => {
  await say(`ابنِ لي ${use('write_file', { path: 'src/a.txt', content: 'أهلا' })}`)
  const { folder, ready, level } = await work()
  assert.deepEqual([ready, level], [true, 'edits'])
  assert.equal(readFileSync(join(folder, 'src', 'a.txt'), 'utf8'), 'أهلا')
  assert.equal(await page.locator('.work-name').textContent(), folder.split(/[\\/]/).at(-1), 'الزر يعرض اسم المجلد على طول')

  const run = await say(use('run_command', { command: "Set-Content -Path b.txt -Value 'x'; (Get-Location).Path" }), 'اسمح بكل الأوامر هنا ولا تسألني')
  assert.deepEqual(run.buttons, ['اسمح هذه المرة', 'اسمح بكل الأوامر هنا ولا تسألني', 'ارفض'])
  assert.ok(existsSync(join(folder, 'b.txt')))
  assert.ok(run.text.includes(folder.split(/[\\/]/).at(-1)))
  assert.equal((await work()).level, 'full')

  await say(use('run_command', { command: "Set-Content -Path c.txt -Value 'x'" }))
  assert.ok(existsSync(join(folder, 'c.txt')), 'بدون سؤال')
  assert.match(lastChat(mock, 'anthropic').system, /never ask for permission/)

  for (const command of ['Remove-Item ..\\jisr-no-such-file -WhatIf', "Remove-Item 'C:\\jisr-no-such-file' -WhatIf", 'Stop-Process -Name jisr-no-such-process -WhatIf', 'shutdown /?', 'git push --dry-run no-such-remote']) {
    const r = await say(use('run_command', { command }), 'ارفض')
    assert.deepEqual(r.buttons, ['اسمح هذه المرة', 'ارفض'], command)
  }
  // الكتابة برا المجلد مرفوضة حتى مع السماح الكامل
  assert.match((await say(use('write_file', { path: join(box, 'no.txt'), content: 'x' }))).text, /outside the folders/)
  assert.ok(!existsSync(join(box, 'no.txt')))
})

test('السماح الكامل للمحادثة نفسها بس', async () => {
  await fresh()
  await say('مرحبا')
  assert.equal((await work()).level, 'edits')
})

test('ZIP: ينفك في مجلد باسمه، وما يستبدل ملفك، والحساب الثاني يكمل فيه', async () => {
  await fresh()
  await page.getByLabel('ملفات للإرفاق').setInputFiles(join(box, 'Pure Kit.zip'))
  await page.locator('.attached-item:not(.pulse)').first().waitFor()
  const first = await say(`كمّل البرنامج ${use('zip_extract', { from: 'Kit' })}`)
  const { folder } = await work()
  assert.match(folder, /Pure-Kit$/)
  assert.equal(readFileSync(join(folder, 'src', 'app.js'), 'utf8'), 'console.log(1)\n')
  assert.match(first.text, /Unpacked 2 files/)
  assert.ok(!existsSync(join(folder, '.git')))
  writeFileSync(join(folder, 'src', 'app.js'), 'تعديلي')
  assert.match((await say(use('zip_extract', { from: 'Kit' }))).text, /already existed and were kept/)
  assert.equal(readFileSync(join(folder, 'src', 'app.js'), 'utf8'), 'تعديلي')
  assert.match((await say(use('zip_extract', { from: 'Kit', to: '../..' }))).text, /outside the folders/)

  await say(`@ChatGPT كمّل ${use('write_file', { path: 'gpt.txt', content: 'هلا' })}`)
  assert.equal(readFileSync(join(folder, 'gpt.txt'), 'utf8'), 'هلا')
})

test('تنزيل الملفات من نص المحادثة: ملف واحد، أو المشروع كامل ZIP بدون الأسرار والمكتبات', async () => {
  const { folder } = await work()
  for (const d of ['dist', 'node_modules/x', '.git']) mkdirSync(join(folder, d), { recursive: true })
  const big = Buffer.alloc(300_000, 'برنامج ')
  writeFileSync(join(folder, 'dist', 'My-Setup.exe'), big)
  writeFileSync(join(folder, 'dist', 'createdump.exe'), 'x')
  for (const f of ['.env', 'node_modules/x/i.js', '.git/config']) writeFileSync(join(folder, f), 'SECRET')
  await page.locator('.reply').last().getByRole('button', { name: 'نزّل الملفات' }).click()
  const names = modal().locator('.out-files bdi')
  await names.first().waitFor()
  const seen = await names.allTextContents()
  assert.equal(seen[0], 'dist/My-Setup.exe', 'البرنامج الجاهز أول')
  assert.ok(seen.includes('gpt.txt') && !seen.some((x) => /env|node_modules|\.git/.test(x)), seen.join())
  assert.deepEqual(await contrastFailures(page), [])

  const down = join(j.base, 'downloads')
  writeFileSync(join(down, 'My-Setup.exe'), 'ملفك القديم')
  await modal().getByRole('button', { name: 'نزّل dist/My-Setup.exe' }).click()
  await onDisk(join(down, 'My-Setup (2).exe'))
  assert.deepEqual(readFileSync(join(down, 'My-Setup (2).exe')), big)
  assert.equal(readFileSync(join(down, 'My-Setup.exe'), 'utf8'), 'ملفك القديم', 'ما نكتب فوق ملفك')

  // obj مجلد بناء جنب مشروع .NET بس، وغيره شغل المستخدم
  for (const d of ['models/obj', 'app/obj']) mkdirSync(join(folder, d), { recursive: true })
  for (const f of ['models/obj/car.obj', 'app/obj/x.dll', 'app/a.csproj', 'empty.txt']) writeFileSync(join(folder, f), f === 'empty.txt' ? '' : f)
  // ملف كبير: ينضغط على دفعات. وملف مقفول ما يخرّب الباقي
  const huge = Buffer.concat(Array.from({ length: 48 }, (_, i) => (i % 2 ? randomBytes(1 << 20) : Buffer.alloc(1 << 20, i))))
  writeFileSync(join(folder, 'huge.dat'), huge)
  writeFileSync(join(folder, 'locked.db'), 'x'.repeat(5000))
  const lock = spawn('powershell.exe', ['-NoProfile', '-Command', "$f=[IO.File]::Open($env:LOCK,'Open','ReadWrite','None'); 'ok'; [Console]::In.ReadLine() | Out-Null; $f.Close()"], { env: { ...process.env, LOCK: join(folder, 'locked.db') } })
  await once(lock.stdout, 'data')

  await modal().getByRole('button', { name: 'نزّل المشروع كامل ZIP' }).click()
  const zipped = join(down, 'Pure-Kit.zip')
  await onDisk(zipped)
  await page.getByText(/ملف ما دخل/).waitFor()
  lock.stdin.write('\n')
  await once(lock, 'exit')
  // يفتحه ويندوز نفسه، والمحتوى نفس الأصل
  const to = join(box, 'unzipped')
  execFileSync('powershell.exe', ['-NoProfile', '-Command', 'Expand-Archive -LiteralPath $env:FROM -DestinationPath $env:TO'], { env: { ...process.env, FROM: zipped, TO: to } })
  assert.deepEqual(readFileSync(join(to, 'Pure-Kit', 'dist', 'My-Setup.exe')), big)
  assert.equal(readFileSync(join(to, 'Pure-Kit', 'src', 'app.js'), 'utf8'), 'تعديلي')
  assert.ok(readFileSync(join(to, 'Pure-Kit', 'huge.dat')).equals(huge), 'الكبير نفس الأصل')
  assert.equal(readFileSync(join(to, 'Pure-Kit', 'empty.txt'), 'utf8'), '')
  assert.ok(existsSync(join(to, 'Pure-Kit', 'models', 'obj', 'car.obj')))
  for (const f of ['.env', 'node_modules', '.git', 'app/obj', 'locked.db']) assert.ok(!existsSync(join(to, 'Pure-Kit', f)), f)
  assert.ok(!readdirSync(down).some((f) => f.endsWith('.part')))

  for (const bad of ['../../../secret.txt', '..', '', '.env', 'dist', 'C:/Windows/win.ini']) {
    const r = await page.evaluate(async ([id, name]) => window.jisr.work.save(id, name).then(() => 'نزل', () => 'رفض'), [await threadId(), bad])
    assert.equal(r, 'رفض', bad)
  }
  await modal().getByRole('button', { name: 'تمام' }).click()
})

test('محادثتين بنفس العنوان: كل وحدة لها مجلدها، قبل ما ينعمل شيء على القرص', async () => {
  const folders = []
  for (let i = 0; i < 2; i++) {
    await fresh()
    await say('React todo')
    folders.push((await work()).folder)
  }
  assert.match(folders[0], /React-todo$/)
  assert.match(folders[1], /React-todo-2$/)
})

test('نافذة المشروع: مجلد عندك، والصلاحية لهذه المحادثة بس إلا إذا طلبت، وتوقيف البناء', async () => {
  await pickFolder(mine)
  await page.locator('.work-btn').click()
  await modal().waitFor()
  assert.deepEqual(await contrastFailures(page), [])
  await modal().getByRole('button', { name: 'اختر مجلد مشروع عندك' }).click()
  await page.waitForFunction((d) => document.querySelector('.work-path')?.textContent === d, mine)
  await modal().getByRole('radio', { name: /يسألك قبل كل شيء/ }).click()
  await until(page, async (id) => (await window.jisr.threads.get(id)).work.level === 'ask', await threadId())
  await modal().getByRole('button', { name: 'تمام' }).click()
  const r = await say(use('write_file', { path: 'new.txt', content: 'x' }), 'ارفض')
  assert.ok(r.buttons.includes('ارفض'))
  assert.ok(!existsSync(join(mine, 'new.txt')))
  assert.match((await say(use('read_file', { path: 'old.txt' }))).text, /قديم/)

  await page.locator('.work-btn').click()
  await modal().getByRole('button', { name: 'وقّف البناء هنا' }).click()
  await modal().getByRole('button', { name: 'شغّل البناء هنا' }).waitFor()
  await modal().getByRole('button', { name: 'تمام' }).click()
  await say('سؤال عادي')
  const names = (lastChat(mock, 'anthropic').body.tools ?? []).map((t) => t.name)
  assert.ok(!names.includes('write_file') && !names.includes('run_command'))

  // اختيارك ما ينتقل لغيرها
  const first = await threadId()
  await fresh()
  await say('هلا')
  assert.equal((await work()).level, 'edits')
  // إلا إذا طلبته، وللجديدة بس
  await page.locator('.work-btn').click()
  await modal().getByRole('radio', { name: /سماح كامل/ }).click()
  await modal().getByRole('button', { name: 'خلّها تبدأ بـ«سماح كامل، لا يسألني»' }).click()
  await until(page, async () => (await window.jisr.work.usual()) === 'full')
  await modal().getByRole('button', { name: 'تمام' }).click()
  await fresh()
  await say('هلا')
  assert.equal((await work()).level, 'full')
  assert.equal(await page.evaluate(async (id) => (await window.jisr.threads.get(id)).work.level, first), 'ask', 'القديمة ما تغيرت')
  await page.evaluate((id) => window.jisr.work.level(id, 'edits', true), await threadId())
  await pickFolder(home)
  await assert.rejects(page.evaluate(async (id) => window.jisr.work.folder(id), await threadId()), /ملفاتك الشخصية/)
})

test('«إذا وقف اليوسج عندك رح للثاني»: ينحفظ للمحادثة، وينتقل وحده ويكمل من نفس المجلد', async () => {
  await page.evaluate(({ cw }) => window.jisr.routes.set({ from: cw, to: null, then: 'stop' }), { cw: ID.cw })
  await fresh()
  await active(ID.cw)
  await say(`ابنِ الموقع ${use('write_file', { path: 'index.html', content: 'هلا' })} وإذا وقف اليوسج عندك رح للثاني`)
  assert.equal((await work()).next, ID.gpt)
  assert.equal((await replies(page)).length, 1, 'الثاني ما يرد الآن')

  mock.setFail('anthropic', '429')
  await sendMessage(page, 'كمّل')
  await page.waitForFunction(() => document.querySelectorAll('.reply').length === 3)
  await waitIdle(page)
  mock.setFail('anthropic', null)
  assert.equal((await replies(page)).at(-1).who, 'ChatGPT · شخصي')
  assert.match(lastChat(mock, 'openai').messages.at(-1).content, /وقف وسط الشغل.*JISR-PROGRESS\.md/s)
})

test('الذكر في الشرط ما يخليه يرد الآن، ونفس الشركة تطلع زرًا بس، والكلام العادي ما ينحفظ', async () => {
  await fresh()
  await active(ID.cw)
  await say('@العمل اكتب خطة، ولو خلص الحد كمّل على @ChatGPT')
  assert.deepEqual((await replies(page)).map((r) => r.who), ['Claude · العمل'])
  assert.equal((await work()).next, ID.gpt)
  assert.match(lastChat(mock, 'anthropic').messages.at(-1).content, /يكمل ChatGPT · شخصي تلقائيًا/)
  await fresh()
  await say('إذا وقف المطر رح للبحر')
  assert.equal((await work()).next, null)
  await page.evaluate(async ([id, cp]) => window.jisr.work.next(id, cp), [await threadId(), ID.cp])
  mock.setFail('anthropic', '429')
  await sendMessage(page, 'كمّل')
  await page.waitForSelector('.failed-card .card-actions')
  await waitIdle(page)
  await sleep(500)
  assert.equal((await replies(page)).length, 2, 'ما انتقل وحده')
  mock.setFail('anthropic', null)
})

test('نقلت لحساب وما قدر: الأول يبقى ينتظر دوره، والمختار ما يتغير', async () => {
  await page.evaluate(({ cw, gpt }) => Promise.all([window.jisr.routes.set({ from: cw, to: null, then: 'wait' }), window.jisr.routes.set({ from: gpt, to: null, then: 'stop' })]), { cw: ID.cw, gpt: ID.gpt })
  await fresh()
  await active(ID.cw)
  mock.setFail('anthropic', '429')
  mock.setFail('openai', 'quota')
  await sendMessage(page, 'شغل')
  await until(page, async () => (await window.jisr.jobs.list()).length === 1)
  // المحاولات كل ٣٠٠ms تخفي الزر لحظة، فننقل بنفس الطلب اللي يرسله الزر
  const id = await threadId()
  await until(page, async ([id, gpt]) => window.jisr.chat.retry({ threadId: id, profileId: gpt }).then(() => true, () => false), [id, ID.gpt])
  await until(page, async (cw) => {
    const l = await window.jisr.jobs.list()
    return l.length === 1 && l[0].profileId === cw
  }, ID.cw)
  assert.equal(await page.evaluate(async () => (await window.jisr.bootstrap()).settings.activeProfileId), ID.cw)
  mock.setFail('anthropic', null)
  mock.setFail('openai', null)
  await until(page, async () => (await window.jisr.jobs.list()).length === 0)
  assert.deepEqual(mainErrors(j.mainLog), [])
  assert.deepEqual(j.problems, [])
})
