// تشغيل جسر المبني (out/) في نافذة حقيقية للاختبار: بيانات مؤقتة، خادم وهمي مكان Claude و ChatGPT،
// ومجلد تنزيلات مؤقت. لا يلمس بياناتك ولا مجلد تنزيلاتك، ولا يتصل بأي ذكاء اصطناعي حقيقي.

import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createRequire } from 'node:module'
import { _electron } from 'playwright-core'
import { startMockApi } from './mock-api.mjs'

export const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..')
const electronPath = createRequire(import.meta.url)('electron')

const uuid = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`

/** معرّفات البيانات التجريبية (src/main/seed.ts). */
export const ID = {
  cw: uuid(1),
  gpt: uuid(2),
  cp: uuid(3),
  marketing: uuid(11),
  store: uuid(12),
  design: uuid(13),
  imported: uuid(14),
  welcome: uuid(101),
  plan: uuid(102),
  posts: uuid(103)
}

export const CLAUDE = 'rgb(242, 166, 90)'
export const CHATGPT = 'rgb(127, 211, 199)'

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

/**
 * سحب مثل اليد: يضغط ويتحرك شوي فيبدأ السحب، وبعدها يروح للهدف. dragTo يمرر القائمة بين الضغطة
 * والحركة، فينسحب الصف اللي صار تحت الماوس بدل المطلوب.
 */
export async function drag(page, source, target) {
  await source.hover()
  const box = await source.boundingBox()
  const x = box.x + box.width / 2
  const y = box.y + box.height / 2
  await page.mouse.down()
  await page.mouse.move(x - 12, y, { steps: 3 })
  await target.hover()
  // القائمة ممكن تكون لسه تمرّر، فالحركة الأولى تجي على الطرف. نستقر على وسط الهدف مثل اليد.
  const to = await target.boundingBox()
  await page.mouse.move(to.x + to.width / 2, to.y + to.height / 2, { steps: 3 })
  await page.mouse.up()
}

/**
 * يشغّل جسر. مرّر dir و mock من تشغيل سابق لاختبار أن البيانات تبقى بعد إعادة التشغيل.
 * @param {{ seed?: 'demo' | null, dir?: string, mock?: any, contextLimit?: number, claude?: string, fake?: string, codex?: string, agy?: string, muse?: string, env?: Record<string, string>, args?: string[] }} [o]
 */
export async function startJisr(o = {}) {
  const base = o.dir ?? mkdtempSync(join(tmpdir(), 'jisr-test-'))
  const userData = join(base, 'user-data')
  const downloads = join(base, 'downloads')
  mkdirSync(downloads, { recursive: true })
  const mock = o.mock ?? (await startMockApi())

  const env = { ...process.env, JISR_TEST_API_BASE: mock.base, JISR_TEST_DOWNLOADS: downloads, JISR_TEST_FAST_JOBS: '1', JISR_TEST_BRIDGE_PORT: '0' }
  delete env.ELECTRON_RUN_AS_NODE
  delete env.ELECTRON_RENDERER_URL
  delete env.JISR_SEED
  delete env.JISR_TEST_CONTEXT_LIMIT
  if (o.seed !== null) env.JISR_SEED = o.seed ?? 'demo'
  // بدون برنامج وهمي: لا يبحث جسر عن Claude Code الحقيقي على الجهاز أبدًا.
  env.JISR_TEST_CLAUDE = o.claude ?? ''
  if (o.fake) env.JISR_FAKE_CLAUDE = o.fake
  // ونفس الشيء مع Codex.
  env.JISR_TEST_CODEX = o.codex ?? ''
  // وبرامج Google و Meta.
  env.JISR_TEST_AGY = o.agy ?? ''
  env.JISR_TEST_MUSE = o.muse ?? ''
  // مجلد مستخدم مؤقت: ما يقرأ إضافاتك ولا شغلك من Claude.
  env.USERPROFILE = env.HOME = join(base, 'home')
  mkdirSync(env.HOME, { recursive: true })
  Object.assign(env, o.env)
  if (o.contextLimit) env.JISR_TEST_CONTEXT_LIMIT = String(o.contextLimit)

  const app = await _electron.launch({ executablePath: electronPath, args: [root, `--user-data-dir=${userData}`, ...(o.args ?? [])], env })
  const problems = []
  const requests = []
  const mainLog = []
  app.process().stderr?.on('data', (d) => mainLog.push(String(d)))
  app.process().stdout?.on('data', (d) => mainLog.push(String(d)))
  const page = await app.firstWindow()
  page.on('console', (m) => {
    if (m.type() === 'error' || m.type() === 'warning') problems.push(`console.${m.type()}: ${m.text()}`)
  })
  page.on('pageerror', (e) => problems.push(`pageerror: ${e}`))
  page.on('request', (r) => requests.push(r.url()))
  // ماوس الجهاز لو مر فوق النافذة يلغي السحب. ضغطات الاختبار ما تمر من ويندوز، فما تتأثر.
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().forEach((w) => w.setIgnoreMouseEvents(true)))
  await page.waitForSelector('.app')
  await page.waitForFunction(() => document.querySelector('.header-title') !== null)

  return {
    app,
    page,
    mock,
    base,
    userData,
    downloads,
    problems,
    requests,
    mainLog,
    /** يقفل التطبيق. keep: يبقي البيانات والخادم الوهمي لتشغيل ثانٍ. */
    async close({ keep = false } = {}) {
      await app.close().catch(() => undefined)
      if (keep) return
      if (!o.mock) await mock.close()
      if (!o.dir) rmSync(base, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 })
    }
  }
}

/** أخطاء العملية الرئيسية الحقيقية (بدون رسائل Chromium العادية). */
export function mainErrors(log) {
  return log
    .join('')
    .split('\n')
    .filter((l) => /\[ipc |Error|Unhandled|deprecated/i.test(l))
    // رسالة داخلية من Chromium إذا كان الجهاز مضغوط، مو من جسر.
    .filter((l) => !/interface_endpoint_client\.cc/.test(l))
    .filter((l) => !/DevTools|GPU|gpu_|Autofill|sandbox|ERROR:.*(cache|disk_cache|net_)/i.test(l))
}

/** يكتب في مربع الرسالة ويرسل بالزر. */
export async function sendMessage(page, text) {
  await page.locator('#message').fill(text)
  await page.getByRole('button', { name: 'إرسال' }).click()
}

/** ينتظر حتى تنتهي كل الردود في المحادثة المفتوحة. */
export async function waitIdle(page, timeout = 15_000) {
  await page.waitForFunction(
    () => !document.querySelector('.send-stop') && !document.querySelector('.reply .pulse, .duo-card .pulse'),
    null,
    { timeout }
  )
}

/** الردود الظاهرة: [اسم الحساب، النص]. */
export function replies(page) {
  return page.locator('.reply').evaluateAll((els) =>
    els.map((e) => ({
      who: e.querySelector('.reply-meta')?.childNodes[1]?.textContent ?? '',
      text: (e.querySelector('.reply-body') ?? e.querySelector('.failed-card'))?.innerText.trim() ?? '',
      auto: !!e.querySelector('.badge'),
      failed: !!e.querySelector('.failed-card')
    }))
  )
}

/** آخر طلب وصل للخادم الوهمي من مزوّد معيّن، بصيغة مبسطة: system + messages نصًا. */
export function lastChat(mock, provider) {
  const r = mock.chats().filter((x) => x.provider === provider).pop()
  if (!r) return null
  const text = (c) => (typeof c === 'string' ? c : Array.isArray(c) ? c.map((b) => b.text ?? '').join('') : '')
  const body = r.body
  const system =
    provider === 'anthropic'
      ? text(body.system)
      : text(body.messages.find((m) => m.role === 'system' || m.role === 'developer')?.content ?? '')
  const messages = body.messages.filter((m) => m.role === 'user' || m.role === 'assistant').map((m) => ({ role: m.role, content: text(m.content) }))
  return { system, messages, model: body.model, key: r.key, body }
}

/**
 * ينتظر حتى ترجع دالة في الصفحة (تقدر تكون async) قيمة صحيحة.
 * waitForFunction في Playwright لا ينتظر الـ Promise، فهذا البديل.
 */
export async function until(page, fn, arg, timeout = 10_000) {
  const end = Date.now() + timeout
  let last
  while (Date.now() < end) {
    last = await page.evaluate(fn, arg)
    if (last) return last
    await sleep(100)
  }
  throw new Error(`انتهى الانتظار (${timeout}ms) بدون نتيجة: ${fn.toString().slice(0, 160)}`)
}
