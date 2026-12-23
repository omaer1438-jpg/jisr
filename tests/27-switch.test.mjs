// تفتح محادثة جديدة وجسر يحدّث القائمة من المحادثة اللي قبلها: الجديدة تبقى هي المفتوحة، وردودها تطلع.
// العملية الرئيسية هنا تتأخر في الجواب متعمّدة، عشان السباق يصير كل مرة. خادم وهمي.

import { after, before, test } from 'node:test'
import assert from 'node:assert/strict'
import { ID, mainErrors, replies, sendMessage, sleep, startJisr, waitIdle } from './helpers/app.mjs'

let j, page
before(async () => {
  j = await startJisr()
  page = j.page
})
after(() => j?.close())

const title = () => page.locator('.header-title').textContent()
/** نفس الإشارة اللي ترسلها العملية الرئيسية بعد كل رد: القائمة تغيّرت. */
const changed = () => j.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].webContents.send('jisr:event', { type: 'threads' }))

/** يعلّق قراءة هذي المحادثة لين نفكّها. fail: ترجع بخطأ بدل الجواب. */
const hold = (id, fail = false) =>
  j.app.evaluate(({ ipcMain }, { id, fail }) => {
    const map = ipcMain._invokeHandlers
    const real = map.get('threads:get')
    globalThis.held = 0
    globalThis.free = null
    const gate = new Promise((r) => (globalThis.free = r))
    map.set('threads:get', async (e, ...a) => {
      if (a[0] !== id) return real(e, ...a)
      globalThis.held++
      await gate
      return fail ? real(e, 'ما فيه محادثة بهذا الرقم') : real(e, ...a)
    })
    globalThis.unhook = () => map.set('threads:get', real)
  }, { id, fail })
const isHeld = async () => {
  for (let i = 0; i < 100; i++) {
    if (await j.app.evaluate(() => globalThis.held > 0)) return
    await sleep(50)
  }
  assert.fail('ما وصل طلب القراءة')
}
const free = async () => {
  await j.app.evaluate(() => {
    globalThis.free()
    globalThis.unhook()
  })
  await sleep(500)
}
const openOld = async (name) => {
  await page.locator('.thread-btn', { hasText: name }).first().click()
  await page.waitForFunction((n) => document.querySelector('.header-title')?.textContent === n, name)
  await sleep(400)
}

for (const fail of [false, true]) {
  test(`محادثة جديدة وقت تحديث القائمة${fail ? '، والقديمة ما انقرت' : ''}: تبقى مفتوحة، والرد يطلع فيها`, async () => {
    await openOld('صفحة الترحيب')
    await hold(ID.welcome, fail)
    await changed()
    await isHeld()
    await page.locator('.new-chat').click()
    await page.waitForFunction(() => document.querySelector('.header-title')?.textContent === 'محادثة جديدة')
    await free()
    assert.equal(await title(), 'محادثة جديدة')
    await sendMessage(page, 'السلام عليكم')
    await page.waitForFunction(() => document.querySelectorAll('.reply').length === 1, null, { timeout: 8000 })
    await waitIdle(page)
    assert.equal((await replies(page)).length, 1)
    assert.equal(await page.locator('.msg-user').count(), 1)
  })
}

test('ما صار أي خطأ', () => {
  assert.deepEqual(j.problems, [])
  assert.deepEqual(mainErrors(j.mainLog), [])
})
