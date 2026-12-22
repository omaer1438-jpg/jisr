// قسم GitHub في الإعدادات، وأزرار Gemini و Muse. مستودع مؤقت على القرص و gh وهمي، بدون أي اتصال.

import { after, before, test } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { contrastFailures } from './helpers/checks.mjs'
import { mainErrors, sleep, startJisr } from './helpers/app.mjs'

const box = mkdtempSync(join(tmpdir(), 'jisr-github-'))
const repo = join(box, 'repo')
const bare = join(box, 'remote', 'me', 'jisr.git')
const git = (cwd, ...a) => execFileSync('git', a, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim()
const visible = (v) => writeFileSync(join(box, 'gh.mjs'), `process.stdout.write(${JSON.stringify(v)})`)
const pushed = () => git(bare, 'log', '--format=%s', 'main').split('\n')

let j, page
before(async () => {
  mkdirSync(repo)
  mkdirSync(bare, { recursive: true })
  git(bare, 'init', '--bare', '-b', 'main')
  git(repo, 'init', '-b', 'main')
  for (const [k, v] of [['user.name', 't'], ['user.email', 't@example.com'], [`url.file:///${join(box, 'remote').replace(/\\/g, '/')}/.insteadOf`, 'https://github.com/'], ['core.autocrlf', 'false']]) git(repo, 'config', k, v)
  writeFileSync(join(repo, 'a.txt'), '1')
  git(repo, 'add', '-A')
  git(repo, 'commit', '-m', 'البداية')
  git(repo, 'remote', 'add', 'origin', 'https://github.com/me/jisr.git')
  git(repo, 'push', '-u', 'origin', 'main')
  j = await startJisr({ env: { JISR_TEST_REPO: repo, JISR_TEST_GH: join(box, 'gh.mjs') } })
  page = j.page
})
after(async () => {
  await j?.close()
  await sleep(300)
  rmSync(box, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 })
})

const open = async (tab) => {
  await page.reload()
  await page.waitForSelector('.app')
  await page.getByRole('button', { name: 'الإعدادات' }).first().click()
  await page.locator('.tab-btn', { hasText: tab }).click()
}

test('كل شي مرفوع: الزر مقفل. وبعد تغيير: يرفعه بضغطة', async () => {
  visible('PRIVATE')
  await open('GitHub')
  const main = page.locator('.settings-main')
  await main.getByText('كل شيء مرفوع.').waitFor()
  assert.match(await main.innerText(), /me\/jisr[\s\S]*البداية/)
  assert.equal(await main.getByRole('button', { name: 'ارفع آخر نسخة' }).isDisabled(), true)
  assert.deepEqual(await contrastFailures(page), [])

  writeFileSync(join(repo, 'b.txt'), '2')
  await open('GitHub')
  await main.getByText('ملفات متغيرة ما انرفعت: ١').waitFor()
  assert.deepEqual(pushed(), ['البداية'], 'ما يرفع لحاله')
  await main.getByRole('button', { name: 'ارفع آخر نسخة' }).click()
  await main.getByText('كل شيء مرفوع.').waitFor()
  assert.match(pushed()[0], /^تحديث جسر \d{4}-\d\d-\d\d$/)
})

test('مستودع عام: ما يرفع شي ويقول ليش', async () => {
  visible('PUBLIC')
  writeFileSync(join(repo, 'c.txt'), '3')
  const before = pushed().length
  await open('GitHub')
  await page.getByRole('button', { name: 'ارفع آخر نسخة' }).click()
  await page.locator('.toast', { hasText: 'المستودع مو خاص' }).waitFor()
  assert.equal(pushed().length, before)
  assert.match(git(repo, 'status', '--porcelain'), /c\.txt/)
})

test('عنوان رفع ثاني أو موقع يشبه GitHub: ما نعتبره مستودعك', async () => {
  visible('PRIVATE')
  const before = pushed().length
  const refused = async () => {
    assert.equal(await page.evaluate(() => window.jisr.github.status()), null)
    await assert.rejects(page.evaluate(() => window.jisr.github.push()))
  }
  git(repo, 'config', 'remote.origin.pushurl', 'https://github.com/other/open.git')
  await refused()
  git(repo, 'config', '--unset', 'remote.origin.pushurl')
  git(repo, 'config', '--add', 'remote.origin.url', 'https://github.com/other/open.git')
  await refused()
  for (const bad of ['https://notgithub.com/me/jisr.git', 'https://other.example/github.com/me/jisr.git']) {
    git(repo, 'config', '--replace-all', 'remote.origin.url', bad)
    await refused()
  }
  git(repo, 'config', '--replace-all', 'remote.origin.url', 'https://github.com/me/jisr.git')
  assert.equal((await page.evaluate(() => window.jisr.github.status())).repo, 'me/jisr')
  assert.equal(pushed().length, before)
})

test('Gemini و Muse بأسمائهم في الحسابات، وGemini ينضاف بلصق المفتاح بس', async () => {
  await open('الحسابات والتحويل')
  await page.getByRole('button', { name: 'أضف Muse (مفتاح من Meta)' }).waitFor()
  await page.getByRole('button', { name: 'أضف Gemini (مفتاح من Google)' }).click()
  assert.match(await page.locator('.rights').innerText(), /© 2026 Omar Al Olayan[\s\S]*جميع الحقوق محفوظة/)
  const form = page.locator('.add-form')
  assert.match(await form.innerText(), /شروط Google تمنع/)
  await form.locator('input[type="password"]').fill('AIzaSyD-good-key-000000000000000000000')
  assert.deepEqual(await contrastFailures(page), [])
  await form.getByRole('button', { name: 'تحقق وأضف' }).click()
  await page.locator('.toast', { hasText: 'أضفت Gemini · شخصي' }).waitFor()
})

test('ما صار أي خطأ', () => {
  assert.deepEqual([j.problems, mainErrors(j.mainLog)], [[], []])
})
