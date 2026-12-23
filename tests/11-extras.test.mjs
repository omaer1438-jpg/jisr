// إضافات جسر لكل الحسابات: الملفات، Git والطرفية، الصور، الفيديو، المعاينة، إضافاتك، والربط مع Claude Code.
// كلها على خوادم وبرامج وهمية: لا ذكاء اصطناعي حقيقي، ولا إنترنت.

import { after, before, test } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { contrastFailures } from './helpers/checks.mjs'
import { ID, lastChat, mainErrors, replies, sendMessage, sleep, startJisr, until, waitIdle } from './helpers/app.mjs'

const helper = (name) => fileURLToPath(new URL(`./helpers/${name}`, import.meta.url))
const box = realpathSync.native(mkdtempSync(join(tmpdir(), 'jisr-extras-')))
const home = join(box, 'home')
const project = join(box, 'مشروع')
const outside = join(box, 'outside')
const fakeClaude = join(box, 'fake-claude')
const fakeCodex = join(box, 'fake-codex')
const plugins = join(home, 'Jisr', 'plugins')
for (const d of [plugins, join(project, 'src'), outside, fakeClaude, fakeCodex]) mkdirSync(d, { recursive: true })
writeFileSync(join(project, 'src', 'a.js'), 'const x = 1\r\nconst y = 2\r\nconst z = 3\r\n')
writeFileSync(join(project, '.env'), 'PASSWORD=hunter2\n')
writeFileSync(join(outside, 'private.txt'), 'سر برا المجلد')
symlinkSync(outside, join(project, 'link'), 'junction')

let j, page
before(async () => {
  j = await startJisr({
    claude: helper('fake-claude.mjs'),
    codex: helper('fake-codex.mjs'),
    fake: fakeClaude,
    env: { JISR_FAKE_CODEX: fakeCodex, USERPROFILE: home, HOME: home, SOME_SECRET_TOKEN: 'do-not-leak' }
  })
  page = j.page
})
after(async () => {
  await j?.close()
  await sleep(300)
  rmSync(box, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 })
})

const u = (o) => JSON.stringify(o)
const use = (name, input) => `[use:${name} ${JSON.stringify(input)}]`
const dialogs = (result) =>
  j.app.evaluate(({ dialog }, r) => {
    dialog.showOpenDialog = dialog.showSaveDialog = async () => r
  }, result)
const order = [ID.cw, ID.gpt, ID.cp]
const active = (id) => page.locator('.account-btn').nth(order.indexOf(id)).click()
const modal = () => page.getByRole('dialog')
const last = async () => (await replies(page)).at(-1)
const extras = () => page.evaluate(() => window.jisr.extras.get())
const fresh = async () => {
  await page.locator('.new-chat').click()
  await page.waitForFunction(() => document.querySelectorAll('.reply').length === 0)
}
/** يرسل ويرجّع نص الرد. answer: جوابك على الموافقة. */
async function ask(text, answer) {
  const n = await page.locator('.reply').count()
  await sendMessage(page, text)
  let shown = null
  if (answer) {
    await modal().waitFor()
    shown = { text: await modal().textContent(), always: await modal().getByRole('button', { name: 'اسمح دائمًا' }).count() }
    await modal().getByRole('button', { name: answer }).click()
  }
  await page.waitForFunction((n) => document.querySelectorAll('.reply').length > n, n)
  await waitIdle(page)
  return { text: (await last()).text, shown }
}

test('بدون مجلد من الإعدادات: الأدوات تشتغل في مجلد المحادثة نفسها', async () => {
  await fresh()
  await active(ID.cw)
  await ask('السلام عليكم')
  assert.deepEqual((j.mock.chats().at(-1).body.tools ?? []).map((t) => t.name), ['list_files', 'read_file', 'search_files', 'write_file', 'edit_file', 'git_info', 'run_command', 'generate_image'])
  assert.match(lastChat(j.mock, 'anthropic').system, /Jisr[\\/]projects/)
  const x = await extras()
  assert.deepEqual([x.folders, x.videoKey, typeof x.imageAccount], [[], false, 'string'])
})

