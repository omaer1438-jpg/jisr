// الواجهة الإنجليزية: كل شاشة بدون كلمة عربية من جسر، والاتجاه من اليسار، والرجوع للعربي. لا ذكاء اصطناعي حقيقي.

import { after, before, test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { registerHooks } from 'node:module'
import { contrastFailures } from './helpers/checks.mjs'
import { mainErrors, root, sleep, startJisr, until } from './helpers/app.mjs'

registerHooks({
  resolve(s, c, next) {
    try {
      return next(s, c)
    } catch (e) {
      if (s.startsWith('.')) return next(`${s}.ts`, c)
      throw e
    }
  }
})
const { handoffIn } = await import('../src/shared/handoff.ts')

let j, page
const fake = mkdtempSync(join(tmpdir(), 'jisr-fake-claude-'))
const options = { seed: null, claude: join(root, 'tests/helpers/fake-claude.mjs'), fake }
const again = async () => {
  await j.close({ keep: true })
  j = await startJisr({ ...options, dir: j.base, mock: j.mock })
  page = j.page
}
before(async () => {
  j = await startJisr(options)
  page = j.page
})
after(async () => {
  await j?.close()
  await j?.mock.close()
  rmSync(fake, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 })
  if (j) rmSync(j.base, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 })
})

/** كل نص عربي باقي: الظاهر، والتلميحات، وأسماء الأزرار. */
const arabicLeft = () =>
  page.evaluate(() => {
    const AR = /[\u0600-\u06ff«»]/
    const out = []
    const w = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT)
    while (w.nextNode()) if (AR.test(w.currentNode.data) && !w.currentNode.parentElement.closest('[lang=ar], .reply-body')) out.push(w.currentNode.data)
    for (const e of document.querySelectorAll('*')) for (const a of ['aria-label', 'title', 'placeholder', 'alt', 'aria-valuetext']) if (AR.test(e.getAttribute(a) ?? '')) out.push(`${a}=${e.getAttribute(a)}`)
    // (رد الخادم الوهمي عربي، فما ينحسب.) اسم اللغة مكتوب بالثنتين عمدًا.
    return [document.title, ...out].filter((t) => AR.test(t) && t !== 'Language · اللغة')
  })
/** ما يطلع شيء برا عرض النافذة. */
const overflow = () => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)
const clean = async (where) => {
  assert.deepEqual(await arabicLeft(), [], where)
  assert.ok((await overflow()) <= 0, `${where}: طالع برا`)
}
const button = (name, o = {}) => page.getByRole('button', { name, exact: true, ...o })

test('زر English في أول شاشة يحفظ اللغة ويقفل عشان يفتح بها', async () => {
  assert.equal(await page.evaluate(() => document.documentElement.dir), 'rtl')
  const closed = j.app.waitForEvent('close')
  await button('English').click()
  await closed
  await again()
  assert.deepEqual(await page.evaluate(() => [document.documentElement.dir, document.documentElement.lang, document.title, window.jisr.language]), ['ltr', 'en', 'Jisr', 'en'])
  await clean('أول شاشة')
  assert.deepEqual(await contrastFailures(page), [])
})

test('أسماء جسر الجاهزة تتبع اللغة', async () => {
  assert.deepEqual(await page.evaluate(async () => (await window.jisr.bootstrap()).groups.map((g) => g.name)), ['General'])
})

test('الإعدادات كلها إنجليزي، مع الحسابات والمهام والأوامر', async () => {
  await page.evaluate(async () => {
    await window.jisr.profiles.add({ provider: 'anthropic', name: 'Work', apiKey: 'sk-ant-test-work-0000000000000000' })
    await window.jisr.profiles.add({ provider: 'openai', name: 'Personal', apiKey: 'sk-test-good-key-1234567890' })
    await window.jisr.commands.set({ name: 'review', content: 'Review the code' })
  })
  await page.reload()
  await page.waitForSelector('.app')
  await button('Settings').click()
  for (const tab of ['Accounts and switching', 'Hidden instructions', 'Schedule and resume', 'Plugins', 'Language · اللغة', 'Update']) {
    await button(tab).click()
    await page.waitForTimeout(500)
    await clean(tab)
    assert.deepEqual(await contrastFailures(page), [], tab)
  }
  await button('Accounts and switching').click()
  for (const link of [/Link a Claude subscription/, /Link a ChatGPT subscription/, /Link a Gemini account/, /Link a Muse account/, /API key/]) {
    await page.getByRole('button', { name: link }).first().click()
    await page.waitForTimeout(300)
    await clean(String(link))
    await page.getByRole('button', { name: 'Cancel', exact: true }).last().click()
  }
})

