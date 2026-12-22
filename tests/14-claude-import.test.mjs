// «شغلك من Claude»: مجلد ‎.claude كامل، ملف مضغوط، ملف مفرد، وتصدير claude.ai فيه مشاريع. كله وهمي.

import { after, before, test } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { contrastFailures } from './helpers/checks.mjs'
import { zip } from './helpers/exports.mjs'
import { ID, mainErrors, replies, sendMessage, sleep, startJisr, waitIdle } from './helpers/app.mjs'

const box = realpathSync.native(mkdtempSync(join(tmpdir(), 'jisr-claude-')))
const home = join(box, 'home')
const claude = join(home, '.claude')
const library = join(home, 'Jisr', 'claude')
const put = (path, text) => {
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(path, typeof text === 'string' ? text : JSON.stringify(text))
}
const skill = (name, description, body = 'body', extra = '') => `---\nname: ${name}\ndescription: ${description}\n${extra}---\n\n${body}\n`

const HUMAN = { kind: 'human' }
const chat = (cwd, title, ask = 'ابنِ لي لعبة') =>
  [
    { type: 'queue-operation', operation: 'enqueue' },
    { type: 'user', uuid: 'u0', cwd, isMeta: true, message: { role: 'user', content: 'داخلية' }, timestamp: '2026-12-01T10:00:00Z' },
    { type: 'user', uuid: 'u1', cwd, origin: HUMAN, message: { role: 'user', content: `<ide_opened_file>x.ts</ide_opened_file>${ask}` }, timestamp: '2026-12-01T10:00:01Z' },
    { type: 'assistant', uuid: 'a1', cwd, message: { role: 'assistant', model: 'claude-opus-5-5', content: [{ type: 'thinking', thinking: 'سر' }, { type: 'text', text: 'أبدأ الحين.' }] }, timestamp: '2026-12-01T10:00:02Z' },
    { type: 'user', uuid: 'u2', cwd, message: { role: 'user', content: [{ type: 'tool_result', content: 'نتيجة أداة' }] }, timestamp: '2026-12-01T10:00:03Z' },
    { type: 'assistant', uuid: 'a2', cwd, message: { role: 'assistant', model: 'claude-opus-5-5', content: [{ type: 'text', text: 'خلصت اللعبة.' }] }, timestamp: '2026-12-01T10:00:04Z' },
    { type: 'user', uuid: 'u3', cwd, origin: { kind: 'task-notification' }, message: { role: 'user', content: 'إشعار' }, timestamp: '2026-12-01T10:00:05Z' },
    { type: 'user', uuid: 'u4', cwd, isSidechain: true, message: { role: 'user', content: 'وكيل فرعي' }, timestamp: '2026-12-01T10:00:06Z' },
    { type: 'custom-title', customTitle: title }
  ]
    .map((l) => JSON.stringify(l))
    .join('\n')

