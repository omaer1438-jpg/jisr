// الكلام إلى نص: التنزيل والتحقق من الملفات، التسجيل، والصلاحيات. بدون نموذج حقيقي ولا إنترنت:
// المايكروفون وهمي من Chromium، وخيط Whisper مستبدل برد ثابت.

import { after, before, test } from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { contrastFailures } from './helpers/checks.mjs'
import { mainErrors, startJisr, until } from './helpers/app.mjs'
import { FRAME, Segmenter } from '../src/renderer/voice/segments.ts'

let j, page, server, base
const asked = []
before(async () => {
  server = createServer((req, res) => {
    asked.push(req.url)
    res.end('not the real file')
  })
  await new Promise((r) => server.listen(0, '127.0.0.1', r))
  base = `http://127.0.0.1:${server.address().port}/`
  j = await startJisr({ env: { JISR_TEST_VOICE_SOURCE: base }, args: ['--use-fake-device-for-media-stream'] })
  page = j.page
})
after(async () => {
  await j?.close()
  server?.close()
})

const mic = () => page.getByRole('button', { name: 'تكلّم بدل الكتابة' })
const toast = (text) => page.waitForFunction((t) => [...document.querySelectorAll('.toast span')].some((e) => e.textContent.includes(t)), text)

test('أول ضغطة تشرح التنزيل، وملف غير مطابق للبصمة ينرفض وينحذف', async () => {
  await mic().click()
  const dialog = page.getByRole('dialog')
  assert.match(await dialog.textContent(), /٥٦٦ ميجابايت.*صوتك ما يطلع من جهازك/)
  await dialog.getByRole('button', { name: 'إلغاء' }).click()
  assert.equal(asked.length, 0, 'ما ينزل شيء بدون موافقة')
  await mic().click()
  await dialog.getByRole('button', { name: 'نزّل' }).click()
  await toast('ملف الصوت غير مطابق للأصل')
  assert.deepEqual(asked, ['/config.json'])
  assert.equal(existsSync(join(j.userData, 'voice', 'config.json')), false)
  assert.equal(existsSync(join(j.userData, 'voice', 'config.json.part')), false)
  assert.equal((await page.evaluate(() => window.jisr.voice.status())).ready, false)
})

