import { useState } from 'react'
import { FileUp, FolderOpen, FolderSync, X } from 'lucide-react'
import { api, errorText, useStore } from '../store'
import type { ClaudeFound, ClaudePart, Pack } from '../../shared/types'
import { num } from '../format'
import { Toggle } from './Toggle'

// «أضف من Claude»: ملف أو مجلد فيه كل شغلك، يقول لك وش لقى، وبعدها تستخدمه كل حساباتك.

const ICON = { size: 14, strokeWidth: 1.75, 'aria-hidden': true } as const
const KIND: Record<Pack['kind'], string> = { plugin: 'إضافة', skill: 'سكيل', command: 'أمر', agent: 'وكيل', notes: 'ملاحظات' }

const names = (list: string[]): string => list.slice(0, 8).join('، ') + (list.length > 8 ? ` و${num(list.length - 8)} غيرها` : '')

/** كل شيء لقيناه، وكل سطر له مفتاح. */
function rows(f: ClaudeFound): { part: ClaudePart; label: string; hint: string }[] {
  const skills = [f.plugins.length && `الإضافات: ${num(f.plugins.length)}`, f.skills.length && `السكيلز والأوامر: ${num(f.skills.length)}`].filter(Boolean).join('، ')
  return [
    ...(skills ? [{ part: 'skills' as const, label: skills, hint: names([...f.plugins, ...f.skills]) }] : []),
    ...(f.servers.length ? [{ part: 'servers' as const, label: `خوادم MCP: ${num(f.servers.length)}`, hint: `${names(f.servers)}. تنضاف متوقفة، وتشغّلها أنت` }] : []),
    ...(f.chats ? [{ part: 'chats' as const, label: `محادثات مشاريعك في Claude Code: ${num(f.chats)}`, hint: 'كل مشروع مجموعة. ينتسخ كلامك وردود Claude، بدون سجلات الأدوات' }] : []),
    ...(f.memories ? [{ part: 'memories' as const, label: `ذاكرة المشاريع: ${num(f.memories)}`, hint: 'اللي حفظه Claude عنك وعن شغلك. تقرأها كل حساباتك وقت الحاجة، ومنها ChatGPT' }] : []),
    ...(f.instructions ? [{ part: 'instructions' as const, label: 'تعليمات CLAUDE.md', hint: 'تنضاف للتعليمات الخفية العامة، وتنرسل مع كل رسالة' }] : [])
  ]
}

