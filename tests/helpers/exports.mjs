// ملفات تصدير وهمية بنفس شكل التصدير الرسمي من Claude و ChatGPT، وصانع ZIP صغير بدون مكتبات.

import { writeFileSync } from 'node:fs'

/* ───────── ZIP (بدون ضغط) ───────── */

const CRC_TABLE = Array.from({ length: 256 }, (_, n) => {
  let c = n
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
  return c >>> 0
})

function crc32(buf) {
  let c = 0xffffffff
  for (const b of buf) c = CRC_TABLE[(c ^ b) & 0xff] ^ (c >>> 8)
  return (c ^ 0xffffffff) >>> 0
}

/** @param {Record<string, string | Buffer>} files */
export function zip(files) {
  const locals = []
  const centrals = []
  let offset = 0
  for (const [name, content] of Object.entries(files)) {
    const data = Buffer.isBuffer(content) ? content : Buffer.from(content, 'utf8')
    const nameBuf = Buffer.from(name, 'utf8')
    const crc = crc32(data)
    const local = Buffer.alloc(30)
    local.writeUInt32LE(0x04034b50, 0)
    local.writeUInt16LE(20, 4)
    local.writeUInt16LE(0x0800, 6) // أسماء UTF-8
    local.writeUInt16LE(0, 8) // بدون ضغط
    local.writeUInt32LE(crc, 14)
    local.writeUInt32LE(data.length, 18)
    local.writeUInt32LE(data.length, 22)
    local.writeUInt16LE(nameBuf.length, 26)
    locals.push(local, nameBuf, data)

    const central = Buffer.alloc(46)
    central.writeUInt32LE(0x02014b50, 0)
    central.writeUInt16LE(20, 4)
    central.writeUInt16LE(20, 6)
    central.writeUInt16LE(0x0800, 8)
    central.writeUInt32LE(crc, 16)
    central.writeUInt32LE(data.length, 20)
    central.writeUInt32LE(data.length, 24)
    central.writeUInt16LE(nameBuf.length, 28)
    central.writeUInt32LE(offset, 42)
    centrals.push(central, nameBuf)
    offset += 30 + nameBuf.length + data.length
  }
  const centralSize = centrals.reduce((n, b) => n + b.length, 0)
  const end = Buffer.alloc(22)
  end.writeUInt32LE(0x06054b50, 0)
  end.writeUInt16LE(Object.keys(files).length, 8)
  end.writeUInt16LE(Object.keys(files).length, 10)
  end.writeUInt32LE(centralSize, 12)
  end.writeUInt32LE(offset, 16)
  return Buffer.concat([...locals, ...centrals, end])
}

/* ───────── Claude ───────── */

const iso = (minutes) => new Date(Date.UTC(2026, 0, 2, 10, minutes)).toISOString()

function claudeMessage(uuid, sender, text, minute, extra = {}) {
  return {
    uuid,
    text,
    content: [{ start_timestamp: iso(minute), stop_timestamp: iso(minute), type: 'text', text, citations: [] }],
    sender,
    created_at: iso(minute),
    updated_at: iso(minute),
    attachments: [],
    files: [],
    ...extra
  }
}

export function claudeConversations({ extraMessage = false } = {}) {
  const trip = {
    uuid: 'claude-conv-trip',
    name: 'خطة رحلة العلا',
    summary: '',
    created_at: iso(0),
    updated_at: iso(5),
    account: { uuid: 'acct-1' },
    chat_messages: [
      claudeMessage('c-m1', 'human', 'ساعدني أخطط رحلة إلى العلا لثلاثة أيام', 0),
      claudeMessage('c-m2', 'assistant', 'أكيد! **اليوم الأول**: الحجر.\n\n- اليوم الثاني: جبل الفيل\n- اليوم الثالث: البلدة القديمة', 1),
      claudeMessage('c-m3', 'human', 'وكم الميزانية التقريبية؟', 2),
      claudeMessage('c-m4', 'assistant', 'تقريبًا ٣٠٠٠ ريال للشخص.', 3)
    ]
  }
  if (extraMessage) trip.chat_messages.push(claudeMessage('c-m5', 'human', 'وأفضل وقت للزيارة؟', 6), claudeMessage('c-m6', 'assistant', 'من أكتوبر إلى مارس.', 7))
  const code = {
    uuid: 'claude-conv-code',
    name: '',
    created_at: iso(10),
    updated_at: iso(12),
    account: { uuid: 'acct-1' },
    chat_messages: [
      claudeMessage('c-k1', 'human', 'وش الخطأ في هذا الكود؟', 10, {
        attachments: [{ file_name: 'app.py', file_size: 30, file_type: 'text/x-python', extracted_content: 'print("hi"\n' }]
      }),
      claudeMessage('c-k2', 'assistant', 'ناقصك قوس الإغلاق: `print("hi")`', 11),
      // رسالة فاضية (مثل صورة بدون نص): تُتجاهل
      { uuid: 'c-k3', text: '', content: [], sender: 'human', created_at: iso(12), attachments: [], files: [{ file_name: 'screen.png' }] }
    ]
  }
  return [trip, code]
}