test('تتكلم فينكتب كلامك مكان المؤشر، وما ينرسل وحده', async () => {
  // ملفات بالحجم الصحيح فقط، والخيط وهمي.
  const { readFileSync } = await import('node:fs')
  const src = readFileSync(new URL('../src/main/voice.ts', import.meta.url), 'utf8').match(/const FILES[\s\S]*?\n\]/)[0]
  for (const [, path, size] of src.matchAll(/path: '([^']+)', size: (\d+)/g)) {
    const file = join(j.userData, 'voice', path)
    mkdirSync(dirname(file), { recursive: true })
    const { openSync, ftruncateSync, closeSync } = await import('node:fs')
    writeFileSync(file, '')
    const fd = openSync(file, 'r+')
    ftruncateSync(fd, Number(size))
    closeSync(fd)
  }
  assert.equal((await page.evaluate(() => window.jisr.voice.status())).ready, true)
  await page.evaluate(() => {
    window.__voice = []
    window.Worker = class {
      postMessage(m) {
        window.__voice.push({ type: m.type, samples: m.audio?.length ?? 0, quick: m.quick, after: m.after })
        const n = window.__voice.filter((v) => v.type === 'run').length
        if (window.__broken) setTimeout(() => this.onmessage({ data: { type: 'error', id: m.id ?? null, message: 'تجربة' } }), 10)
        else if (m.type === 'run') {
          // الكلمات تنزل وحدة وحدة، ثم النص كامل.
          const reply = (text, done, ms) => setTimeout(() => this.onmessage({ data: { type: 'text', id: m.id, text, done } }), ms)
          if (n === 1) reply('كلام', false, 40)
          reply(n === 1 ? 'كلام من' : 'كلام من المايكروفون', true, window.__slow ?? 100)
        }
      }
      terminate() {}
    }
  })
  await page.locator('#message').fill('قبل بعد')
  await page.locator('#message').evaluate((e) => e.setSelectionRange(3, 3))
  await page.evaluate(() => {
    const box = document.querySelector('#message')
    window.__seen = []
    window.__watch = setInterval(() => box.value !== window.__seen.at(-1) && window.__seen.push(box.value), 5)
  })
  const tall = await page.locator('.composer').evaluate((e) => e.clientHeight)
  await mic().click()
  await page.waitForSelector('.voice-bar [role="timer"]')
  assert.deepEqual(await contrastFailures(page), [])
  // وأنت تتكلم: ينكتب أول بأول، والمربع مقفول عن اليد والإرسال لين تخلص.
  await page.waitForFunction(() => document.querySelector('#message').value === 'قبل كلام من المايكروفون بعد')
  await page.waitForSelector('.voice-bar [role="timer"]')
  assert.equal(await page.locator('#message').evaluate((e) => e.readOnly), true)
  assert.equal(await page.locator('[aria-label="إرسال"]').isVisible(), false, 'شريط الصوت مكان الأدوات')
  const seen = await page.evaluate(() => (clearInterval(window.__watch), window.__seen))
  assert.deepEqual(seen.slice(0, 3), ['قبل بعد', 'قبل كلام بعد', 'قبل كلام من بعد'], 'كل كلمة تطلع أول ما تنعرف')
  // موجة الصوت مرسومة، والشريط صغير وما يغيّر ارتفاع المربع.
  const wave = await page.evaluate(() => {
    const c = document.querySelector('.voice-wave')
    const { data } = c.getContext('2d').getImageData(0, 0, c.width, c.height)
    return { inked: data.some((x) => x > 0), bar: document.querySelector('.voice-bar').clientWidth, tall: document.querySelector('.composer').clientHeight }
  })
  assert.ok(wave.inked && wave.bar <= 280 && wave.tall === tall, JSON.stringify(wave))
  await page.getByRole('button', { name: '@ChatGPT' }).click()
  assert.equal(await page.locator('#message').inputValue(), 'قبل كلام من المايكروفون بعد')
  await page.getByRole('button', { name: 'خلصت' }).click()
  await mic().waitFor()
  assert.equal(await page.locator('#message').inputValue(), 'قبل كلام من المايكروفون بعد')
  assert.deepEqual(await page.locator('#message').evaluate((e) => [e.readOnly, document.activeElement === e, e.selectionStart]), [false, true, 23])
  const sent = await page.evaluate(() => window.__voice)
  assert.equal(sent[0].type, 'load', 'النموذج يتجهز وأنت تتكلم')
  assert.ok(sent.filter((v) => v.type === 'run').every((v) => v.samples >= 8_000 && v.samples <= 16_000 * 16), JSON.stringify(sent))
  assert.equal(await page.locator('.send-stop').count(), 0)
  await page.locator('#message').fill('')
})

test('الاختصار يبدأ وينهي، و Escape يلغي بدون كتابة', async () => {
  await page.keyboard.press('Control+Shift+Space')
  await page.waitForSelector('[role="timer"]')
  await page.keyboard.press('Escape')
  await mic().waitFor()
  assert.equal(await page.locator('#message').inputValue(), '')
  // الإلغاء بعد ما انكتب شيء يرجّع رسالتك مثل ما كانت.
  await page.locator('#message').fill('رسالتي')
  await page.keyboard.press('Control+Shift+Space')
  await page.waitForFunction(() => document.querySelector('#message').value === 'رسالتي كلام من المايكروفون')
  await page.keyboard.press('Escape')
  await mic().waitFor()
  assert.equal(await page.locator('#message').inputValue(), 'رسالتي')
  await page.locator('#message').fill('')
  await page.keyboard.press('Control+Shift+Space')
  await page.waitForSelector('[role="timer"]')
  await page.waitForTimeout(1500)
  await page.keyboard.press('Control+Shift+Space')
  await page.waitForFunction(() => document.querySelector('#message').value === 'كلام من المايكروفون')
})

test('فتحت محادثة ثانية وأنت تتكلم: كلامك يبقى في محادثته', async () => {
  await page.locator('#message').fill('')
  await page.keyboard.press('Control+Shift+Space')
  await page.waitForFunction(() => document.querySelector('#message').value === 'كلام من المايكروفون')
  await page.getByRole('button', { name: 'محادثة جديدة' }).first().click()
  await page.waitForFunction(() => document.querySelector('#message').value === '')
  assert.equal(await page.locator('#message').evaluate((e) => e.readOnly), false)
  await page.locator('#message').fill('شيء ثاني')
  await page.keyboard.press('Control+Shift+Space')
  await mic().waitFor()
  assert.equal(await page.locator('#message').inputValue(), 'شيء ثاني')
  await page.locator('#message').fill('')
})

