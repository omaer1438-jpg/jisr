import { useCallback, useEffect, useLayoutEffect, useRef, useState, type DragEvent, type FormEvent, type KeyboardEvent as ReactKeyboardEvent } from 'react'
import {
  ChevronDown,
  ChevronLeft,
  Folder,
  FolderCode,
  FolderInput,
  FolderOpen,
  Inbox,
  MoreHorizontal,
  Paperclip,
  Pencil,
  Pin,
  PinOff,
  Plus,
  ScrollText,
  Search,
  SlidersHorizontal,
  Trash2,
  type LucideIcon
} from 'lucide-react'
import { INBOX } from '../../shared/types'
import { attachThread, DRAG } from '../attach'
import { api, errorText, useStore, type Group, type ThreadSummary } from '../store'
import { num, profileLabel, providerColor, readAt, usagePct, usageText } from '../format'
import { AppIcon } from './Logo'
import { UsageRing } from './UsageRing'

const ICON = { size: 18, strokeWidth: 1.75, 'aria-hidden': true } as const

export function Sidebar() {
  const setDialog = useStore((s) => s.setDialog)
  const setView = useStore((s) => s.setView)

  return (
    <aside className="sidebar">
      <div className="sidebar-top">
        <AppIcon size={48} />
        <div className="sidebar-actions">
          <button className="icon-btn" aria-label="بحث" title="بحث (Ctrl+K)" onClick={() => setDialog({ type: 'search' })}>
            <Search {...ICON} />
          </button>
          <button className="icon-btn" aria-label="الإعدادات" title="الإعدادات" onClick={() => setView('settings')}>
            <SlidersHorizontal {...ICON} />
          </button>
        </div>
      </div>

      <NewChatButton />
      <Lists />
      <Accounts />
    </aside>
  )
}

function NewChatButton() {
  const newThread = useStore((s) => s.newThread)
  return (
    <button
      className="new-chat"
      onClick={async () => {
        await newThread()
        requestAnimationFrame(() => document.getElementById('message')?.focus())
      }}
    >
      <Plus {...ICON} />
      محادثة جديدة
    </button>
  )
}

function NewGroupForm({ onDone }: { onDone: () => void }) {
  const [name, setName] = useState('')
  const toast = useStore((s) => s.toast)
  const refreshLists = useStore((s) => s.refreshLists)

  const submit = async (e: FormEvent) => {
    e.preventDefault()
    try {
      await api.groups.create(name)
      await refreshLists()
      onDone()
    } catch (err) {
      toast(errorText(err), 'error')
    }
  }

  return (
    <form className="new-group" onSubmit={submit}>
      <label htmlFor="new-group-name" className="sr-only">
        اسم المجموعة
      </label>
      <input
        id="new-group-name"
        className="field field-sm"
        autoFocus
        maxLength={60}
        placeholder="اسم المجموعة"
        value={name}
        onChange={(e) => setName(e.target.value)}
        onKeyDown={(e) => e.key === 'Escape' && onDone()}
      />
      <button type="submit" className="btn btn-sm">
        إضافة
      </button>
    </form>
  )
}

interface MenuItem {
  label: string
  icon: LucideIcon
  run: () => void
  danger?: boolean
}

export interface MenuState {
  x: number
  y: number
  title: string
  items: MenuItem[]
}

