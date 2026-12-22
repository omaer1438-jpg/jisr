import { app, safeStorage } from 'electron'
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { UserError } from './errors'

// المفاتيح مشفّرة بـ safeStorage (سلسلة مفاتيح النظام)، ملف لكل حساب باسم معرّفه.
// لا تُرسل أبدًا للواجهة، ولا تُكتب في قاعدة البيانات.

const ID = /^[0-9a-f-]{36}$/

function fileFor(id: string): string {
  if (!ID.test(id)) throw new Error('bad profile id')
  return join(app.getPath('userData'), 'vault', `${id}.bin`)
}

export async function saveKey(id: string, key: string): Promise<void> {
  if (!(await safeStorage.isAsyncEncryptionAvailable())) {
    throw new UserError('التشفير غير متاح على هذا الجهاز، فما حفظت المفتاح.')
  }
  const file = fileFor(id)
  const sealed = await safeStorage.encryptStringAsync(key)
  mkdirSync(join(app.getPath('userData'), 'vault'), { recursive: true })
  writeFileSync(file, sealed, { mode: 0o600 })
}

export async function readKey(id: string): Promise<string | null> {
  let sealed: Buffer
  try {
    sealed = readFileSync(fileFor(id))
  } catch {
    return null
  }
  try {
    const { result, shouldReEncrypt } = await safeStorage.decryptStringAsync(sealed)
    // النظام بدّل مفتاح التشفير: نعيد حفظه بالمفتاح الجديد.
    if (shouldReEncrypt) await saveKey(id, result).catch(() => undefined)
    return result
  } catch {
    return null
  }
}

export function hasKey(id: string): boolean {
  return existsSync(fileFor(id))
}

export function removeKey(id: string): void {
  rmSync(fileFor(id), { force: true })
}