test('تعطّل النموذج: رسالة واضحة، ورسالتك ترجع مثل ما كانت، والمرة الجاية تشتغل', async () => {
  await page.locator('#message').fill('رسالتي')
  await page.evaluate(() => (window.__broken = true))
  await page.keyboard.press('Control+Shift+Space')
  await page.waitForSelector('[role="timer"]')
  await page.waitForTimeout(1500)
  await page.keyboard.press('Control+Shift+Space')
  await toast('ما قدرت أحوّل الصوت لنص')
  await mic().waitFor()
  assert.equal(await page.locator('#message').inputValue(), 'رسالتي')
  await page.evaluate(() => (window.__broken = false))
  await page.keyboard.press('Control+Shift+Space')
  await page.waitForFunction(() => document.querySelector('#message').value === 'رسالتي كلام من المايكروفون')
  await page.keyboard.press('Control+Shift+Space')
  await mic().waitFor()
  await page.locator('#message').fill('')
})

test('تقسيم الصوت: ولا لحظة كلام تضيع أو تتكرر، والصمت ما يتحوّل، والمقطع ١٦ ثانية بالكثير', () => {
  let seed = 1
  const random = () => ((seed = (seed * 48271) % 2147483647) / 2147483647)
  for (let round = 0; round < 200; round++) {
    const s = new Segmenter()
    const noise = [0.0005, 0.003, 0.01][round % 3]
    const spoken = []
    const finals = []
    const frames = 20 + Math.floor(random() * 1500)
    let talking = random() < 0.5
    let left = 0
    for (let i = 0; i < frames; i++) {
      if (left-- <= 0) {
        talking = !talking
        left = talking ? 5 + random() * (round % 7 ? 120 : 900) : 1 + random() * 60
      }
      const level = talking ? 0.08 + random() * 0.12 : noise * (0.7 + random() * 0.6)
      if (talking) spoken.push(i)
      const piece = s.push(level) ?? (random() < 0.1 ? s.peek() : null)
      if (piece?.final) finals.push(piece)
      if (piece) assert.ok(piece.end - piece.start <= 16 * 16_000 && piece.end <= (i + 1) * FRAME)
    }
    const tail = s.end(frames * FRAME)
    if (tail) finals.push(tail)
    for (let i = 1; i < finals.length; i++) assert.ok(finals[i].start >= finals[i - 1].end, 'بدون تكرار')
    const lost = spoken.filter((i) => !finals.some((p) => p.start <= i * FRAME && p.end >= (i + 1) * FRAME))
    assert.deepEqual(lost, [], `الجولة ${round}`)
  }
  const silent = new Segmenter()
  for (let i = 0; i < 2000; i++) assert.equal(silent.push(0.001) ?? silent.peek(), null)
  assert.equal(silent.end(2000 * FRAME), null)
})

test('الصلاحيات: المايكروفون فقط، والكاميرا والموقع مرفوضة', async () => {
  const r = await page.evaluate(async () => {
    const get = (c) => navigator.mediaDevices.getUserMedia(c).then((s) => (s.getTracks().forEach((t) => t.stop()), 'ok'), (e) => e.name)
    return {
      audio: await get({ audio: true }),
      video: await get({ video: true }),
      both: await get({ audio: true, video: true }),
      place: await new Promise((r) => navigator.geolocation.getCurrentPosition(() => r('ok'), (e) => r(e.code))),
      other: await fetch('jisr-voice://model/whisper/../../jisr.db').then((x) => x.status)
    }
  })
  assert.deepEqual(r, { audio: 'ok', video: 'NotAllowedError', both: 'NotAllowedError', place: 1, other: 404 })
})

test('ما صار أي خطأ في الواجهة ولا في العملية الرئيسية', async () => {
  await until(page, () => true)
  assert.deepEqual(j.problems.filter((p) => !p.includes('404')), [])
  assert.deepEqual(mainErrors(j.mainLog), [])
})