before(() => {
  // أسرار لازم ما تنتسخ أبدًا
  put(join(claude, '.credentials.json'), { token: 'SECRET-TOKEN' })
  put(join(home, '.claude.json'), { oauthAccount: { email: 'SECRET@x' }, mcpServers: { studio: { command: 'node', args: ['studio.mjs'] }, remote: { type: 'http', url: 'https://mcp.example.com' } } })
  put(join(claude, 'CLAUDE.md'), 'رد بالعربي دائمًا.')
  // سكيل المستخدم، ومعه ملف ثانٍ وملف سر ورابط لبرا
  put(join(claude, 'skills', 'my-skill', 'SKILL.md'), skill('my-skill', '>-\n  يسوي الشغل\n  بطريقتي', 'اتبع ref.md ثم $ARGUMENTS'))
  put(join(claude, 'skills', 'my-skill', 'docs', 'ref.md'), 'المرجع السري للمهارة')
  put(join(claude, 'skills', 'my-skill', '.env'), 'SECRET-ENV=1')
  put(join(box, 'outside', 'private.txt'), 'برا')
  symlinkSync(join(box, 'outside'), join(claude, 'skills', 'my-skill', 'link'), 'junction')
  // سكيلز متزامنة من Anthropic: وحدة مفتوحة الرخصة، ووحدة ممنوعة، ووحدة بدون رخصة
  const synced = join(claude, 'skills', 'synced', 'acct')
  put(join(synced, 'manifest.json'), { skills: [{ name: 'pdf', source: 'anthropic' }, { name: 'closed', source: 'anthropic' }, { name: 'bare', source: 'anthropic-example' }, { name: 'mine', source: 'custom' }] })
  put(join(synced, 'pdf', 'SKILL.md'), skill('pdf', 'PDF files'))
  put(join(synced, 'pdf', 'LICENSE.txt'), 'Apache License\nVersion 2.0')
  put(join(synced, 'closed', 'SKILL.md'), skill('closed', 'x'))
  put(join(synced, 'closed', 'LICENSE.txt'), '© 2025 Anthropic, PBC. All rights reserved.')
  put(join(synced, 'bare', 'SKILL.md'), skill('bare', 'x'))
  put(join(synced, 'mine', 'SKILL.md'), skill('mine', 'سكيل سويته في claude.ai'))
  // إضافة بنسختين: الأحدث تفوز، والمخفية ما تنحسب
  for (const [dir, v] of [['kit', '1.9.0'], ['kit~g2', '1.10.0'], ['.staging/kit', '9.0.0']]) {
    const p = join(claude, 'plugins', 'synced', 'acct', dir)
    put(join(p, '.claude-plugin', 'plugin.json'), { name: 'kit', version: v })
    put(join(p, 'skills', 'polish', 'SKILL.md'), skill('polish', `Polish text v${v}`, 'شغّل ${CLAUDE_PLUGIN_ROOT}/run.mjs'))
    put(join(p, 'skills', 'my-skill', 'SKILL.md'), skill('my-skill', 'same name'))
    put(join(p, 'commands', 'ship.md'), '---\ndescription: Ship it\n---\nانشر: $ARGUMENTS')
    put(join(p, 'hooks', 'hooks.json'), {})
    put(join(p, '.mcp.json'), { mcpServers: { kitserver: { command: 'node', args: ['${CLAUDE_PLUGIN_ROOT}/server.mjs'] }, cloud: { type: 'http', url: 'https://x.example' } } })
  }
  put(join(claude, 'plugins', 'synced', 'acct', 'guard', '.claude-plugin', 'plugin.json'), { name: 'guard' })
  put(join(claude, 'plugins', 'synced', 'acct', 'guard', 'hooks', 'hooks.json'), {})
  put(join(claude, 'plugins', 'marketplaces', 'm', 'other', '.claude-plugin', 'plugin.json'), { name: 'not-installed' })
  put(join(claude, 'commands', 'review.md'), 'راجع الكود')
  put(join(claude, 'agents', 'tester.md'), skill('tester', 'Tests things', 'اختبر', 'tools: Read\n'))
  // مشروعان: مجلد لعبة، والشغل العام من مجلد المستخدم
  put(join(claude, 'projects', 'E--Games-MyGame', 's1.jsonl'), chat('E:\\Games\\MyGame', 'لعبتي'))
  put(join(claude, 'projects', 'E--Games-MyGame', 'memory', 'MEMORY.md'), '- [اللون](color.md)')
  put(join(claude, 'projects', 'E--Games-MyGame', 'memory', 'color.md'), 'يحب اللون الأخضر')
  put(join(claude, 'projects', 'D--Old-MyGame', 's3.jsonl'), chat('D:\\Old\\MyGame', '<wake reason="mention"> <mess', '@"C:\\x\\uploads\\a b.png" <wake reason="mention">\n<message trigger="true" from="human" id="x">صلّح الصورة &#39;الآن&#39;<attachment kind="image" name="a"></attachment></message>\n<message from="agent">لا</message><system-note>x</system-note></wake>'))
  put(join(claude, 'projects', 'D--Old-MyGame', 'memory', 'MEMORY.md'), '- [قديم](old.md)')
  put(join(claude, 'projects', 'D--Old-MyGame', 'memory', 'old.md'), 'النسخة القديمة')
  put(join(claude, 'projects', 'C--Users-x', 's2.jsonl'), chat(home, 'عام'))
})

let j, page
before(async () => {
  j = await startJisr({ env: { USERPROFILE: home, HOME: home } })
  page = j.page
})
after(async () => {
  await j?.close()
  await sleep(200)
  rmSync(box, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 })
})

const card = () => page.locator('.plugin-card', { hasText: 'شغلك من Claude' }).first()
const openCard = async () => {
  if (await page.locator('.app').count()) await page.getByRole('button', { name: 'الإعدادات' }).click()
  await page.getByRole('button', { name: 'الإضافات', exact: true }).click()
  await card().waitFor()
}
const openChat = async () => {
  if (!(await page.locator('.app').count())) await page.getByRole('button', { name: 'رجوع للمحادثات' }).click()
  await page.locator('.app').waitFor()
}
const pick = (path) =>
  j.app.evaluate(({ dialog }, path) => {
    dialog.showOpenDialog = async () => ({ canceled: !path, filePaths: path ? [path] : [] })
  }, path)
