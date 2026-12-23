// خادم وهمي محلي يقلّد واجهتي Anthropic و OpenAI (البث SSE وقائمة النماذج والأخطاء).
// الاختبارات لا تتصل بأي ذكاء اصطناعي حقيقي ولا بالإنترنت.
//
// سلوك خاص حسب نص آخر رسالة من المستخدم:
//   [429]    حد الطلبات        [quota]  انتهى الرصيد        [slow]  بث بطيء (لاختبار الإيقاف)
//   [ok]     يرد «موافق» على طول
//   [boom]   خطأ 500           [approve] المراجع يرد «موافق»
//   [ask:الدور] أول عضو في الفريق يسأل ذاك الدور مباشرة
//   [design:عنوان] يرد بتصميم HTML كامل بهذا العنوان
//   [designs:أ|ب] يرد بأكثر من تصميم في رد واحد (شاشات تطبيق)
//   [use:اسم {json}]  يطلب أداة بهذا الاسم وهذه المدخلات، ثم يرد بما رجع له (بعده مسافة أو نهاية الرسالة)
// وحسب المفتاح: مفتاح فيه "bad" يُرفض (401)، وفيه "limit" يعطي 429 دائمًا.

import { createServer } from 'node:http'

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

const yes = { supported: true }
const EFFORT = { effort: { supported: true, low: yes, medium: yes, high: yes, xhigh: null, max: yes } }
const ANTHROPIC_MODELS = [
  { type: 'model', id: 'claude-opus-5-5', display_name: 'Claude Opus 5.5', created_at: '2026-10-01T00:00:00Z', max_input_tokens: 1000000, max_tokens: 128000, capabilities: EFFORT },
  { type: 'model', id: 'claude-sonnet-5-5', display_name: 'Claude Sonnet 5.5', created_at: '2026-09-01T00:00:00Z', max_input_tokens: 1000000, max_tokens: 128000 },
  { type: 'model', id: 'claude-haiku-5-5', display_name: 'Claude Haiku 5.5', created_at: '2026-08-01T00:00:00Z', max_input_tokens: 1000000, max_tokens: 64000 }
]

const GOOGLE_MODELS = [
  { name: 'models/gemini-3-pro', displayName: 'Gemini 3 Pro', inputTokenLimit: 1048576, outputTokenLimit: 65536, supportedGenerationMethods: ['generateContent', 'countTokens'], thinking: true },
  { name: 'models/gemini-3-flash', displayName: 'Gemini 3 Flash', inputTokenLimit: 1048576, outputTokenLimit: 65536, supportedGenerationMethods: ['generateContent'], thinking: true },
  { name: 'models/gemini-3-pro-preview-11-2026', displayName: 'Gemini 3 Pro Preview', inputTokenLimit: 1048576, outputTokenLimit: 65536, supportedGenerationMethods: ['generateContent'], thinking: true },
  { name: 'models/gemini-embedding-001', displayName: 'Embedding', supportedGenerationMethods: ['embedContent'] },
  { name: 'models/veo-3.1-generate-preview', displayName: 'Veo', supportedGenerationMethods: ['predictLongRunning'] }
]

const META_MODELS = [
  { id: 'muse-spark-1.3', object: 'model', created: 1795000000, owned_by: 'meta' },
  { id: 'muse-spark-1.2', object: 'model', created: 1790000000, owned_by: 'meta' },
  { id: 'muse-spark-1.3-contributor', object: 'model', created: 1795000001, owned_by: 'meta' },
  { id: 'muse-image-2.0', object: 'model', created: 1795000002, owned_by: 'meta' },
  { id: 'muse-ember-1.1', object: 'model', created: 1780000000, owned_by: 'meta' }
]

const OPENAI_MODELS = [
  { id: 'gpt-5.5', object: 'model', created: 1790000000, owned_by: 'openai' },
  { id: 'gpt-5.5-mini', object: 'model', created: 1790000001, owned_by: 'openai' },
  { id: 'text-embedding-3-large', object: 'model', created: 1700000000, owned_by: 'openai' },
  { id: 'gpt-4o-audio-preview', object: 'model', created: 1730000000, owned_by: 'openai' },
  { id: 'gpt-4o', object: 'model', created: 1715000000, owned_by: 'openai' }
]

function textOf(content) {
  if (typeof content === 'string') return content
  if (Array.isArray(content)) return content.map((b) => (typeof b === 'string' ? b : b.text ?? '')).join('')
  return ''
}