export function claudeExport(opts) {
  return zip({
    'users.json': JSON.stringify([{ uuid: 'acct-1', full_name: 'مستخدم تجريبي' }]),
    'projects.json': '[]',
    'conversations.json': JSON.stringify(claudeConversations(opts))
  })
}

/* ───────── ChatGPT ───────── */

const sec = (minutes) => Date.UTC(2026, 0, 3, 9, minutes) / 1000 + 0.123

function node(id, parent, children, message) {
  return { id, message, parent, children }
}

function gptMessage(id, role, parts, minute, extra = {}) {
  return {
    id,
    author: { role, name: null, metadata: {} },
    create_time: sec(minute),
    update_time: null,
    content: { content_type: 'text', parts },
    status: 'finished_successfully',
    end_turn: true,
    weight: 1,
    metadata: role === 'assistant' ? { model_slug: 'gpt-5' } : {},
    recipient: 'all',
    ...extra
  }
}

export function chatgptConversation({ id = 'gpt-conv-kabsa', extra = false } = {}) {
  const mapping = {
    root: node('root', null, ['sys'], null),
    sys: node('sys', 'root', ['u1'], {
      ...gptMessage('sys', 'system', [''], 0),
      metadata: { is_visually_hidden_from_conversation: true }
    }),
    u1: node('u1', 'sys', ['a-old', 'a1'], gptMessage('u1', 'user', ['كيف أسوي كبسة دجاج؟'], 1)),
    // فرع قديم (أعاد توليد الرد): لا يُستورد
    'a-old': node('a-old', 'u1', [], gptMessage('a-old', 'assistant', ['رد قديم لا يظهر'], 2)),
    a1: node('a1', 'u1', ['tool1'], gptMessage('a1', 'assistant', ['المقادير: رز، دجاج، بهارات كبسة.citeturn0search0 【4:0†source】'], 3)),
    // أداة البحث: لا تُستورد
    tool1: node('tool1', 'a1', ['u2'], { ...gptMessage('tool1', 'tool', ['search results'], 4), recipient: 'all' }),
    u2: node('u2', 'tool1', ['a2'], gptMessage('u2', 'user', ['وكم دقيقة على النار؟'], 5)),
    a2: node('a2', 'u2', extra ? ['u3'] : [], gptMessage('a2', 'assistant', ['حوالي ٤٥ دقيقة على نار هادئة.'], 6))
  }
  if (extra) {
    mapping.u3 = node('u3', 'a2', ['a3'], gptMessage('u3', 'user', ['وأقدر أستبدل الدجاج باللحم؟'], 8))
    mapping.a3 = node('a3', 'u3', [], gptMessage('a3', 'assistant', ['نعم، بس زد الوقت إلى ساعتين.'], 9))
  }
  return {
    title: 'وصفة كبسة',
    create_time: sec(0),
    update_time: sec(extra ? 9 : 6),
    mapping,
    moderation_results: [],
    current_node: extra ? 'a3' : 'a2',
    conversation_id: id,
    id
  }
}

export function chatgptExport({ extra = false, more = [] } = {}) {
  return zip({
    'user.json': JSON.stringify({ id: 'user-1' }),
    'message_feedback.json': '[]',
    'chat.html': '<html><body>chat</body></html>',
    'conversations.json': JSON.stringify([chatgptConversation({ extra }), ...more])
  })
}

/** تصدير كبير جدًا (آلاف المحادثات) لاختبار القراءة المتدفقة. */
export function writeBigChatgptJson(path, count) {
  const parts = ['[']
  for (let i = 0; i < count; i++) {
    const c = chatgptConversation({ id: `big-${i}` })
    c.title = `محادثة كبيرة ${i}`
    parts.push((i ? ',' : '') + JSON.stringify(c))
  }
  parts.push(']')
  writeFileSync(path, parts.join(''))
}