const scan = (from) => page.evaluate((from) => window.jisr.extras.claudeScan(from), from)
const add = (parts) => page.evaluate((parts) => window.jisr.extras.claudeAdd(parts), parts)
const say = async (text) => {
  await sendMessage(page, text)
  await waitIdle(page)
  return (await replies(page)).at(-1).text
}
const body = () => j.mock.chats().at(-1).body
const use = (input) => `[use:use_skill ${JSON.stringify(input)}]`
const tree = (dir) => (existsSync(dir) ? readdirSync(dir, { recursive: true }).map((f) => String(f).replace(/\\/g, '/')) : [])

test('يقرأ مجلد Claude ويقول وش لقى، وما ينسخ شيء قبل موافقتك', async () => {
  await openCard()
  await card().getByRole('button', { name: 'من Claude على هذا الجهاز' }).click()
  await card().locator('.claude-found').waitFor()
  const text = await card().textContent()
  assert.match(text, /الإضافات: ١، السكيلز والأوامر: ٥/)
  assert.match(text, /خوادم MCP: ٢/)
  assert.match(text, /Claude Code: ٣/)
  assert.match(text, /رخصتها ما تسمح بالنسخ: (closed، bare|bare، closed)/)
  assert.match(text, /موصلات ويب: remote، cloud/)
  assert.match(text, /hooks[\s\S]*كلها كذا: guard/)
  assert.deepEqual(await contrastFailures(page), [])
  await sleep(400)
  if (process.env.JISR_SHOT) await page.screenshot({ path: process.env.JISR_SHOT })
  assert.deepEqual(tree(library), [])
})

test('يضيفها كلها: الأحدث، بدون أسرار ولا روابط، والخوادم متوقفة', async () => {
  await card().getByRole('button', { name: 'أضفها' }).click()
  await card().locator('.claude-done').waitFor()
  const said = await card().locator('.claude-done').textContent()
  assert.ok(!/ما انضاف/.test(said), said)
  const files = tree(library)
  assert.ok(files.includes('skills/my-skill/docs/ref.md'))
  assert.ok(files.includes('commands/review.md') && files.includes('agents/tester.md'))
  assert.ok(!files.some((f) => /\.env|link|closed|bare|credentials|\.new-|not-installed/.test(f)), files.join('\n'))
  assert.match(readFileSync(join(library, 'plugins', 'kit', 'skills', 'polish', 'SKILL.md'), 'utf8'), /v1\.10\.0/)
  for (const f of files.filter((f) => /\.\w+$/.test(f))) assert.ok(!/SECRET/.test(readFileSync(join(library, f), 'utf8')), f)

  const x = await page.evaluate(() => window.jisr.extras.get())
  assert.deepEqual(x.plugins.map((p) => [p.id, p.on]).sort(), [['kitserver', false], ['studio', false]])
  assert.ok(x.plugins.find((p) => p.id === 'kitserver').command.includes(join(library, 'plugins', 'kit')))
  assert.deepEqual(x.packs.map((p) => [p.kind, p.name]), [['skill', 'mine'], ['skill', 'my-skill'], ['skill', 'pdf'], ['command', 'review'], ['agent', 'tester'], ['plugin', 'kit'], ['notes', 'MyGame']])
  assert.equal((await page.evaluate(() => window.jisr.bootstrap())).settings.globalPrompt, 'رد بالعربي دائمًا.')
  assert.ok(existsSync(join(claude, 'skills', 'my-skill', '.env')), 'الأصل ما تغير')
  assert.deepEqual(await contrastFailures(page), [])
})