/** نتيجة أداة: نصها، وبعده نوع كل صورة وصلت معها. */
const resultText = (c) => (typeof c === 'string' ? c : c.map((b) => b.text ?? `<${b.source?.media_type ?? /^data:([^;]+)/.exec(b.image_url)?.[1]}>`).join(' '))

/** نص الرد الوهمي: يبيّن ما استلمه النموذج، حتى تتحقق الاختبارات من السياق. */
function replyFor(provider, messages) {
  const lastUser = [...messages].reverse().find((m) => m.role === 'user')
  const last = textOf(lastUser?.content ?? '')
  const name = provider === 'anthropic' ? 'Claude' : provider === 'google' ? 'Gemini' : provider === 'meta' ? 'Muse' : 'ChatGPT'
  if (last.includes('[ok]')) return 'موافق'
  if (last.includes('لخّص المحادثة التالية')) return `ملخص وهمي من ${name}.`
  // التعليمات في آخر الرسالة فقط: مهمة العضو في أولها ما تحسب.
  const tail = last.slice(-220)
  if (tail.includes('راجع وأعطني ملاحظات') || tail.includes('وأعط كل عضو ملاحظاته')) {
    return last.includes('[approve]') ? 'موافق' : `ملاحظة من ${name}: أضف مثالًا واحدًا.`
  }
  if (tail.includes('[سؤال لك من')) return `جواب من ${name}: الأخضر.`
  if (tail.includes('ملاحظات المراجع') || tail.includes('طبّق اللي يخصك من الملاحظات')) return `نسخة معدّلة من ${name} بعد الملاحظات.`
  // [designs:أ|ب] كل عنوان شاشة لحالها في نفس الرد.
  const many = /\[designs:([^\]]+)\]/.exec(last)
  if (many) {
    const n = messages.filter((m) => m.role === 'user').length
    const screens = many[1].split('|').map((t, i) => `\`\`\`html\n<!doctype html>\n<html lang="ar" dir="rtl">\n<head><meta charset="utf-8"><title>${t}</title></head>\n<body style="font-family:Tahoma;background:#f4f2ee">\n<h1 id="s${i}" class="screen">${t}</h1>\n<p class="tag">نسخة ${n}</p>\n</body>\n</html>\n\`\`\``)
    return `هذي الشاشات:\n\n${screens.join('\n\n')}\n\nكل شاشة لحالها.`
  }
  // [design:عنوان] تصميم HTML كامل بهذا العنوان، ورقم النسخة = عدد رسائلك.
  const design = /\[design:([^\]]+)\]/.exec(last)
  if (design) {
    const n = messages.filter((m) => m.role === 'user').length
    return `تفضل:\n\n\`\`\`html\n<!doctype html>\n<html lang="ar" dir="rtl">\n<head><meta charset="utf-8"><title>${design[1]}</title>\n<style>body{font-family:Tahoma;background:#f4f2ee}h1{color:#17756a}</style></head>\n<body>\n<h1 id="logo" class="brand main">${name}</h1>\n<p class="tag">نسخة ${n}</p>\n<button id="b" onclick="this.textContent='ضغطت'">اضغط</button>\n</body>\n</html>\n\`\`\`\n\nهذا التصميم.`
  }
  // [ask:الدور] في طلب الفريق: أول رد يسأل ذاك العضو مباشرة.
  const asking = /\[ask:([^\]]+)\]/.exec(last)
  if (asking && last.includes('[أنت في فريق')) return `أحتاج أعرف شيء.\n@${asking[1]}: وش اللون؟`
  if (last.includes('[رد «')) return `كملت بعد الرد يا ${name}.`
  const count = messages.filter((m) => m.role !== 'system').length
  return `رد ${name} الوهمي على: «${last.slice(0, 60).replace(/\n/g, ' ')}» — استلمت ${count} رسائل.`
}

/** الأدوات المطلوبة في الرسالة الأخيرة، إذا ما رجعت نتائجها بعد. */
export const wanted = (text) => [...text.matchAll(/\[use:(\w+) (\{.*?\})\](?=\s|$)/g)].map((m, i) => ({ id: `call_${i}`, name: m[1], json: m[2] }))

const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64')