test('القائمة الجانبية على اليسار، والقوائم والنوافذ إنجليزي', async () => {
  await button('Back to chats').click()
  const side = await page.locator('.sidebar').boundingBox()
  assert.equal(Math.round(side.x), 0)
  await button('Attach').click()
  await clean('الإرفاق')
  await page.keyboard.press('Escape')
  await page.keyboard.press('Control+k')
  await page.getByRole('dialog').waitFor()
  await clean('البحث')
  await page.keyboard.press('Escape')
  await page.getByRole('dialog').waitFor({ state: 'detached' })
})

test('رد كامل: النموذج يوصله كلام جسر بالإنجليزي، والعنوان والأزرار إنجليزي', async () => {
  await page.locator('#message').fill('hello')
  await button('Send').click()
  await page.locator('.reply').first().waitFor()
  await until(page, () => !document.querySelector('.send-stop'))
  await clean('بعد الرد')
  assert.ok(!/[\u0600-\u06ff«»]/.test(JSON.stringify(j.mock.chats().at(-1).body)), 'كلام عربي راح مع الطلب')
  await page.locator('.new-chat').click()
  await page.waitForFunction(() => document.querySelector('.header-title')?.textContent === 'New chat')
})

test('الفريق إنجليزي، ووكلاؤه وأدوارهم', async () => {
  await page.keyboard.press('Control+Shift+KeyH')
  await page.locator('.agents, .agent-add').first().waitFor()
  await clean('الوكلاء')
  await page.locator('.agent-add').first().click()
  await clean('قائمة الأدوار')
  await page.keyboard.press('Escape')
})

test('«if your limit ends, switch to…» تنفهم بالإنجليزي، والكلام العادي لا', () => {
  const P = (id, provider, name) => ({ id, provider, name, kind: 'plan', hasKey: true })
  const all = [P('c', 'anthropic', 'Work'), P('g', 'openai', 'Personal'), P('m', 'google', 'Home')]
  const to = (t) => handoffIn(t, all[0], all)?.to?.id ?? null
  assert.equal(to('Build the page. If your limit runs out, switch to ChatGPT'), 'g')
  assert.equal(to('Once you hit the weekly limit, switch to @ChatGPT'), 'g')
  assert.equal(to('when the usage ends continue on Gemini'), 'm')
  for (const t of ['If your limit runs out, do not switch to ChatGPT', 'If the rain stops, go to the park', 'when the user hits the limit, show a message', 'When the API hits its rate limit, switch to GPT-4o-mini as a fallback model.', 'if your limit runs out, switch to GPT-4o-mini', 'when the server reaches its usage limit, switch to Gemini', 'switch to ChatGPT']) assert.equal(to(t), null, t)
})

test('الرجوع للعربي من الإعدادات يرجّع كل شيء', async () => {
  await page.locator('.composer textarea').fill('half written')
  // حساب ينربط الآن: اللغة تنتظره، وما تقطع عليه.
  const adding = page.evaluate(() => window.jisr.plans.signIn({ provider: 'anthropic', name: 'New' }).catch(() => 'stopped'))
  await sleep(500)
  assert.match(await page.evaluate(() => window.jisr.setLanguage('ar').then(() => '', (e) => String(e.message))), /being linked/)
  await page.evaluate(() => window.jisr.plans.cancel())
  assert.equal(await adding, 'stopped')
  await button('Settings').click()
  await button('Language · اللغة').click()
  const closed = j.app.waitForEvent('close')
  await button('العربية').click()
  await closed
  const log = [j.problems, mainErrors(j.mainLog)]
  await again()
  // اللي كتبته وما أرسلته رجع مكانه.
  // حتى لو المحادثة فاضية وانحذفت عند التشغيل.
  await until(page, () => document.querySelector('.composer textarea')?.value === 'half written')
  assert.deepEqual(await page.evaluate(async () => [document.documentElement.dir, document.title, ...(await window.jisr.bootstrap()).groups.map((g) => g.name)]), ['rtl', 'جسر', 'عام'])
  await button('الإعدادات').waitFor()
  assert.deepEqual([log, j.problems, mainErrors(j.mainLog)], [[[], []], [], []])
})