test('مشاريع Claude Code: كلامك وكلام Claude فقط، وكل مشروع مجموعة، والتكرار ما يضاعف', async () => {
  const read = () =>
    page.evaluate(async () => {
      const b = await window.jisr.bootstrap()
      const g = b.groups.find((x) => x.name === 'MyGame')
      const all = await window.jisr.threads.list(g.id, 0, 10)
      const t = all.find((x) => x.title === 'لعبتي')
      return { count: g.count, general: b.groups.filter((x) => x.name === 'Claude Code').length, titles: all.map((x) => x.title).sort(), messages: (await window.jisr.threads.get(t.id)).messages.map((m) => [m.role, m.content]) }
    })
  const expected = { count: 2, general: 1, titles: ["صلّح الصورة 'الآن'", 'لعبتي'].sort(), messages: [['user', 'ابنِ لي لعبة'], ['assistant', 'أبدأ الحين.\n\nخلصت اللعبة.']] }
  assert.deepEqual(await read(), expected)
  // مجموعة المشروع تعرف مجلده، وشكلها غير. الشغل العام ما له مجلد.
  const folders = await page.evaluate(async () => {
    const b = await window.jisr.bootstrap()
    return { game: b.groups.find((x) => x.name === 'MyGame').folder, general: b.groups.find((x) => x.name === 'Claude Code').folder }
  })
  assert.match(folders.game, /^[DE]:\\(Games|Old)\\MyGame$/)
  assert.equal(folders.general, null)
  const back = page.getByRole('button', { name: 'رجوع للمحادثات' })
  if (await back.isVisible()) await back.click()
  const game = page.locator('.group-btn', { hasText: 'MyGame' })
  assert.equal(await game.getAttribute('title'), folders.game)
  assert.equal(await game.locator('svg').first().getAttribute('class').then((c) => /folder-code/.test(c)), true)
  await game.click({ button: 'right' })
  await page.getByRole('menuitem', { name: 'اسمح بقراءة مجلد المشروع' }).waitFor()
  await page.keyboard.press('Escape')
  await scan('here')
  const { lines } = await add(['skills', 'servers', 'chats', 'memories', 'instructions'])
  assert.ok(lines.includes('محادثات Claude Code: لا جديد فيها.'), lines.join('\n'))
  assert.ok(lines.includes('تعليمات CLAUDE.md موجودة عندك من قبل.'))
  assert.deepEqual(await read(), expected)
})

test('أي حساب يقرأ السكيل وملفه والذاكرة، وما يطلع برا مجلده', async () => {
  await openChat()
  for (const id of [ID.cw, ID.gpt]) {
    await page.evaluate((id) => window.jisr.settings.set({ activeProfileId: id }), id)
    await page.reload()
    await page.waitForSelector('.app')
    await page.locator('.new-chat').click()
    assert.match(await say(use({ name: 'my-skill' })), /استخدم سكيل[\s\S]*اتبع ref\.md[\s\S]*docs\/ref\.md/)
    const t = body().tools.map((x) => x.function ?? x).find((x) => x.name === 'use_skill')
    assert.match(t.description, /- my-skill: يسوي الشغل بطريقتي/)
    assert.match(t.description, /- kit:my-skill: same name/)
    assert.ok(!/closed|bare/.test(t.description))
  }
  assert.match(await say(use({ name: 'my-skill', file: 'docs/ref.md' })), /المرجع السري للمهارة/)
  assert.match(await say(use({ name: 'notes-MyGame', file: 'color.md' })), /يحب اللون الأخضر/)
  assert.match(await say(use({ name: 'notes-MyGame' })), /اللون[\s\S]*قديم|قديم[\s\S]*اللون/)
  assert.match(await say(use({ name: 'notes-MyGame', file: 'old.md' })), /النسخة القديمة/)
  for (const file of ['../../../../.claude.json', join(home, '.claude.json'), '..\\mine\\SKILL.md']) {
    assert.match(await say(use({ name: 'my-skill', file })), /no such file/, file)
  }
})

test('«/» يقترح السكيلز، وتعليماتها تدخل الرد نفسه مع كلامك', async () => {
  await page.locator('#message').fill('/sh')
  await page.locator('.chip', { hasText: '/ship' }).click()
  assert.equal(await page.locator('#message').inputValue(), '/ship ')
  await say('/ship النسخة الثانية')
  assert.match(JSON.stringify(body()), /Follow these instructions[\s\S]*انشر: النسخة الثانية/)
  await say('/polish')
  assert.ok(JSON.stringify(body()).includes(JSON.stringify(join(library, 'plugins', 'kit')).slice(1, -1)), 'مسار الإضافة انكتب مكان المتغير')
})