/** قائمة خيارات صغيرة عند مكان الضغط. الأسهم تتنقل، وEsc يقفل ويرجع التركيز لمكانه. */
export function Menu({ menu, onClose }: { menu: MenuState; onClose: () => void }) {
  const ref = useRef<HTMLDivElement>(null)
  const [pos, setPos] = useState({ left: menu.x, top: menu.y })

  useLayoutEffect(() => {
    const el = ref.current!
    const r = el.getBoundingClientRect()
    setPos({ left: Math.max(8, Math.min(menu.x, innerWidth - r.width - 8)), top: Math.max(8, Math.min(menu.y, innerHeight - r.height - 8)) })
    el.querySelector<HTMLButtonElement>('[role="menuitem"]')?.focus()
  }, [menu])

  useEffect(() => {
    const away = (e: Event): void => {
      if (!ref.current?.contains(e.target as Node)) onClose()
    }
    const close = (): void => onClose()
    document.addEventListener('pointerdown', away, true)
    window.addEventListener('resize', close)
    window.addEventListener('blur', close)
    return () => {
      document.removeEventListener('pointerdown', away, true)
      window.removeEventListener('resize', close)
      window.removeEventListener('blur', close)
    }
  }, [onClose])

  const keys = (e: ReactKeyboardEvent): void => {
    const items = [...ref.current!.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')]
    const i = items.indexOf(document.activeElement as HTMLButtonElement)
    if (e.key === 'Escape' || e.key === 'Tab') {
      e.preventDefault()
      e.stopPropagation()
      onClose()
    } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault()
      items[(i + (e.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length]?.focus()
    } else if (e.key === 'Home' || e.key === 'End') {
      e.preventDefault()
      items[e.key === 'Home' ? 0 : items.length - 1]?.focus()
    }
  }

  return (
    <div ref={ref} className="menu" role="menu" aria-label={menu.title} style={pos} onKeyDown={keys}>
      <div className="menu-title" aria-hidden="true">
        {menu.title}
      </div>
      {menu.items.map((it) => (
        <button
          key={it.label}
          role="menuitem"
          className={`menu-item${it.danger ? ' menu-danger' : ''}`}
          onClick={() => {
            onClose()
            it.run()
          }}
        >
          <it.icon size={16} strokeWidth={1.75} aria-hidden />
          {it.label}
        </button>
      ))}
    </div>
  )
}

/** تحريك المحادثات بالسحب: يسقطها على مجموعة أو على «الأخيرة». */
function useDrop(groupId: string): { over: boolean; props: Record<string, (e: DragEvent) => void> } {
  const moveThread = useStore((s) => s.moveThread)
  const [over, setOver] = useState(false)
  const ours = (e: DragEvent): boolean => e.dataTransfer.types.includes(DRAG)
  return {
    over,
    props: {
      onDragOver: (e) => {
        if (!ours(e)) return
        e.preventDefault()
        e.dataTransfer.dropEffect = 'move'
        setOver(true)
      },
      onDragLeave: () => setOver(false),
      onDrop: (e) => {
        setOver(false)
        const id = e.dataTransfer.getData(DRAG)
        if (!id) return
        e.preventDefault()
        void moveThread(id, groupId)
      }
    }
  }
}

function ThreadRow({ t, i, flat, onMenu }: { t: ThreadSummary; i: number; flat?: boolean; onMenu: (t: ThreadSummary, x: number, y: number) => void }) {
  const current = useStore((s) => s.activeThreadId === t.id)
  const openThread = useStore((s) => s.openThread)
  return (
    <li
      className={`anim-up thread-row${flat ? ' flat' : ''}`}
      style={{ animationDelay: `${Math.min(i, 6) * 0.06}s` }}
      draggable
      onDragStart={(e) => {
        e.dataTransfer.setData(DRAG, t.id)
        e.dataTransfer.effectAllowed = 'copyMove'
      }}
    >
      <button
        className="thread-btn"
        aria-current={current ? 'page' : undefined}
        onClick={() => void openThread(t.id)}
        onContextMenu={(e) => {
          e.preventDefault()
          onMenu(t, e.clientX, e.clientY)
        }}
      >
        <span className="thread-title">{t.title}</span>
        <span className="dots" aria-hidden="true">
          {t.authors.slice(0, 4).map((a) => (
            <span key={a.key} className="dot dot-6" style={{ background: providerColor[a.provider] }} />
          ))}
        </span>
      </button>
      <button
        className="icon-btn icon-btn-sm row-more"
        aria-label="خيارات المحادثة"
        title="خيارات"
        aria-haspopup="menu"
        onClick={(e) => {
          const r = e.currentTarget.getBoundingClientRect()
          onMenu(t, r.left, r.bottom + 4)
        }}
      >
        <MoreHorizontal size={16} strokeWidth={1.75} aria-hidden />
      </button>
    </li>
  )
}

function Lists() {
  const groups = useStore((s) => s.groups)
  const threads = useStore((s) => s.threads)
  const pinned = useStore((s) => s.pinned)
  const inboxCount = useStore((s) => s.inboxCount)
  const expanded = useStore((s) => s.expanded)
  const extras = useStore((s) => s.extras)
  const toggleGroup = useStore((s) => s.toggleGroup)
  const loadThreads = useStore((s) => s.loadThreads)
  const newThread = useStore((s) => s.newThread)
  const pinThread = useStore((s) => s.pinThread)
  const moveThread = useStore((s) => s.moveThread)
  const deleteThread = useStore((s) => s.deleteThread)
  const refreshLists = useStore((s) => s.refreshLists)
  const setDialog = useStore((s) => s.setDialog)
  const toast = useStore((s) => s.toast)
  const [adding, setAdding] = useState(false)
  const [menu, setMenu] = useState<MenuState | null>(null)
  const back = useRef<HTMLElement | null>(null)
  const inbox = useDrop(INBOX)
  const recent = threads[INBOX] ?? []

  const open = (m: MenuState): void => {
    back.current = document.activeElement as HTMLElement | null
    setMenu(m)
  }
  const close = useCallback(() => {
    setMenu(null)
    const el = back.current
    if (el?.isConnected) requestAnimationFrame(() => el.focus())
  }, [])

  const moveItems = (t: ThreadSummary): MenuItem[] => [
    ...(t.groupId !== INBOX ? [{ label: 'الأخيرة', icon: Inbox, run: () => void moveThread(t.id, INBOX) }] : []),
    ...groups.filter((g) => g.id !== t.groupId).map((g) => ({ label: g.name, icon: g.folder ? FolderCode : Folder, run: () => void moveThread(t.id, g.id) }))
  ]

  const threadMenu = (t: ThreadSummary, x: number, y: number): void =>
    open({
      x,
      y,
      title: t.title,
      items: [
        { label: t.pinned ? 'إلغاء التثبيت' : 'تثبيت فوق', icon: t.pinned ? PinOff : Pin, run: () => void pinThread(t.id, !t.pinned) },
        ...(t.id === useStore.getState().activeThreadId ? [] : [{ label: 'أرفقها في المحادثة المفتوحة', icon: Paperclip, run: () => void attachThread(t.id) }]),
        { label: 'نقل إلى…', icon: FolderInput, run: () => requestAnimationFrame(() => open({ x, y, title: `نقل «${t.title}» إلى`, items: moveItems(t) })) },
        {
          label: 'إعادة تسمية',
          icon: Pencil,
          run: () =>
            setDialog({
              type: 'text',
              title: 'إعادة تسمية المحادثة',
              label: 'اسم المحادثة',
              value: t.title,
              max: 120,
              confirmLabel: 'حفظ',
              action: async (v) => {
                await api.threads.rename(t.id, v)
                await refreshLists()
              }
            })
        },
        {
          label: 'حذف',
          icon: Trash2,
          danger: true,
          run: () =>
            setDialog({
              type: 'confirm',
              title: 'حذف المحادثة؟',
              body: `«${t.title}» ستُحذف نهائيًا من جهازك.`,
              confirmLabel: 'حذف',
              danger: true,
              action: () => deleteThread(t.id)
            })
        }
      ]
    })

  const allowed = (folder: string): boolean => (extras?.folders ?? []).some((f) => f.toLowerCase() === folder.toLowerCase())

  const groupMenu = (g: Group, x: number, y: number): void =>
    open({
      x,
      y,
      title: g.name,
      items: [
        {
          label: 'محادثة جديدة هنا',
          icon: Plus,
          run: async () => {
            await newThread(g.id)
            requestAnimationFrame(() => document.getElementById('message')?.focus())
          }
        },
        {
          label: 'تعليمات المجموعة',
          icon: ScrollText,
          run: () =>
            setDialog({
              type: 'text',
              title: `تعليمات «${g.name}»`,
              label: 'التعليمات',
              value: g.prompt,
              max: 20_000,
              multiline: true,
              hint: 'كل محادثة في هذي المجموعة تمشي عليها، مع أي حساب.',
              confirmLabel: 'حفظ',
              action: async (v) => {
                await api.groups.setPrompt(g.id, v)
                await refreshLists()
              }
            })
        },
        ...(g.folder && !allowed(g.folder)
          ? [
              {
                label: 'اسمح بقراءة مجلد المشروع',
                icon: FolderOpen,
                run: () =>
                  setDialog({
                    type: 'confirm',
                    title: 'تسمح بمجلد المشروع؟',
                    body: `حساباتك تقدر تقرأ الملفات في ${g.folder} لما تسألها عن «${g.name}». تقدر تشيله من الإعدادات متى ما بغيت.`,
                    confirmLabel: 'اسمح',
                    action: async () => {
                      await api.groups.allowFolder(g.id)
                      toast(`صار مجلد «${g.name}» مسموح.`)
                    }
                  })
              }
            ]
          : []),
        {
          label: 'إعادة تسمية',
          icon: Pencil,
          run: () =>
            setDialog({
              type: 'text',
              title: 'إعادة تسمية المجموعة',
              label: 'اسم المجموعة',
              value: g.name,
              max: 60,
              confirmLabel: 'حفظ',
              action: async (v) => {
                await api.groups.rename(g.id, v)
                await refreshLists()
              }
            })
        },
        {
          label: 'حذف المجموعة',
          icon: Trash2,
          danger: true,
          run: () =>
            setDialog({
              type: 'confirm',
              title: 'حذف المجموعة؟',
              body: `«${g.name}» ومحادثاتها (${num(g.count)}) تنحذف نهائيًا من جهازك. انقل اللي تبيه قبل.`,
              confirmLabel: 'حذف',
              danger: true,
              action: async () => {
                await api.groups.remove(g.id)
                await refreshLists()
                if (!useStore.getState().detail) await newThread()
              }
            })
        }
      ]
    })

  return (
    <div className="groups">
      <div className="groups-scroll">
        {pinned.length > 0 && (
          <section className="list-section" aria-labelledby="pinned-label">
            <div className="section-label">
              <span id="pinned-label">المثبتة</span>
            </div>
            <ul className="thread-list">
              {pinned.map((t, i) => (
                <ThreadRow key={t.id} t={t} i={i} flat onMenu={threadMenu} />
              ))}
            </ul>
          </section>
        )}

        <section className={`list-section drop-zone${inbox.over ? ' drop-over' : ''}`} aria-labelledby="recent-label" {...inbox.props}>
          <div className="section-label">
            <span id="recent-label">الأخيرة</span>
            {inboxCount > 0 && <span>{num(inboxCount)}</span>}
          </div>
          {recent.length === 0 ? (
            <p className="list-empty">المحادثات الجديدة تطلع هنا، وتقدر تسحبها لأي مجموعة.</p>
          ) : (
            <ul className="thread-list" id={`group-${INBOX}`}>
              {recent.map((t, i) => (
                <ThreadRow key={t.id} t={t} i={i} flat onMenu={threadMenu} />
              ))}
              {recent.length < inboxCount && (
                <li className="flat">
                  <button className="more-btn" onClick={() => void loadThreads(INBOX, true)}>
                    عرض المزيد ({num(inboxCount - recent.length)})
                  </button>
                </li>
              )}
            </ul>
          )}
        </section>

        <nav className="list-section" aria-label="المجموعات">
          <div className="section-label">
            <span>المجموعات</span>
            <button
              className="icon-btn icon-btn-sm"
              aria-label="مجموعة جديدة"
              title="مجموعة جديدة"
              aria-expanded={adding}
              onClick={() => setAdding((v) => !v)}
            >
              <Plus size={14} strokeWidth={1.75} aria-hidden />
            </button>
          </div>
          {adding && <NewGroupForm onDone={() => setAdding(false)} />}
          {groups.map((g) => (
            <GroupBlock key={g.id} g={g} list={threads[g.id] ?? []} open={!!expanded[g.id]} onToggle={() => toggleGroup(g.id)} onMore={() => void loadThreads(g.id, true)} onMenu={groupMenu} onThreadMenu={threadMenu} />
          ))}
        </nav>
      </div>
      {menu && <Menu menu={menu} onClose={close} />}
    </div>
  )
}

function GroupBlock(props: {
  g: Group
  list: ThreadSummary[]
  open: boolean
  onToggle: () => void
  onMore: () => void
  onMenu: (g: Group, x: number, y: number) => void
  onThreadMenu: (t: ThreadSummary, x: number, y: number) => void
}) {
  const { g, list, open } = props
  const drop = useDrop(g.id)
  const listId = `group-${g.id}`
  const Icon = g.folder ? FolderCode : Folder
  return (
    <div className={`group${drop.over ? ' drop-over' : ''}`} {...drop.props}>
      <div className="group-head">
        <button
          className="group-btn"
          aria-expanded={open}
          aria-controls={open ? listId : undefined}
          title={g.folder ?? undefined}
          onClick={props.onToggle}
          onContextMenu={(e) => {
            e.preventDefault()
            props.onMenu(g, e.clientX, e.clientY)
          }}
        >
          <Icon size={16} strokeWidth={1.75} aria-hidden className="muted-icon" />
          <span className="group-name">{g.name}</span>
          <span className="group-count">
            {num(g.count)}
            <span className="sr-only"> محادثات</span>
          </span>
          {open ? (
            <ChevronDown size={14} strokeWidth={1.75} aria-hidden className="muted-icon" />
          ) : (
            <ChevronLeft size={14} strokeWidth={1.75} aria-hidden className="muted-icon" />
          )}
        </button>
        <button
          className="icon-btn icon-btn-sm row-more"
          aria-label="خيارات المجموعة"
          title="خيارات"
          aria-haspopup="menu"
          onClick={(e) => {
            const r = e.currentTarget.getBoundingClientRect()
            props.onMenu(g, r.left, r.bottom + 4)
          }}
        >
          <MoreHorizontal size={16} strokeWidth={1.75} aria-hidden />
        </button>
      </div>

      {open && (
        <ul className="thread-list" id={listId}>
          {list.map((t, i) => (
            <ThreadRow key={t.id} t={t} i={i} onMenu={props.onThreadMenu} />
          ))}
          {list.length < g.count && (
            <li>
              <button className="more-btn" onClick={props.onMore}>
                عرض المزيد ({num(g.count - list.length)})
              </button>
            </li>
          )}
        </ul>
      )}
    </div>
  )
}

function Accounts() {
  const profiles = useStore((s) => s.profiles)
  const activeProfileId = useStore((s) => s.settings?.activeProfileId ?? null)
  const setActiveProfile = useStore((s) => s.setActiveProfile)
  const setView = useStore((s) => s.setView)
  const setDialog = useStore((s) => s.setDialog)

  return (
    <section className="accounts" aria-label="الحسابات">
      <div className="section-label">
        <span>الحسابات</span>
        {profiles.length > 0 && <span className="accounts-key">{profiles.some((p) => p.kind === 'plan') ? 'الخارجية أسبوع' : 'الخارجية أسبوع · الداخلية يوم'}</span>}
        <button className="icon-btn icon-btn-sm" aria-label="إضافة حساب" title="إضافة حساب" onClick={() => setDialog({ type: 'account' })}>
          <Plus size={16} strokeWidth={1.75} aria-hidden />
        </button>
      </div>
      {profiles.length === 0 && (
        <button className="account-empty" onClick={() => setView('settings', 'accounts')}>
          <Plus size={16} strokeWidth={1.75} aria-hidden />
          أضف حسابك الأول
        </button>
      )}
      {profiles.map((p) => {
        const u = usagePct(p)
        return (
          <button
            key={p.id}
            className="account-btn"
            aria-pressed={p.id === activeProfileId}
            onClick={() => setActiveProfile(p.id)}
            title={`اجعله الحساب الذي يرد${p.usage ? `. آخر قراءة للحد ${readAt(p.usage.at)}` : ''}`}
          >
            <UsageRing day={u.day} week={u.week} color={providerColor[p.provider]} />
            <span className="account-text">
              <span className="account-name">{profileLabel(p)}</span>
              <span className="account-usage">{usageText(p)}</span>
            </span>
            {p.hotkey && (
              <kbd className="account-key" dir="ltr">
                Ctrl+{p.hotkey}
              </kbd>
            )}
          </button>
        )
      })}
    </section>
  )
}