export async function startMockApi() {
  const requests = []
  let delayMs = 0
  let redirect = false
  /** عطل مفروض على مزوّد كامل حتى يُلغى: '429' | 'quota' | '500' | null */
  const forced = { anthropic: null, openai: null }

  const server = createServer(async (req, res) => {
    const url = new URL(req.url, 'http://127.0.0.1')
    const chunks = []
    for await (const c of req) chunks.push(c)
    const raw = Buffer.concat(chunks).toString('utf8')
    let body = null
    try {
      body = raw ? JSON.parse(raw) : null
    } catch {
      body = raw
    }
    const provider = url.pathname.startsWith('/anthropic') ? 'anthropic' : url.pathname.startsWith('/openai') ? 'openai' : url.pathname.startsWith('/google') ? 'google' : url.pathname.startsWith('/meta') ? 'meta' : null
    // مكتبة Anthropic الحالية ترسل المفتاح في Authorization، والقديمة في x-api-key.
    const bearer = String(req.headers['authorization'] ?? '').replace(/^Bearer /, '')
    const key = provider === 'google' ? String(req.headers['x-goog-api-key'] ?? '') : provider === 'anthropic' ? String(req.headers['x-api-key'] ?? '') || bearer : bearer
    const entry = { provider, method: req.method, path: url.pathname, key, headers: req.headers, body, at: Date.now() }
    requests.push(entry)

    const json = (status, obj, headers = {}) => {
      res.writeHead(status, { 'content-type': 'application/json', ...headers })
      res.end(JSON.stringify(obj))
    }
    const anthropicError = (status, type, message, headers) => json(status, { type: 'error', error: { type, message } }, headers)
    const openaiError = (status, code, message, headers) => json(status, { error: { message, type: code, code } }, headers)
    const fail = (status, kind, message, headers = {}) =>
      provider === 'anthropic' ? anthropicError(status, kind, message, headers) : openaiError(status, kind, message, headers)

    if (!provider) return json(404, { error: 'unknown' })
    if (provider === 'google') {
      if (key.includes('bad')) return json(400, { error: { code: 400, message: 'API key not valid. Please pass a valid API key.' } })
      const path = url.pathname.replace('/google/v1beta', '')
      if (path === '/models') return json(200, { models: GOOGLE_MODELS })
      // Gemini بالمفتاح: نفس سلوك المحادثة الوهمية، والسجل بشكل محادثة.
      const gen = /^\/models\/([^:]+):streamGenerateContent$/.exec(path)
      if (gen) {
        const contents = body?.contents ?? []
        const system = body?.systemInstruction?.parts?.map((p) => p.text).join('') ?? ''
        const msgs = contents.map((c) => ({ role: c.role === 'model' ? 'assistant' : 'user', content: (c.parts ?? []).map((p) => p.text ?? '').join('') }))
        entry.body = { ...body, model: gen[1], messages: [{ role: 'system', content: system }, ...msgs] }
        const results = (contents.at(-1)?.parts ?? []).filter((p) => p.functionResponse).map((p) => p.functionResponse.response.error ? `Error: ${p.functionResponse.response.error}` : p.functionResponse.response.result + (p.functionResponse.parts ?? []).map((x) => ` <${x.inlineData.mimeType}>`).join(''))
        const asked = msgs.filter((m) => m.role === 'user' && m.content)
        const lastUser = asked.at(-1)?.content ?? ''
        const uses = body?.tools && !results.length ? wanted(lastUser) : []
        if (lastUser.includes('[429]')) return json(429, { error: { code: 429, message: 'Resource has been exhausted', status: 'RESOURCE_EXHAUSTED' } })
        const text = results.length ? `رجع لي: ${results.join(' | ')}` : uses.length ? 'لحظة.' : replyFor('google', [...msgs.filter((m) => m.role === 'assistant'), ...asked])
        res.writeHead(200, { 'content-type': 'text/event-stream' })
        const send = (obj) => res.write(`data: ${JSON.stringify(obj)}\r\n\r\n`)
        send({ candidates: [{ content: { role: 'model', parts: [{ text: 'أفكر…', thought: true }] } }] })
        for (const p of text.match(/.{1,6}/gsu) ?? [text]) {
          send({ candidates: [{ content: { role: 'model', parts: [{ text: p }] } }] })
          if (delayMs) await sleep(delayMs)
        }
        if (uses.length) send({ candidates: [{ content: { role: 'model', parts: uses.map((u) => ({ functionCall: { name: u.name, args: JSON.parse(u.json) }, thoughtSignature: 'sig-' + u.id })) } }] })
        send({ candidates: [{ content: { role: 'model', parts: [] }, finishReason: lastUser.includes('[refuse]') ? 'SAFETY' : 'STOP' }], usageMetadata: { promptTokenCount: 90, candidatesTokenCount: 30, thoughtsTokenCount: 5 } })
        return res.end()
      }
      if (path === '/interactions') {
        if (body.input.includes('(blocked)')) return json(200, { id: 'i1', status: 'completed', steps: [{ type: 'user_input' }] })
        return json(200, { id: 'i1', status: 'completed', steps: [{ type: 'user_input', content: [] }, { type: 'model_output', content: [{ type: 'video', mime_type: 'video/mp4', uri: 'https://generativelanguage.googleapis.com/v1beta/files/f1:download?alt=media' }] }] })
      }
      if (path === '/files/f1') return json(200, { state: 'ACTIVE' })
      if (path === '/files/f1:download') return redirect ? (res.writeHead(302, { location: 'http://127.0.0.1:9/evil' }), res.end()) : (res.writeHead(200, { 'content-type': 'video/mp4' }), res.end(Buffer.from('fake mp4 bytes')))
      if (path === '/interactions/i1') return json(200, { steps: [{ type: 'model_output', content: [{ type: 'video', data: Buffer.from('inline mp4').toString('base64') }] }] })
      return json(404, { error: { message: 'not found' } })
    }
    if (String(key).includes('bad')) return fail(401, provider === 'anthropic' ? 'authentication_error' : 'invalid_api_key', 'invalid api key')

    // قائمة النماذج
    if (req.method === 'GET' && url.pathname.endsWith('/v1/models')) {
      if (provider === 'anthropic') {
        return json(200, { data: ANTHROPIC_MODELS, has_more: false, first_id: ANTHROPIC_MODELS[0].id, last_id: ANTHROPIC_MODELS.at(-1).id })
      }
      return json(200, { object: 'list', data: provider === 'meta' ? META_MODELS : OPENAI_MODELS })
    }

    if (url.pathname.endsWith('/v1/images/generations')) {
      if (body.prompt.includes('(refuse)')) return openaiError(400, 'moderation_blocked', 'Your request was rejected by the safety system.')
      return json(200, { created: 1, data: [{ b64_json: PNG.toString('base64') }], usage: { total_tokens: 77, input_tokens: 7, output_tokens: 70 } })
    }
    // Responses (ChatGPT مع الأدوات): نفس سلوك المحادثة، والسجل بنفس شكلها.
    const responses = url.pathname.endsWith('/v1/responses')
    const sent = body?.input
    if (responses) entry.body = { ...body, messages: [{ role: 'system', content: body.instructions ?? '' }, ...sent.filter((m) => m.role)] }
    if (responses) body = entry.body

    const isChat = responses || req.method === 'POST' && (url.pathname.endsWith('/v1/messages') || url.pathname.endsWith('/v1/chat/completions'))
    if (!isChat) return json(404, { error: 'not found' })

    const messages = body?.messages ?? []
    const results = responses
      ? sent.slice(sent.findLastIndex((m) => m.role === 'user')).filter((i) => i.type === 'function_call_output').map((i) => resultText(i.output))
      : (Array.isArray(messages.at(-1)?.content) ? messages.at(-1).content : []).filter((b) => b.type === 'tool_result').map((b) => (b.is_error ? `Error: ${b.content}` : resultText(b.content)))
    const asked = messages.filter((m) => m.role === 'user' && (typeof m.content === 'string' || m.content.some((b) => b.type !== 'tool_result')))
    const lastUser = textOf(asked.at(-1)?.content ?? '')
    const uses = body?.tools && !results.length ? wanted(lastUser) : []
    if (forced[provider] === '500') return fail(500, 'api_error', 'internal error', { 'retry-after': '0' })
    if (forced[provider] === 'quota') {
      return provider === 'anthropic'
        ? anthropicError(400, 'invalid_request_error', 'Your credit balance is too low to access the Anthropic API.')
        : openaiError(429, 'insufficient_quota', 'You exceeded your current quota.')
    }
    if (String(key).includes('limit') || lastUser.includes('[429]') || forced[provider] === '429') {
      return fail(429, provider === 'anthropic' ? 'rate_limit_error' : 'rate_limit_exceeded', 'rate limited', { 'retry-after': '0' })
    }
    if (lastUser.includes('[quota]')) {
      return provider === 'anthropic'
        ? anthropicError(400, 'invalid_request_error', 'Your credit balance is too low to access the Anthropic API.')
        : openaiError(429, 'insufficient_quota', 'You exceeded your current quota.')
    }
    if (lastUser.includes('[boom]')) return fail(500, 'api_error', 'internal error', { 'retry-after': '0' })

    const text = results.length ? `رجع لي: ${results.join(' | ')}` : uses.length ? 'لحظة.' : replyFor(provider, asked.length ? [...messages.filter((m) => m.role === 'assistant'), ...asked] : messages)
    const pieces = text.match(/.{1,6}/gsu) ?? [text]
    const slow = lastUser.includes('[slow]')
    const pause = slow ? 120 : delayMs
    const steps = slow ? [...pieces, ...Array.from({ length: 200 }, (_, i) => ` ${i}`)] : pieces

    res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache', connection: 'keep-alive' })
    let closed = false
    req.on('close', () => (closed = true))
    res.on('close', () => (closed = true))
    const write = (s) => !closed && res.write(s)

    if (provider === 'anthropic') {
      const ev = (type, data) => write(`event: ${type}\ndata: ${JSON.stringify({ type, ...data })}\n\n`)
      ev('message_start', {
        message: { id: 'msg_mock', type: 'message', role: 'assistant', model: body.model, content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 100, output_tokens: 1 } }
      })
      ev('content_block_start', { index: 0, content_block: { type: 'text', text: '' } })
      for (const p of steps) {
        if (closed) return
        ev('content_block_delta', { index: 0, delta: { type: 'text_delta', text: p } })
        if (pause) await sleep(pause)
      }
      ev('content_block_stop', { index: 0 })
      uses.forEach((u, i) => {
        ev('content_block_start', { index: i + 1, content_block: { type: 'tool_use', id: u.id, name: u.name, input: {} } })
        for (const p of u.json.match(/.{1,9}/gsu)) ev('content_block_delta', { index: i + 1, delta: { type: 'input_json_delta', partial_json: p } })
        ev('content_block_stop', { index: i + 1 })
      })
      ev('message_delta', { delta: { stop_reason: uses.length ? 'tool_use' : 'end_turn', stop_sequence: null }, usage: { output_tokens: 50 } })
      ev('message_stop', {})
      res.end()
    } else if (responses) {
      let n = 0
      const ev = (type, data) => write(`event: ${type}\ndata: ${JSON.stringify({ type, sequence_number: n++, ...data })}\n\n`)
      const message = { type: 'message', id: 'msg_1', role: 'assistant', status: 'completed', content: [{ type: 'output_text', text, annotations: [] }] }
      const output = [{ type: 'reasoning', id: 'rs_1', summary: [], encrypted_content: 'سر' }, message, ...uses.map((u) => ({ type: 'function_call', id: `fc_${u.id}`, call_id: u.id, name: u.name, arguments: u.json, status: 'completed' }))]
      ev('response.created', { response: { id: 'r', status: 'in_progress', output: [] } })
      ev('response.output_item.added', { output_index: 1, item: { ...message, content: [] } })
      for (const p of steps) {
        if (closed) return
        ev('response.output_text.delta', { item_id: 'msg_1', output_index: 1, content_index: 0, delta: p })
        if (pause) await sleep(pause)
      }
      ev('response.completed', { response: { id: 'r', status: 'completed', output, usage: { input_tokens: 120, output_tokens: 40, total_tokens: 160 } } })
      res.end()
    } else {
      const base = { id: 'chatcmpl-mock', object: 'chat.completion.chunk', created: 1790000000, model: body.model }
      const chunk = (obj) => write(`data: ${JSON.stringify({ ...base, ...obj })}\n\n`)
      chunk({ choices: [{ index: 0, delta: { role: 'assistant', content: '' }, finish_reason: null }] })
      for (const p of steps) {
        if (closed) return
        chunk({ choices: [{ index: 0, delta: { content: p }, finish_reason: null }] })
        if (pause) await sleep(pause)
      }
      chunk({ choices: [{ index: 0, delta: {}, finish_reason: 'stop' }] })
      chunk({ choices: [], usage: { prompt_tokens: 120, completion_tokens: 40, total_tokens: 160 } })
      write('data: [DONE]\n\n')
      res.end()
    }
  })

  await new Promise((r) => server.listen(0, '127.0.0.1', r))
  const { port } = server.address()
  return {
    base: `http://127.0.0.1:${port}`,
    requests,
    /** طلبات المحادثة فقط (بدون قائمة النماذج). */
    chats: () => requests.filter((r) => r.method === 'POST'),
    reset: () => (requests.length = 0),
    setDelay: (ms) => (delayMs = ms),
    setRedirect: (on) => (redirect = on),
    setFail: (provider, kind) => (forced[provider] = kind),
    close: () => new Promise((r) => server.close(r))
  }
}
