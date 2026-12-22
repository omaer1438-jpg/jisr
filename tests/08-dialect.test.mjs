// لهجتنا: نموذج اللهجات، وتنظيف الكلام، ومنع التكرار. بدون نموذج حقيقي.

import { after, before, test } from 'node:test'
import assert from 'node:assert/strict'
import { closeSync, ftruncateSync, mkdirSync, openSync, readFileSync, rmSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { startJisr } from './helpers/app.mjs'
import { agreed, over, settled, tidy } from '../src/renderer/voice/text.ts'
import { limit, stuck } from '../src/shared/voice.ts'

test('الإملاء: حروف ما نستخدمها، ونطق القصيم، والسلام', () => {
  assert.equal(tidy('ما نگدر نگول إلا كذا'), 'ما نقدر نقول إلا كذا')
  assert.equal(tidy('وش عندچ باچر؟'), 'وش عندك باكر؟')
  assert.equal(tidy('تسيف حالك، تسذا زين'), 'كيف حالك، كذا زين')
  assert.equal(tidy('ألو ألو ساماليكم'), 'ألو ألو السلام عليكم')
  assert.equal(tidy('السلام عليكم، وشلونك'), 'السلام عليكم، وشلونك')
  assert.equal(tidy('وعليكم السلام'), 'وعليكم السلام')
  // كلمات سليمة ما تنلمس، حتى لو فيها نفس الحروف.
  for (const t of ['تسيفون', 'كل كلامي عادي، صح؟', 'افتح Claude و ChatGPT الحين', '']) assert.equal(tidy(t), t)
})

test('التكرار: تعليقة النموذج تنكتب مرة، وكلامك المكرر يبقى', () => {
  assert.equal(tidy(`وأنت في ${'ال '.repeat(60)}`), 'وأنت في ال')
  assert.equal(tidy(`طيب ${'أعلم أنه يتعلم '.repeat(30)}أعلم أنه`), 'طيب أعلم أنه يتعلم')
  assert.equal(tidy('لا لا لا خلاص'), 'لا لا لا خلاص')
  assert.equal(tidy('هلا هلا هلا هلا والله'), 'هلا هلا هلا هلا والله')
  assert.equal(tidy('شكرا، شكرا لك أخوي شكرا'), 'شكرا، شكرا لك أخوي شكرا')
})

test('كشف التعليقة أثناء الكتابة: يرجّع الرمز اللي يكملها فقط', () => {
  const ids = (...n) => n.map(BigInt)
  assert.equal(stuck(ids(1, 2, 3, 4, 9, 9, 9, 9, 9, 9)), 9n)
  assert.equal(stuck(ids(1, 2, 3, 4, ...Array(4).fill([7, 8, 5]).flat())), 7n)
  assert.equal(stuck(ids(1, 2, 3, 4, 9, 9, 9, 9)), null)
  assert.equal(stuck(ids(1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13)), null)
  assert.equal(stuck(ids()), null)
  assert.ok(limit(1) >= 24 && limit(28) <= 440)
})

test('الكتابة الحية: الجديد فوق القديم، ونكمّل من قبل آخر ثلاث كلمات', () => {
  assert.equal(over('أبيك', 'ابيك تسوي لي'), 'أبيك تسوي لي')
  assert.equal(over('أبيك تسوي لي كذا', 'ابيك تسوي'), 'أبيك تسوي لي كذا')
  assert.equal(over('', 'باقي'), 'باقي')
  assert.equal(settled('وش رايك؟ نروح بكرة العصر سوا'), 'وش رايك؟ نروح')
  assert.equal(settled('هلا والله، كيف حالك اليوم'), 'هلا والله')
  assert.equal(settled('هلا والله'), '')
  assert.equal(agreed('أبي أروح بكرة', 'أبي أروح بكره العصر'), 'أبي أروح')
  assert.equal(agreed('أبي', 'أبي أروح'), 'أبي')
  assert.equal(agreed('أبي أروح بكرة', 'أبي أروح'), 'أبي أروح')
  assert.equal(agreed('', 'أبي'), '')
})

let j
before(async () => void (j = await startJisr()))
after(() => j?.close())

test('نموذج اللهجات يشتغل إذا ملفاته كاملة، وإلا يرجع للأصلي', async () => {
  const src = readFileSync(new URL('../src/main/voice.ts', import.meta.url), 'utf8')
  const list = (name) => [...src.match(new RegExp(`const ${name}[^=]*= \\[([\\s\\S]*?)\\n\\]`))[1].matchAll(/path: '([^']+)', size: (\d+)/g)].map(([, path, size]) => [path, Number(size)])
  const put = (path, size) => {
    const file = join(j.userData, 'voice', path)
    mkdirSync(dirname(file), { recursive: true })
    const fd = openSync(file, 'w')
    ftruncateSync(fd, size)
    closeSync(fd)
  }
  const served = (path) =>
    j.page.evaluate(async (p) => {
      const c = new AbortController()
      const r = await fetch('jisr-voice://model/whisper/' + p, { signal: c.signal })
      const n = Number(r.headers.get('content-length'))
      c.abort()
      return r.ok ? n : r.status
    }, path)
  const base = list('FILES')
  const [encoder, decoder] = list('DIALECT')
  const original = Object.fromEntries(base)
  for (const f of base) put(...f)
  assert.equal(await served(encoder[0]), original[encoder[0]])
  put(`dialect/${encoder[0]}`, encoder[1])
  assert.equal(await served(encoder[0]), original[encoder[0]], 'نصف نموذج اللهجات ما يكفي')
  put(`dialect/${decoder[0]}`, decoder[1])
  assert.equal(await served(encoder[0]), encoder[1])
  assert.equal(await served(decoder[0]), decoder[1])
  assert.equal(await served('tokenizer.json'), original['tokenizer.json'])
  rmSync(join(j.userData, 'voice'), { recursive: true, force: true })
})
