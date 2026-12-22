// محرك الصوت السريع: يشتغل إذا ملفاته كاملة، وإذا تعطّل ترجع الكتابة للمحرك الاحتياطي. بدون نموذج حقيقي.

import { after, before, test } from 'node:test'
import assert from 'node:assert/strict'
import { closeSync, ftruncateSync, mkdirSync, openSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { startJisr } from './helpers/app.mjs'
import { spell } from '../src/shared/voice.ts'

test('الكتابة بالمسودة: نفس النتيجة مهما كانت المسودة، وبخطوات أقل', async () => {
  const END = 0
  const START = [900, 901]
  const truth = [5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16]
  // نموذج وهمي يعرف الجواب: بعد كل بداية صحيحة يقول الرمز اللي بعدها، وبعد الغلط يخربط.
  const run = async (draft, o = {}) => {
    let steps = 0
    const step = async (seq, from) => {
      steps++
      return Array.from({ length: o.window ?? 64 }, (_, k) => {
        const i = from + k
        const said = seq.slice(START.length, i + 1)
        const right = said.every((t, k) => t === truth[k])
        return BigInt(i < START.length - 1 ? 1 : right ? (truth[said.length] ?? END) : 777)
      })
    }
    const ids = await spell({ step, start: START, end: END, length: 64, after: [], draft, most: 60, words: () => undefined, stop: () => false, ...o })
    return { ids, steps }
  }
  const alone = await run([])
  assert.deepEqual(alone.ids, truth)
  assert.equal(alone.steps, truth.length + 1)
  assert.deepEqual(await run(truth), { ids: truth, steps: 1 })
  // كلمة ناقصة، كلمة زايدة، كلمة غلط، وكلها غلط.
  for (const draft of [truth.filter((t) => t !== 8), [5, 6, 99, 7, ...truth.slice(3)], truth.map((t) => (t === 10 ? 55 : t)), [1, 2, 3], [...truth, 44, 45]]) {
    const r = await run(draft)
    assert.deepEqual(r.ids, truth, JSON.stringify(draft))
    assert.ok(r.steps <= alone.steps)
  }
  // رموز شائعة تتكرر، وكلمة في أول الجملة زادت رمزين: الباقي يبقى محاذي.
  const often = [5, 1, 6, 1, 7, 1, 8, 1, 9, 1, 10, 1, 11, 1, 12, 1, 13, 1, 14]
  truth.splice(0, truth.length, ...often)
  for (const draft of [[40, ...often.slice(3)], [5, 41, 42, 43, ...often.slice(1)], often.filter((_, i) => i !== 8 && i !== 9)]) {
    const r = await run(draft)
    assert.deepEqual(r.ids, often)
    assert.ok(r.steps <= 6, `${r.steps}: ${draft}`)
  }
  truth.splice(0, truth.length, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16)
  // نافذة أقصر من المسودة: تكمّل بخطوة ثانية.
  assert.deepEqual(await run(truth, { window: 5 }), { ids: truth, steps: 3 })
  assert.deepEqual((await run([], { most: 4 })).ids, truth.slice(0, 4))
  assert.deepEqual((await run([], { after: [5, 6, 7] })).ids, truth)
  assert.deepEqual((await run([], { stop: () => true })).ids, [])
})

test('علّق يكرر؟ يمنع الرمز مرة ويكمّل كلامك', async () => {
  const step = async (seq, _from, banned) => {
    const last = seq.at(-1)
    return Array.from({ length: 64 }, () => BigInt(last === 8 ? 0 : banned === 7 ? 8 : 7))
  }
  const ids = await spell({ step, start: [900], end: 0, length: 64, after: [], draft: [], most: 60, words: () => undefined, stop: () => false })
  assert.equal(ids.at(-1), 8)
  assert.ok(ids.length < 15, String(ids.length))
})

let j, page, voice
before(async () => {
  j = await startJisr({
    env: { JISR_TEST_VOICE_ENGINE: fileURLToPath(new URL('./helpers/fake-voice.cjs', import.meta.url)) },
    args: ['--use-fake-device-for-media-stream']
  })
  page = j.page
  voice = join(j.userData, 'voice')
})
after(() => j?.close())

const put = (name) => {
  const src = readFileSync(new URL('../src/main/voice.ts', import.meta.url), 'utf8')
  for (const [, path, size] of src.match(new RegExp(`const ${name}[^=]*= \\[([\\s\\S]*?)\\n\\]`))[1].matchAll(/path: '([^']+)', size: (\d+)/g)) {
    mkdirSync(dirname(join(voice, path)), { recursive: true })
    const fd = openSync(join(voice, path), 'w')
    ftruncateSync(fd, Number(size))
    closeSync(fd)
  }
}
const asked = () => readFileSync(join(voice, 'asked.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l))
const box = (t) => page.waitForFunction((x) => document.querySelector('#message').value === x, t)
const toggle = () => page.keyboard.press('Control+Shift+Space')

test('ملفاته كاملة: كلامك ينكتب منه، واللي انكتب يرجع له مسودة', async () => {
  put('FILES')
  assert.equal((await page.evaluate(() => window.jisr.voice.status())).fast, false)
  put('FAST')
  assert.equal((await page.evaluate(() => window.jisr.voice.status())).fast, true)
  await page.evaluate(() => {
    window.__workers = 0
    window.Worker = class {
      constructor() {
        window.__workers++
      }
      postMessage(m) {
        if (m.type === 'run') setTimeout(() => this.onmessage({ data: { type: 'text', id: m.id, text: 'كلام من الاحتياطي', done: true } }), 20)
      }
      terminate() {}
    }
  })
  await toggle()
  await box('كلام من المحرك السريع')
  await toggle()
  await page.getByRole('button', { name: 'تكلّم بدل الكتابة' }).waitFor()
  assert.equal(await page.locator('#message').inputValue(), 'كلام من المحرك السريع')
  assert.equal(await page.evaluate(() => window.__workers), 0)
  const list = asked()
  assert.equal(list[0].type, 'load')
  const runs = list.filter((x) => x.type === 'run')
  assert.ok(runs.length > 1 && runs.every((r) => r.samples > 0 && r.samples <= 16_000 * 16))
  assert.equal(runs[0].draft, '')
  assert.ok(runs.slice(1).some((r) => r.draft.startsWith('كلام من')))
})

test('تعطّل وأنت تتكلم: الاحتياطي يكمّل وكلامك ما يضيع', async () => {
  await page.locator('#message').fill('')
  writeFileSync(join(voice, 'crash'), '')
  await toggle()
  await box('كلام من الاحتياطي')
  await toggle()
  await page.getByRole('button', { name: 'تكلّم بدل الكتابة' }).waitFor()
  assert.equal(await page.locator('#message').inputValue(), 'كلام من الاحتياطي')
  assert.equal(await page.evaluate(() => window.__workers), 1)
  rmSync(voice, { recursive: true, force: true })
})
