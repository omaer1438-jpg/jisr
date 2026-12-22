// محرك صوت وهمي: نفس رسائل src/main/voice-engine.ts بدون نموذج ولا كرت شاشة.
// ملف crash بجنب مجلد الصوت يخليه يتعطل وهو يكتب.
const { appendFileSync, existsSync } = require('node:fs')
const { join } = require('node:path')
const dir = process.argv[2]
const port = process.parentPort
let runs = 0
port.on('message', ({ data }) => {
  appendFileSync(join(dir, 'asked.jsonl'), JSON.stringify({ type: data.type, samples: data.audio?.length, quick: data.quick, draft: data.draft }) + '\n')
  if (data.type === 'load') return port.postMessage({ type: 'ready' })
  if (data.type !== 'run') return
  if (existsSync(join(dir, 'crash'))) process.exit(3)
  runs++
  const text = data.quick && runs === 1 ? 'كلام من' : 'كلام من المحرك السريع'
  port.postMessage({ type: 'text', id: data.id, text: 'كلام', done: false })
  setTimeout(() => port.postMessage({ type: 'text', id: data.id, text, done: true }), 30)
})
