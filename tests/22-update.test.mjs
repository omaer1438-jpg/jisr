// قسم «التحديث» في الإعدادات، وأزرار Gemini و Muse. المتصفح وهمي، بدون أي اتصال.

import { after, before, test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { contrastFailures } from './helpers/checks.mjs'
import { mainErrors, root, startJisr } from './helpers/app.mjs'

let j, page
before(async () => {
  j = await startJisr()
  page = j.page
})
after(() => j?.close())

const open = async (tab) => {
  await page.reload()
  await page.waitForSelector('.app')
  await page.getByRole('button', { name: 'الإعدادات' }).first().click()
  await page.locator('.tab-btn', { hasText: tab }).click()
}

test('التحديث: رقم نسختك، والزر يفتح ملف التثبيت في المتصفح', async () => {
  await j.app.evaluate(({ shell }) => {
    globalThis.opened = []
    shell.openExternal = async (url) => void globalThis.opened.push(url)
  })
  await open('التحديث')
  const { version } = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'))
  await page.locator('.own-version', { hasText: version }).waitFor()
  assert.deepEqual(await contrastFailures(page), [])
  await page.getByRole('button', { name: 'حمّل آخر نسخة' }).click()
  await page.getByRole('button', { name: 'وش الجديد؟' }).click()
  // الاسم لازم يطابق ملف التثبيت المنشور، وإلا الرابط ما يفتح.
  const file = /artifactName: (\S+)/.exec(readFileSync(join(root, 'electron-builder.yml'), 'utf8'))[1]
  const releases = 'https://github.com/omaer1438-jpg/jisr/releases/latest'
  assert.deepEqual(await j.app.evaluate(() => globalThis.opened), [`${releases}/download/${file}`, releases])
})

test('Gemini و Muse بأسمائهم في الحسابات، وGemini ينضاف بلصق المفتاح بس', async () => {
  await open('الحسابات والتحويل')
  await page.getByRole('button', { name: 'أضف Muse (مفتاح من Meta)' }).waitFor()
  await page.getByRole('button', { name: 'أضف Gemini (مفتاح من Google)' }).click()
  assert.match(await page.locator('.rights').innerText(), /© 2026 Omar Al Olayan[\s\S]*جميع الحقوق محفوظة/)
  const form = page.locator('.add-form')
  await form.locator('input[type="password"]').fill('AIzaSyD-good-key-000000000000000000000')
  assert.deepEqual(await contrastFailures(page), [])
  await form.getByRole('button', { name: 'تحقق وأضف' }).click()
  await page.locator('.toast', { hasText: 'أضفت Gemini · شخصي' }).waitFor()
})

test('ما صار أي خطأ', () => {
  assert.deepEqual([j.problems, mainErrors(j.mainLog)], [[], []])
})