test('الإيقاف يشيلها من الحسابات، والحذف يشيل نسخة جسر فقط', async () => {
  await openCard()
  await card().getByRole('switch', { name: 'إضافة kit' }).click()
  await page.waitForFunction(async () => (await window.jisr.extras.get()).packs.find((p) => p.name === 'kit').on === false)
  await card().getByRole('button', { name: 'احذف my-skill' }).click()
  await page.getByRole('button', { name: 'احذفها', exact: true }).click()
  await card().getByRole('button', { name: 'احذف my-skill' }).waitFor({ state: 'detached' })
  assert.ok(!existsSync(join(library, 'skills', 'my-skill')) && existsSync(join(claude, 'skills', 'my-skill', 'SKILL.md')))
  await openChat()
  await say('مرحبا')
  const t = JSON.stringify(body().tools)
  assert.ok(!/polish|my-skill/.test(t) && /tester/.test(t))
})

test('ملف مضغوط: سكيل داخل مجلد، ويتنظف مكانه المؤقت. وملف ما فيه شيء أو خربان: رسالة واضحة', async () => {
  const file = join(box, 'thing.skill')
  writeFileSync(file, zip({ 'thing/SKILL.md': skill('thing', 'من ملف'), 'thing/a/b.txt': 'داخل', 'thing/.env': 'SECRET' }))
  await pick(file)
  const temps = () => readdirSync(tmpdir()).filter((n) => n.startsWith('jisr-claude-') && /-.*-.*-.*-.*-/.test(n)).length
  const before = temps()
  assert.deepEqual((await scan('file')).skills, ['thing'])
  assert.equal(temps(), before + 1)
  await add(['skills'])
  assert.equal(temps(), before)
  assert.deepEqual(tree(join(library, 'skills', 'thing')).sort(), ['SKILL.md', 'a', 'a/b.txt'])

  await pick(null)
  assert.equal(await scan('file'), null)
  const empty = join(box, 'empty.zip')
  writeFileSync(empty, zip({ 'x.txt': 'x' }))
  await pick(empty)
  await assert.rejects(scan('file'), /ما لقيت فيه شيء من Claude/)
  writeFileSync(empty, 'broken')
  await assert.rejects(scan('file'), /ما قدرت أفتح هذا الملف/)
  await assert.rejects(add(['skills']), /اختر الملف من جديد/)
  assert.equal(temps(), before)
})

test('تصدير claude.ai: كل مشروع مجموعة بتعليماته ومحادثاته، وملفاته تقرأها الحسابات', async () => {
  const file = join(box, 'export.zip')
  const message = (uuid, sender, text) => ({ uuid, sender, text, content: [{ type: 'text', text }], created_at: '2026-11-01T00:00:00Z' })
  writeFileSync(
    file,
    zip({
      'conversations.json': JSON.stringify([{ uuid: 'c1', name: 'خطة الوجبات', project_uuid: 'p1', created_at: '2026-11-01T00:00:00Z', updated_at: '2026-11-01T00:00:00Z', chat_messages: [message('m1', 'human', 'وش آكل؟'), message('m2', 'assistant', 'سلطة.')] }]),
      'projects.json': JSON.stringify([{ uuid: 'p1', name: 'الصحة', prompt_template: 'أنت مدرب صحة.', docs: [{ filename: 'وزني.txt', content: '٨٠ كيلو' }] }, { uuid: 'p2', name: 'مثال', is_starter_project: true }]),
      'memories.json': JSON.stringify([{ conversations_memory: 'يحب القهوة', project_memories: { p1: 'هدفه ٧٥' } }])
    })
  )
  await pick(file)
  const found = await scan('file')
  assert.equal(found.export, true)
  const { lines, extras } = await add([])
  assert.match(lines[0], /استوردت ١ محادثة من Claude.*ومعها ١ من مشاريعك/)
  assert.deepEqual(extras.packs.filter((p) => p.kind === 'notes').map((p) => p.name).sort(), ['MyGame', 'claude-memory', 'الصحة'].sort())
  const g = await page.evaluate(async () => {
    const b = await window.jisr.bootstrap()
    const g = b.groups.find((x) => x.name === 'الصحة')
    return { prompt: g.prompt, threads: (await window.jisr.threads.list(g.id, 0, 10)).map((t) => t.title), starter: b.groups.some((x) => x.name === 'مثال') }
  })
  assert.deepEqual(g, { prompt: 'أنت مدرب صحة.', threads: ['خطة الوجبات'], starter: false })
  assert.match(await say(use({ name: 'notes-الصحة', file: 'وزني.txt' })), /٨٠ كيلو/)
})

test('ما صار أي خطأ', () => {
  assert.deepEqual([j.problems, mainErrors(j.mainLog)], [[], []])
})