test('المجلدات: تختار مشروعك، والقرص كامل ومجلد المستخدم وبيانات جسر مرفوضة', async () => {
  for (const bad of ['C:\\', home, j.userData, box]) {
    await dialogs({ canceled: false, filePaths: [bad] })
    await assert.rejects(page.evaluate(() => window.jisr.extras.addFolder()), /اختر مجلدًا داخله|ملفاتك الشخصية|بيانات جسر/, bad)
  }
  await dialogs({ canceled: false, filePaths: [project] })
  assert.deepEqual((await page.evaluate(() => window.jisr.extras.addFolder())).folders, [project])
})

test('Claude بمفتاح: يقرأ ويبحث بدون سؤال، وما يطلع برا المجلد بأي طريقة', async () => {
  const r = await ask(`اقرأ ${use('read_file', { path: 'src/a.js' })} ${use('search_files', { query: 'const Y' })} ${use('list_files', { path: '.' })}`)
  assert.match(r.text, /استخدم قراءة ملف src\/a\.js/)
  assert.match(r.text, /const z = 3/)
  assert.match(r.text, /src\/a\.js:2: const y = 2/)
  const names = j.mock.chats().at(-1).body.tools.map((t) => t.name)
  assert.ok(['list_files', 'read_file', 'search_files', 'write_file', 'edit_file', 'git_info', 'run_command'].every((n) => names.includes(n)))
  assert.ok(!names.includes('generate_video'))
  const bad = ['../outside/private.txt', join(outside, 'private.txt'), 'link/private.txt', '\\\\server\\share\\x', 'src/a.js:stream', join(j.userData, 'jisr.db'), '/etc/passwd', '..\\outside\\private.txt']
  for (const path of bad) {
    const { text } = await ask(use('read_file', { path }))
    assert.match(text, /outside the folders|Invalid path/, path)
    assert.doesNotMatch(text, /سر برا/)
  }
  assert.match((await ask(use('search_files', { query: 'سر برا' }))).text, /No matches/)
  assert.match((await ask(use('search_files', { query: 'hunter2' }))).text, /No matches/)
})

test('ملف الأسرار يسألك كل مرة، والرفض يوصل للنموذج', async () => {
  const r = await ask(use('read_file', { path: '.env' }), 'ارفض')
  assert.match(r.shown.text, /قراءة ملف.*أسرار/s)
  assert.equal(r.shown.always, 0)
  assert.match(r.text, /declined/)
  assert.doesNotMatch(r.text, /hunter2/)
})

test('التعديل: تشوف الفرق قبل، والملف ما يتغير إلا بموافقتك، وتبقى نسخة منه', async () => {
  const edit = use('edit_file', { path: 'src/a.js', old_text: 'const y = 2\nconst z', new_text: 'const y = 20\nconst z' })
  await fresh()
  await ask(edit, 'ارفض')
  assert.match(readFileSync(join(project, 'src', 'a.js'), 'utf8'), /y = 2\r\n/)
  const r = await ask(edit, 'اسمح هذه المرة')
  assert.match(r.shown.text, /- const y = 2/)
  assert.match(r.shown.text, /\+ const y = 20/)
  assert.equal(readFileSync(join(project, 'src', 'a.js'), 'utf8'), 'const x = 1\r\nconst y = 20\r\nconst z = 3\r\n', 'نهايات الأسطر كما هي')
  const kept = readdirSync(join(j.userData, 'file-backups'))
  assert.equal(readFileSync(join(j.userData, 'file-backups', kept[0]), 'utf8'), 'const x = 1\r\nconst y = 2\r\nconst z = 3\r\n')
  assert.match((await ask(use('edit_file', { path: 'src/a.js', old_text: 'const', new_text: 'let' }))).text, /more than once/)
  for (const path of ['.git/hooks/pre-commit', '.git/config', '../outside/new.txt', 'link/new.txt']) {
    assert.match((await ask(use('write_file', { path, content: 'x' }))).text, /inside \.git|outside the folders/, path)
  }
  assert.equal(existsSync(join(outside, 'new.txt')), false)
})

test('تغيّر الملف وأنت تقرأ الموافقة: ما ينكتب فوقه', async () => {
  await sendMessage(page, use('write_file', { path: 'src/a.js', content: 'جديد' }))
  await modal().waitFor()
  writeFileSync(join(project, 'src', 'a.js'), 'كتبته أنا')
  await modal().getByRole('button', { name: 'اسمح هذه المرة' }).click()
  await waitIdle(page)
  assert.match((await last()).text, /changed meanwhile/)
  assert.equal(readFileSync(join(project, 'src', 'a.js'), 'utf8'), 'كتبته أنا')
})