export function ClaudeImport() {
  const x = useStore((s) => s.extras)
  const toast = useStore((s) => s.toast)
  const setDialog = useStore((s) => s.setDialog)
  const [found, setFound] = useState<ClaudeFound | null>(null)
  const [skip, setSkip] = useState<ClaudePart[]>([])
  const [working, setWorking] = useState<'' | 'read' | 'add'>('')
  const [done, setDone] = useState<string[]>([])
  if (!x) return null

  const attempt = async (state: 'read' | 'add', fn: () => Promise<void>) => {
    setWorking(state)
    try {
      await fn()
    } catch (e) {
      toast(errorText(e), 'error')
    }
    setWorking('')
  }
  const scan = (from: 'here' | 'file' | 'folder') =>
    attempt('read', async () => {
      const f = await api.extras.claudeScan(from)
      if (!f) return
      setDone([])
      setSkip([])
      setFound(f)
    })
  const add = (parts: ClaudePart[]) =>
    attempt('add', async () => {
      const r = await api.extras.claudeAdd(parts)
      useStore.setState({ extras: r.extras })
      // التعليمات العامة ممكن تغيّرت من هنا.
      if (parts.includes('instructions')) useStore.setState({ settings: (await api.bootstrap()).settings })
      setDone(r.lines)
      setFound(null)
    })
  const change = async (fn: () => Promise<typeof x>) => {
    try {
      useStore.setState({ extras: await fn() })
    } catch (e) {
      toast(errorText(e), 'error')
    }
  }
  const list = found ? rows(found) : []
  const parts = list.map((r) => r.part).filter((p) => !skip.includes(p))

  return (
    <div className="plugin-card extra">
      <span className="switch-text-col">
        <span className="switch-label">شغلك من Claude</span>
        <span className="switch-hint">
          حط ملف أو مجلد Claude، وجسر يجيب اللي فيه: الإضافات والسكيلز والأوامر والمشاريع والذاكرة. تستخدمها كل حساباتك، ومنها ChatGPT. الأصل ما يتغير
        </span>
      </span>

      {!found && (
        <div className="extra-actions">
          {x.claudeHere && (
            <button className="btn btn-sm btn-primary" disabled={!!working} onClick={() => void scan('here')}>
              <FolderSync {...ICON} />
              {working === 'read' ? 'أقرأ…' : 'من Claude على هذا الجهاز'}
            </button>
          )}
          <button className="btn btn-sm" disabled={!!working} onClick={() => void scan('file')}>
            <FileUp {...ICON} />
            اختر ملف
          </button>
          <button className="btn btn-sm" disabled={!!working} onClick={() => void scan('folder')}>
            <FolderOpen {...ICON} />
            اختر مجلد
          </button>
        </div>
      )}

      {found && (
        <div className="claude-found" role="group" aria-label="وش لقيت">
          <bdi dir="ltr" className="mono-path" title={found.from}>
            {found.from}
          </bdi>
          {found.export && <p className="switch-hint">هذا تصدير رسمي من حسابك: المحادثات، ومشاريعك إذا كانت فيه.</p>}
          {list.map((r) => (
            <div key={r.part} className="switch-row">
              <span className="switch-text-col">
                <span className="switch-label">{r.label}</span>
                <span className="switch-hint">{r.hint}</span>
              </span>
              <Toggle on={!skip.includes(r.part)} label={r.label} disabled={!!working} onChange={(on) => setSkip(on ? skip.filter((p) => p !== r.part) : [...skip, r.part])} />
            </div>
          ))}
          {found.left.length > 0 && (
            <div className="switch-hint">
              ما ينتقل:
              <ul className="plain-list">
                {found.left.map((l) => (
                  <li key={l}>{l}</li>
                ))}
              </ul>
            </div>
          )}
          {parts.includes('skills') && <p className="switch-hint">السكيلز تعليمات كتبها غيرك أحيانًا. أضف اللي تثق بمصدره، وأي أمر تبي تشغّله يبقى بموافقتك.</p>}
          <div className="extra-actions">
            <button className="btn btn-sm btn-primary" disabled={!!working || (!found.export && parts.length === 0)} onClick={() => void add(parts)}>
              {working === 'add' ? 'أنسخها… ممكن تاخذ دقيقة' : 'أضفها'}
            </button>
            <button
              className="btn btn-sm"
              disabled={!!working}
              onClick={() => {
                setFound(null)
                void api.extras.claudeCancel()
              }}
            >
              إلغاء
            </button>
          </div>
        </div>
      )}

      {done.length > 0 && (
        <div role="status" className="switch-hint claude-done">
          خلصت:
          <ul className="plain-list">
            {done.map((l) => (
              <li key={l}>{l}</li>
            ))}
          </ul>
        </div>
      )}

      {x.packs.length > 0 && (
        <>
          <span className="switch-hint">الحساب يختار المناسب منها لحاله، أو اكتب «/» واسمها في أول رسالتك.</span>
          <ul className="extra-rows pack-rows" aria-label="شغلك من Claude">
            {x.packs.map((p) => (
              <li key={p.id}>
                <span className="switch-text-col">
                  <span>
                    <bdi>{p.name}</bdi> <span className="badge">{KIND[p.kind]}</span>
                  </span>
                  {p.kind === 'plugin' && (
                    <span className="switch-hint" title={p.skills.join('، ')}>
                      {p.skills.length ? names(p.skills) : 'ما فيها سكيلز، وفايدتها داخل Claude Code'}
                    </span>
                  )}
                </span>
                <button
                  className="icon-btn icon-btn-sm2"
                  aria-label={`احذف ${p.name}`}
                  title="احذفها من جسر"
                  onClick={() =>
                    setDialog({
                      type: 'confirm',
                      title: `تحذف «${p.name}» من جسر؟`,
                      body: 'تنحذف نسخة جسر فقط. الأصل عند Claude يبقى.',
                      confirmLabel: 'احذفها',
                      action: () => change(() => api.extras.removePack(p.id))
                    })
                  }
                >
                  <X {...ICON} />
                </button>
                <Toggle on={p.on} label={`${KIND[p.kind]} ${p.name}`} onChange={(on) => void change(() => api.extras.setPack(p.id, on))} />
              </li>
            ))}
          </ul>
        </>
      )}
    </div>
  )
}
