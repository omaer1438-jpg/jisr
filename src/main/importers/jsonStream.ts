import type { Readable } from 'node:stream'

/**
 * يقرأ مصفوفة JSON كبيرة عنصرًا عنصرًا بدون تحميل الملف كله كنص واحد.
 * ملفات التصدير قد تتجاوز مئات الميغابايتات.
 */
export async function forEachArrayItem(stream: Readable, onItem: (item: unknown) => void | Promise<void>): Promise<number> {
  stream.setEncoding('utf8')
  let started = false
  let finished = false
  let depth = 0
  let inString = false
  let escaped = false
  let buffer = ''
  let count = 0

  for await (const chunk of stream as AsyncIterable<string>) {
    if (finished) continue
    let start = depth > 0 ? 0 : -1
    for (let i = 0; i < chunk.length; i++) {
      const c = chunk[i]
      if (inString) {
        if (escaped) escaped = false
        else if (c === '\\') escaped = true
        else if (c === '"') inString = false
        continue
      }
      if (!started) {
        if (c === '[') started = true
        else if (c !== '﻿' && c.trim() !== '') throw new Error('not a JSON array')
        continue
      }
      if (depth === 0) {
        if (c === '{' || c === '[') {
          depth = 1
          start = i
        } else if (c === ']') {
          finished = true
          break
        } else if (c === '"') {
          throw new Error('unexpected value in array')
        }
        continue
      }
      if (c === '"') inString = true
      else if (c === '{' || c === '[') depth++
      else if (c === '}' || c === ']') {
        depth--
        if (depth === 0) {
          buffer += chunk.slice(start, i + 1)
          const item = JSON.parse(buffer) as unknown
          buffer = ''
          start = -1
          count++
          await onItem(item)
        }
      }
    }
    if (depth > 0 && start >= 0) buffer += chunk.slice(start)
  }
  if (!started) throw new Error('empty file')
  return count
}