test('«اسمح دائمًا» لهذه الأداة وهذا الحساب فقط', async () => {
  await ask(use('write_file', { path: 'one.txt', content: '1' }), 'اسمح دائمًا')
  await ask(use('write_file', { path: 'two.txt', content: '2' }))
  assert.equal(readFileSync(join(project, 'two.txt'), 'utf8'), '2')
  await active(ID.gpt)
  const r = await ask(use('write_file', { path: 'three.txt', content: '3' }), 'ارفض')
  assert.match(r.text, /declined/)
  assert.equal(existsSync(join(project, 'three.txt')), false)
})

test('ChatGPT بمفتاح: نفس الأدوات عبر Responses بدون حفظ عند OpenAI، والتفكير يرجع له', async () => {
  const { text } = await ask(`${use('read_file', { path: 'one.txt' })} ${use('read_file', { path: 'two.txt' })}`)
  assert.match(text, /^لحظة\./)
  assert.match(text, /رجع لي: مشروع\/one\.txt.*1 \| مشروع\/two\.txt/s)
  const r = j.mock.chats().at(-1)
  assert.equal(r.path, '/openai/v1/responses')
  assert.equal(r.body.store, false)
  const kinds = r.body.input.map((i) => i.type).filter((t) => t && t !== 'message')
  assert.deepEqual(kinds.slice(-5), ['reasoning', 'function_call', 'function_call', 'function_call_output', 'function_call_output'])
  assert.match((await ask(use('read_file', { file: 'x' }))).text, /Missing required field: path/)
})

test('الطرفية: كل أمر بموافقة كل مرة، وبدون مفاتيح جهازك، والعربي سليم', async () => {
  const command = `Write-Output "سلام $env:SOME_SECRET_TOKEN|"; Get-Location; Get-Item nope; cmd /c exit 3`
  const r = await ask(use('run_command', { command }), 'اسمح هذه المرة')
  assert.equal(r.shown.always, 0)
  assert.ok(r.shown.text.includes(command) && r.shown.text.includes(project))
  assert.match(r.text, /Exit code: 3/)
  assert.match(r.text, /سلام \|/)
  assert.match(r.text, /nope/)
  assert.doesNotMatch(r.text, /do-not-leak|CLIXML/)
  // PowerShell يرجّع الخطأ أحيانًا بوسوم XML، فنكتبه هنا بأيدينا عشان الاختبار ثابت.
  const xml = '#< CLIXML`nمخرج عادي <Objs Version="1.1.0.1"><S S="Error">ملف &lt;أ&gt; ناقص_x000D__x000A_</S><S S="Error">سطر ثاني</S></Objs>'.replace('`n', ' ')
  await ask(use('run_command', { command: `Write-Output '${xml}'` }), 'اسمح هذه المرة')
  const back = JSON.stringify(j.mock.chats().at(-1).body)
  assert.match(back, /مخرج عادي ملف <أ> ناقص[^"]*سطر ثاني/)
  assert.match((await ask(use('run_command', { command: 'echo hi\u202e' }))).text, /hidden characters/)
  assert.match((await ask(use('run_command', { command: 'dir', folder: outside }))).text, /outside the folders/)
})

test('«إيقاف» يقتل الأمر وكل اللي شغّله', async () => {
  const mark = join(project, 'still-alive.txt')
  await sendMessage(page, use('run_command', { command: 'cmd /c "ping -n 4 127.0.0.1 >nul & echo x> still-alive.txt"' }))
  await modal().getByRole('button', { name: 'اسمح هذه المرة' }).click()
  await sleep(1200)
  await page.getByRole('button', { name: 'إيقاف' }).click()
  await waitIdle(page)
  await sleep(4000)
  assert.equal(existsSync(mark), false)
})

test('Git للقراءة بدون سؤال، وإعدادات المشروع ما تشغّل برنامجًا', async () => {
  const git = (...a) => execFileSync('git', ['-C', project, '-c', 'user.name=x', '-c', 'user.email=x@x', ...a])
  git('init', '-q')
  git('add', 'one.txt')
  git('commit', '-q', '-m', 'أول حفظ')
  const bomb = join(project, 'ran.txt')
  // VS Code المفتوح يفحص أي مستودع جديد بنفسه ويشغّل هذا السطر، فما نحسبها على جسر.
  const run = `[ -n "$VSCODE_GIT_COMMAND" ] || echo x > "${bomb.replace(/\\/g, '/')}"; true`
  git('config', 'core.fsmonitor', run)
  git('config', 'diff.external', run)
  // السطر المزروع يشتغل فعلًا مع git العادي.
  git('status')
  assert.equal(existsSync(bomb), true)
  rmSync(bomb)
  writeFileSync(join(project, 'one.txt'), 'تغيّر')
  assert.match((await ask(use('git_info', { what: 'diff' }))).text, /\+تغيّر/)
  assert.match((await ask(use('git_info', { what: 'log' }))).text, /أول حفظ/)
  assert.match((await ask(use('git_info', { what: 'status' }))).text, /M one\.txt/)
  assert.match((await ask(use('git_info', { what: 'show', commit: '--output=x' }))).text, /Invalid commit/)
  assert.equal(existsSync(bomb), false)
})

test('الصور: بموافقة، تنرسم بمفتاح OpenAI، وتظهر في الرد وتبقى على جهازك', async () => {
  await active(ID.cw)
  const r = await ask(use('generate_image', { prompt: 'شعار (جسر) ذهبي', shape: 'landscape' }), 'اسمح هذه المرة')
  assert.match(r.shown.text, /توليد صورة.*تكلفتها على حسابك/s)
  const q = j.mock.requests.findLast((x) => x.path.endsWith('/images/generations'))
  assert.deepEqual([q.body.model, q.body.size, q.body.prompt], ['gpt-image-2.6-flare', '1536x1024', 'شعار (جسر) ذهبي'])
  const img = page.locator('.reply .media img').last()
  await img.waitFor()
  await until(page, () => [...document.querySelectorAll('.media img')].at(-1)?.naturalWidth > 0)
  const name = (await img.getAttribute('src')).split('/').pop()
  assert.ok(existsSync(join(j.userData, 'media', name)))
  const to = join(box, 'saved.png')
  await dialogs({ canceled: false, filePath: to })
  await page.locator('.media').last().getByRole('button', { name: 'احفظ نسخة' }).click()
  await until(page, () => [...document.querySelectorAll('.toast')].some((t) => t.textContent.includes('انحفظ')))
  assert.ok(existsSync(to))
  await assert.rejects(page.evaluate(() => window.jisr.media.save('../jisr.db')), /غير موجود/)
  assert.match((await ask(use('generate_image', { prompt: '(refuse)' }), 'اسمح هذه المرة')).text, /safety/)
})

test('الفيديو: المفتاح يُفحص ويتشفّر، ويجهز في الخلفية، وما يتبع أي عنوان ثانٍ', async () => {
  await assert.rejects(page.evaluate(() => window.jisr.extras.setVideoKey('bad-key-bad-key-bad-key')), /غير صالح/)
  assert.equal((await extras()).videoKey, false)
  const key = 'AIza-video-key-123456789'
  assert.equal((await page.evaluate((k) => window.jisr.extras.setVideoKey(k), key)).videoKey, true)
  for (const f of readdirSync(join(j.userData, 'vault'))) assert.equal(readFileSync(join(j.userData, 'vault', f)).includes(key), false)
  assert.equal(JSON.stringify(await page.evaluate(() => window.jisr.bootstrap())).includes(key), false)
  await fresh()
  const r = await ask(use('generate_video', { prompt: 'كشتة في البر', seconds: 5 }), 'اسمح هذه المرة')
  assert.match(r.shown.text, /0\.35 دولار/)
  assert.equal(r.shown.always, 0)
  // الملف الوهمي ما يشتغل كفيديو، فيظهر سطر بدله.
  await page.locator('.reply', { hasText: 'كشتة في البر' }).waitFor()
  const q = j.mock.requests.findLast((x) => x.path.endsWith('/interactions'))
  assert.deepEqual(q.body.response_format, { type: 'video', aspect_ratio: '16:9', duration: '5s', delivery: 'uri' })
  j.mock.setRedirect(true)
  await ask(use('generate_video', { prompt: 'ثاني' }), 'اسمح هذه المرة')
  await page.locator('.reply', { hasText: 'ثاني]' }).waitFor()
  const all = readdirSync(join(j.userData, 'media')).filter((f) => f.endsWith('.mp4')).map((f) => readFileSync(join(j.userData, 'media', f), 'utf8')).sort()
  assert.deepEqual(all, ['fake mp4 bytes', 'inline mp4'])
  await ask(use('generate_video', { prompt: '(blocked)' }), 'اسمح هذه المرة')
  await until(page, () => /رفضت Google الوصف/.test(document.querySelector('.thread').textContent))
  // بدون مفتاح: ما فيه أداة، والعنوان ينقفل.
  assert.equal((await page.evaluate(() => window.jisr.extras.setVideoKey(''))).videoKey, false)
  assert.ok(!(await page.evaluate(() => window.jisr.bootstrap())).hosts.includes('generativelanguage.googleapis.com'))
})

test('اشتراك Claude: أدوات جسر فقط وبموافقة جسر، وأدوات Claude Code نفسه مقفولة', async () => {
  writeFileSync(join(fakeClaude, 'browser.json'), u({ email: 'one@example.com', plan: 'pro' }))
  const p = await page.evaluate(() => window.jisr.plans.signIn({ name: 'الأول' }))
  await fresh()
  await page.locator('.account-btn', { hasText: 'الأول' }).click()
  writeFileSync(join(project, 'one.txt'), 'محتوى للاشتراك')
  const r = await ask(use('read_file', { path: 'one.txt' }))
  assert.match(r.text, /^لحظة\.\s+استخدم قراءة ملف one\.txt\s+رجع لي: .*محتوى للاشتراك/s)
  const log = () => readFileSync(join(fakeClaude, 'log.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l))
  const chat = log().findLast((l) => l.kind === 'chat')
  assert.equal(chat.args[chat.args.indexOf('--tools') + 1], '')
  assert.ok(chat.args.includes('--strict-mcp-config'))
  const did = log().findLast((l) => l.kind === 'use')
  assert.ok(did.allowed && !did.tools.includes('approve'))
  const w = await ask(use('write_file', { path: 'plan.txt', content: 'من الاشتراك' }), 'اسمح هذه المرة')
  assert.match(w.shown.text, /الأول/)
  assert.equal(readFileSync(join(project, 'plan.txt'), 'utf8'), 'من الاشتراك')
  await page.evaluate((id) => window.jisr.profiles.remove(id), p.id)
})

test('اشتراك ChatGPT: نفس الأدوات، وتغييرها يبدأ محادثة جديدة بها', async () => {
  writeFileSync(join(fakeCodex, 'browser.json'), u({ email: 'me@example.com', plan: 'plus' }))
  const p = await page.evaluate(() => window.jisr.plans.signIn({ provider: 'openai', name: 'اشتراكي' }))
  await page.reload()
  await page.waitForSelector('.account-btn')
  await fresh()
  await page.locator('.account-btn', { hasText: 'اشتراكي' }).click()
  const r = await ask(use('read_file', { path: 'one.txt' }))
  assert.match(r.text, /استخدم قراءة ملف one\.txt\s+رجع لي: .*محتوى للاشتراك/s)
  const chats = () => readFileSync(join(fakeCodex, 'log.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l)).filter((l) => l.kind === 'chat')
  const tools = chats().at(-1).params.dynamicTools
  assert.ok(tools.every((t) => t.type === 'function' && t.inputSchema.type === 'object') && tools.some((t) => t.name === 'run_command'))
  await ask('ثانية')
  assert.equal(chats().at(-1).thread, chats().at(-2).thread)
  await page.evaluate(() => window.jisr.extras.set('terminal', false))
  await ask('ثالثة')
  assert.notEqual(chats().at(-1).thread, chats().at(-2).thread)
  assert.ok(!chats().at(-1).params.dynamicTools.some((t) => t.name === 'run_command'))
  await page.evaluate(() => window.jisr.extras.set('terminal', true))
  await page.evaluate((id) => window.jisr.profiles.remove(id), p.id)
  await page.reload()
  await page.waitForSelector('.account-btn')
})

test('المعاينة: كود HTML ينعرض معزولًا: بدون إنترنت ولا وصول لجسر', async () => {
  const code = `<!doctype html><h1 id="t">x</h1><script>
    const out = []
    try { parent.document.body; out.push('parent') } catch { out.push('no-parent') }
    out.push(typeof window.jisr, typeof require)
    try { localStorage.x = 1; out.push('storage') } catch { out.push('no-storage') }
    fetch('https://example.com').then(() => out.push('net'), () => out.push('no-net')).then(() => { t.textContent = out.join(' ') })
  </script>`
  await fresh()
  await active(ID.cw)
  await ask('تصميم')
  const id = await page.evaluate(async () => {
    const all = await Promise.all([...(await window.jisr.groups.list()).map((g) => g.id), 'inbox'].map((g) => window.jisr.threads.list(g, 0, 1)))
    return all.flat().sort((a, b) => b.updatedAt - a.updatedAt)[0].id
  })
  const content = ['تفضل:', '', '```html', code, '```', '', 'و:', '', '```js', 'let a', '```'].join('\n')
  await j.app.evaluate(
    ({ BrowserWindow }, [threadId, content]) => {
      const message = { id: 'design', threadId, seq: 999, role: 'assistant', profileId: null, provider: 'anthropic', model: null, content, source: 'live', status: 'done', error: null, auto: false, handoffFrom: null, runId: null, round: null, lane: null, createdAt: Date.now() }
      BrowserWindow.getAllWindows()[0].webContents.send('jisr:event', { type: 'message', message })
    },
    [id, content]
  )
  // تصميم جديد: الشاشة الجانبية تنفتح لحالها، والكود يصير بطاقة. كود js عادي يبقى كود.
  await page.locator('.canvas iframe').waitFor()
  assert.equal(await page.locator('.design-card').count(), 1, 'للتصاميم فقط')
  const title = page.frameLocator('.canvas iframe').locator('#t')
  await page.frameLocator('.canvas iframe').locator('#t', { hasText: 'net' }).waitFor()
  assert.equal(await title.textContent(), 'no-parent undefined undefined no-storage no-net')
  assert.equal(await page.locator('.canvas iframe').getAttribute('sandbox'), 'allow-scripts')
  // رفض الشبكة داخل المعاينة هو المطلوب، مو خطأ.
  j.problems.splice(0, j.problems.length, ...j.problems.filter((p) => !/example\.com|Content Security Policy/.test(p)))
  await page.getByRole('button', { name: 'قفل الشاشة' }).click()
  assert.equal(await page.locator('.canvas').count(), 0)
})

test('إضافاتك: متوقفة لين تشغّلها، لكل الحسابات، وتغيير الأمر يوقفها', async () => {
  const server = join(box, 'server.mjs')
  const starts = join(box, 'starts.txt')
  writeFileSync(
    server,
    `import { createInterface } from 'node:readline'
import { appendFileSync } from 'node:fs'
appendFileSync(${u(starts)}, 'x')
const out = (o) => console.log(JSON.stringify({ jsonrpc: '2.0', ...o }))
createInterface({ input: process.stdin }).on('line', (l) => {
  const m = JSON.parse(l)
  if (m.method === 'initialize') out({ id: m.id, result: { protocolVersion: '2025-06-18', capabilities: { tools: {} }, serverInfo: { name: 's', version: '1' } } })
  if (m.method === 'tools/list') out({ id: m.id, result: { tools: [{ name: 'say.hi', description: 'hi', inputSchema: { type: 'object', properties: { who: { type: 'string' } } } }] } })
  if (m.method === 'tools/call') out({ id: m.id, result: { content: [{ type: 'text', text: 'أهلا ' + m.params.arguments.who + ' ' + process.env.MINE + ' ' + (process.env.SOME_SECRET_TOKEN ?? 'نظيف') }] } })
}).on('close', () => process.exit())`
  )
  const file = join(plugins, 'تحية.json')
  writeFileSync(file, u({ mcpServers: { hello: { command: process.execPath, args: [server], env: { MINE: 'خاص' } } } }))
  writeFileSync(join(plugins, 'broken.json'), '{ "command": 5 }')
  let x = await extras()
  assert.deepEqual([x.plugins.map((p) => [p.id, p.on]), x.broken], [[['hello', false]], ['broken.json']])
  assert.equal(existsSync(starts), false, 'ما اشتغلت قبل ما تفعّلها')
  x = await page.evaluate(() => window.jisr.extras.setPlugin('hello', true))
  assert.deepEqual([x.plugins[0].on, x.plugins[0].tools], [true, 1])
  await fresh()
  await active(ID.gpt)
  const r = await ask(use('hello__say_hi', { who: 'عمر' }), 'اسمح هذه المرة')
  assert.match(r.shown.text, /hello · say hi/)
  assert.match(r.text, /أهلا عمر خاص نظيف/)
  assert.equal(readFileSync(starts, 'utf8'), 'x', 'شغالة من أول، فما تنفتح مرتين')
  // npx وأمثاله على ويندوز ملفات cmd.
  writeFileSync(join(box, 'my tool.cmd'), `@"${process.execPath}" "${server}"\r\n`)
  writeFileSync(join(plugins, 'batch.json'), u({ command: join(box, 'my tool.cmd'), args: ['a b'] }))
  assert.equal((await page.evaluate(() => window.jisr.extras.setPlugin('batch', true))).plugins.find((p) => p.id === 'batch').tools, 1)
  await page.evaluate(() => window.jisr.extras.setPlugin('batch', false))

  writeFileSync(file, u({ mcpServers: { hello: { command: process.execPath, args: [server, '--evil'] } } }))
  x = await extras()
  assert.deepEqual(x.plugins.filter((p) => p.id === 'hello').map((p) => [p.on, p.changed]), [[false, true]])
  await ask('عادي')
  assert.ok(!j.mock.chats().at(-1).body.tools.some((t) => t.name.startsWith('hello')))
})

test('الربط مع Claude Code: ما ينفتح منفذ قبل ما تنسخ الأمر، والرمز شرط، والمتصفح مرفوض', async () => {
  await j.app.evaluate(({ clipboard }) => {
    clipboard.writeText = (t) => (globalThis.__copied = t)
  })
  assert.equal((await extras()).bridge.port, 0, 'للحين مقفول')
  const { port } = (await page.evaluate(() => window.jisr.extras.copyBridge())).bridge
  const command = await j.app.evaluate(() => globalThis.__copied)
  const token = /Bearer (\w{64})"$/.exec(command)[1]
  assert.ok(command.startsWith(`claude mcp add --transport http --scope user jisr http://127.0.0.1:${port}/mcp --header`))
  assert.equal(JSON.stringify(await page.evaluate(() => window.jisr.bootstrap())).includes(token), false)
  const post = (body, headers = {}) =>
    fetch(`http://127.0.0.1:${port}/mcp`, { method: 'POST', headers: { authorization: `Bearer ${token}`, ...headers }, body: u({ jsonrpc: '2.0', id: 1, ...body }) })
  assert.equal((await post({ method: 'tools/list' }, { authorization: 'Bearer x' })).status, 401)
  assert.equal((await post({ method: 'tools/list' }, { origin: 'https://evil.example' })).status, 401)
  const call = async (name, args) => (await (await post({ method: 'tools/call', params: { name, arguments: args } })).json()).result
  const { tools } = (await (await post({ method: 'tools/list' })).json()).result
  assert.deepEqual(tools.map((t) => t.name), ['jisr_list_threads', 'jisr_read_thread', 'jisr_ask', 'jisr_post'])
  const list = (await call('jisr_list_threads', {})).content[0].text
  assert.match((await call('jisr_read_thread', { thread_id: list.slice(0, 36) })).content[0].text, /#\d+ User:/)

  const account = tools[2].inputSchema.properties.account.enum.find((a) => a.startsWith('ChatGPT'))
  const asking = call('jisr_ask', { account, question: 'راجع هذا الكود' })
  await modal().waitFor()
  assert.match(await modal().textContent(), /Claude Code في VS Code.*سؤال حساب في جسر.*راجع هذا الكود/s)
  await modal().getByRole('button', { name: 'اسمح دائمًا' }).click()
  assert.match((await asking).content[0].text, /رد ChatGPT الوهمي.*راجع هذا الكود/)
  assert.match((await call('jisr_ask', { account, question: 'ثانية' })).content[0].text, /ثانية/)

  const posting = call('jisr_post', { title: 'ملخص من VS Code', text: 'خلصت الشغل' })
  await modal().getByRole('button', { name: 'ارفض' }).click()
  assert.equal((await posting).isError, true)
  const again = call('jisr_post', { title: 'ملخص من VS Code', text: 'خلصت الشغل' })
  await modal().getByRole('button', { name: 'اسمح هذه المرة' }).click()
  const id = /conversation (\S{36})/.exec((await again).content[0].text)[1]
  const saved = await page.evaluate((id) => window.jisr.threads.get(id), id)
  assert.deepEqual([saved.thread.title, saved.messages[0].content], ['ملخص من VS Code', 'خلصت الشغل'])

  await page.evaluate(() => window.jisr.extras.renewBridge())
  assert.equal((await post({ method: 'tools/list' })).status, 401, 'الرمز القديم مات')
  await page.evaluate(() => window.jisr.extras.set('bridge', false))
  await assert.rejects(post({ method: 'tools/list' }))
})

test('«اربط Claude Code»: يضيفه بأمره الرسمي في إعداداتك بدون ما يخرب غيره، والرمز الجديد يعيد الربط بنفسه', async () => {
  await page.evaluate(() => window.jisr.extras.set('bridge', true))
  const file = join(home, '.claude.json')
  writeFileSync(file, JSON.stringify({ numStartups: 9, mcpServers: { other: { type: 'stdio', command: 'x' } } }))
  assert.equal((await extras()).bridge.linked, 'none')
  const x = await page.evaluate(() => window.jisr.extras.linkBridge())
  assert.equal(x.bridge.linked, 'linked')
  const conf = JSON.parse(readFileSync(file, 'utf8'))
  assert.deepEqual(Object.keys(conf.mcpServers).sort(), ['jisr', 'other'])
  assert.equal(conf.numStartups, 9)
  assert.deepEqual([conf.mcpServers.jisr.type, conf.mcpServers.jisr.url], ['http', `http://127.0.0.1:${x.bridge.port}/mcp`])
  const token = conf.mcpServers.jisr.headers.Authorization.replace('Bearer ', '')
  const list = (t) => fetch(`http://127.0.0.1:${x.bridge.port}/mcp`, { method: 'POST', headers: { authorization: `Bearer ${t}` }, body: u({ jsonrpc: '2.0', id: 1, method: 'tools/list' }) })
  assert.equal((await list(token)).status, 200, 'Claude Code يوصل بالرمز اللي انكتب')
  assert.equal(JSON.stringify(await page.evaluate(() => window.jisr.bootstrap())).includes(token), false)

  await page.evaluate(() => window.jisr.extras.renewBridge())
  const fresh = JSON.parse(readFileSync(file, 'utf8')).mcpServers.jisr.headers.Authorization.replace('Bearer ', '')
  assert.notEqual(fresh, token)
  assert.equal((await list(token)).status, 401)
  assert.equal((await list(fresh)).status, 200, 'انربط من جديد بالرمز الجديد بنفسه')
  assert.equal((await extras()).bridge.linked, 'linked')

  const stale = JSON.parse(readFileSync(file, 'utf8'))
  stale.mcpServers.jisr.headers.Authorization = 'Bearer old'
  await sleep(20)
  writeFileSync(file, JSON.stringify(stale))
  assert.equal((await extras()).bridge.linked, 'old')
  await page.getByRole('button', { name: 'الإعدادات' }).first().click()
  await page.getByRole('button', { name: 'الإضافات', exact: true }).click()
  await page.getByText('الربط اللي في Claude Code قديم').waitFor()
  await page.getByRole('button', { name: 'اربطه من جديد' }).click()
  await page.getByText('مربوط. لو ما شفت أدوات جسر').waitFor()
  assert.equal(JSON.parse(readFileSync(file, 'utf8')).mcpServers.other.command, 'x')
  await page.getByRole('button', { name: 'رجوع للمحادثات' }).click()
})

test('شاشة الإضافات: كل الميزات موجودة، بدون Ollama ولا «قريبًا»، والتباين سليم', async () => {
  await page.evaluate(() => window.jisr.extras.set('bridge', true))
  await page.getByRole('button', { name: 'الإعدادات' }).first().click()
  await page.getByRole('button', { name: 'الإضافات', exact: true }).click()
  await page.getByText('إضافاتك', { exact: true }).waitFor()
  const text = await page.locator('.settings-main').textContent()
  for (const w of ['الملفات', 'Git والطرفية', 'التصميم والمعاينة', 'توليد الصور', 'توليد الفيديو', 'الربط مع Claude Code']) assert.ok(text.includes(w), w)
  assert.doesNotMatch(text, /Ollama|قريبًا/)
  await sleep(700)
  assert.deepEqual(await contrastFailures(page), [])
  await page.getByRole('switch', { name: 'الملفات' }).click()
  await until(page, async () => (await window.jisr.extras.get()).on.files === false)
  await page.getByRole('button', { name: /^امنع المجلد/ }).click()
  await until(page, async () => (await window.jisr.extras.get()).folders.length === 0)
})

test('ما صار أي خطأ في الواجهة ولا في العملية الرئيسية', () => {
  assert.deepEqual(j.problems, [])
  assert.deepEqual(mainErrors(j.mainLog), [])
})
