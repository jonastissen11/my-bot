import { useRef, useState } from 'react'
import { api, type Bot, type Conversation, type Section } from './api'
import { Avatar, GroupAvatar, SettingsIcon } from './Avatar'
import { ContextMenu, type MenuItem } from './ContextMenu'
import { useLongPress } from './mobile'

interface Props {
  bots: Bot[]
  conversations: Conversation[]
  sections: Section[]
  activeId: string | null
  onSelect: (id: string) => void
  onChanged: () => void
  onNewChat: () => void
  onNewSection: (moveChatId?: string) => void
  onRenameSection: (section: Section) => void
  onRename: (c: Conversation) => void
  onOpenConnections: () => void
  onSettings: () => void
  onLogout: () => void
}

/** Ein Abschnitt der Seitenleiste: die festen („Gruppen“, „Privat“) und deine eigenen Bereiche. */
interface Block {
  key: string
  title: string
  items: Conversation[]
  /** Eigener Bereich (kann umbenannt, verschoben und gelöscht werden). */
  custom?: Section
  /** Darf diese Unterhaltung hierher gezogen werden? */
  accepts: (c: Conversation) => boolean
  /** Welche Bereichs-ID bekommt eine hierher gezogene Unterhaltung (null = kein eigener Bereich)? */
  target: string | null
}

const COLLAPSE_KEY = 'mybot.collapsedSections'
const loadCollapsed = (): Record<string, boolean> => {
  try {
    return JSON.parse(localStorage.getItem(COLLAPSE_KEY) ?? '{}')
  } catch {
    return {}
  }
}

export function Sidebar(p: Props) {
  const [query, setQuery] = useState<string | null>(null)
  const [menu, setMenu] = useState<{ x: number; y: number; items: MenuItem[] } | null>(null)
  const [showHidden, setShowHidden] = useState(false)
  const [collapsed, setCollapsed] = useState<Record<string, boolean>>(loadCollapsed)
  const [dragOver, setDragOver] = useState<string | null>(null)
  const dragging = useRef<Conversation | null>(null)
  const lp = useLongPress() // Langdruck ersetzt am Handy den Rechtsklick

  const botOf = (id: string) => p.bots.find((b) => b.id === id)
  const botsOf = (c: Conversation) => c.botIds.map(botOf).filter((b): b is Bot => !!b)
  const roleOf = (c: Conversation) => (c.kind === 'dm' ? botsOf(c)[0]?.role ?? '' : '')

  const q = query?.trim().toLowerCase()
  const matches = (c: Conversation) => !q || c.title.toLowerCase().includes(q) || c.preview.toLowerCase().includes(q)

  const visible = p.conversations.filter((c) => !c.hidden && matches(c))
  const hidden = p.conversations.filter((c) => c.hidden && matches(c))
  const pinned = visible.filter((c) => c.pinned).sort((a, b) => a.pinnedAt - b.pinnedAt)
  const rest = visible.filter((c) => !c.pinned)

  const blocks: Block[] = [
    { key: 'groups', title: 'Gruppen', items: rest.filter((c) => c.kind === 'group' && !c.sectionId), accepts: (c) => c.kind === 'group', target: null },
    { key: 'private', title: 'Privat', items: rest.filter((c) => c.kind === 'dm' && !c.sectionId), accepts: (c) => c.kind === 'dm', target: null },
    ...p.sections.map((s) => ({
      key: s.id,
      title: s.name,
      items: rest.filter((c) => c.sectionId === s.id),
      custom: s,
      accepts: () => true,
      target: s.id as string | null,
    })),
  ]

  const toggle = (key: string) =>
    setCollapsed((cur) => {
      const next = { ...cur, [key]: !cur[key] }
      try {
        localStorage.setItem(COLLAPSE_KEY, JSON.stringify(next))
      } catch {
        // ohne Speicher bleibt der Zustand nur für diese Sitzung
      }
      return next
    })

  const patch = async (id: string, change: Parameters<typeof api.patchChat>[1]) => {
    await api.patchChat(id, change)
    p.onChanged()
  }

  const sectionMenu = (e: React.MouseEvent, section: Section) => {
    e.preventDefault()
    sectionMenuAt(e.clientX, e.clientY, section)
  }

  const sectionMenuAt = (x: number, y: number, section: Section) => {
    const index = p.sections.findIndex((s) => s.id === section.id)
    setMenu({
      x,
      y,
      items: [
        { label: 'Bereich umbenennen', icon: '✎', onClick: () => p.onRenameSection(section) },
        ...(index > 0 ? [{ label: 'Nach oben', icon: '↑', onClick: () => api.moveSection(section.id, 'up').then(p.onChanged) }] : []),
        ...(index < p.sections.length - 1 ? [{ label: 'Nach unten', icon: '↓', onClick: () => api.moveSection(section.id, 'down').then(p.onChanged) }] : []),
        {
          label: 'Bereich löschen', icon: '🗑', danger: true, divider: true,
          onClick: async () => {
            if (confirm(`Bereich „${section.name}“ löschen? Die Chats darin bleiben erhalten und wandern zurück zu „Gruppen“ bzw. „Privat“.`)) {
              await api.deleteSection(section.id)
              p.onChanged()
            }
          },
        },
      ],
    })
  }

  const openMenu = (e: React.MouseEvent, c: Conversation) => {
    e.preventDefault()
    openMenuAt(e.clientX, e.clientY, c)
  }

  const openMenuAt = (x: number, y: number, c: Conversation) => {
    const move: MenuItem[] = [
      ...p.sections.map((s) => ({ label: s.name, icon: c.sectionId === s.id ? '✓' : '', onClick: () => patch(c.id, { sectionId: s.id }) })),
      ...(c.sectionId ? [{ label: 'Kein Bereich', icon: '', onClick: () => patch(c.id, { sectionId: null }) }] : []),
      { label: 'Neuer Bereich …', icon: '＋', onClick: () => p.onNewSection(c.id) },
    ]
    setMenu({
      x,
      y,
      items: [
        { label: c.pinned ? 'Lösen' : 'Anheften', icon: '📌', onClick: () => patch(c.id, { pinned: !c.pinned }) },
        { label: 'Verschieben nach', icon: '🗂', submenu: move },
        { label: c.unread ? 'Als gelesen markieren' : 'Als ungelesen markieren', icon: '🔔', onClick: () => patch(c.id, { unread: !c.unread }) },
        { label: c.kind === 'dm' ? 'Bot umbenennen' : 'Gruppe umbenennen', icon: '✎', divider: true, onClick: () => p.onRename(c) },
        { label: 'Unterhaltungs-ID kopieren', icon: '⧉', onClick: () => navigator.clipboard?.writeText(c.id) },
        c.hidden
          ? { label: 'Wieder in der Seitenleiste zeigen', icon: '👁', divider: true, onClick: () => patch(c.id, { hidden: false }) }
          : { label: 'Aus der Seitenleiste ausblenden', icon: '🚫', divider: true, onClick: () => patch(c.id, { hidden: true }) },
        ...(c.kind === 'group'
          ? [{
              label: 'Gruppe löschen', icon: '🗑', danger: true,
              onClick: async () => {
                if (confirm(`Gruppe „${c.title}“ löschen?`)) {
                  await api.deleteChat(c.id)
                  p.onChanged()
                }
              },
            }]
          : []),
      ],
    })
  }

  // Bewusst Funktionen statt Komponenten: Sie dürfen bei einer Änderung nicht neu aufgebaut werden, sonst bricht das Ziehen ab.
  const renderRow = (c: Conversation) => {
    const members = botsOf(c)
    return (
      <button
        key={c.id}
        className={`conv ${c.id === p.activeId ? 'active' : ''}`}
        draggable
        onDragStart={(e) => {
          dragging.current = c
          e.dataTransfer.setData('text/mybot-chat', c.id)
          e.dataTransfer.effectAllowed = 'move'
        }}
        onDragEnd={() => {
          dragging.current = null
          setDragOver(null)
        }}
        onClick={() => !lp.consumed() && p.onSelect(c.id)}
        onContextMenu={(e) => openMenu(e, c)}
        {...lp.bind((x, y) => openMenuAt(x, y, c))}
      >
        {c.kind === 'dm' && members[0] ? <Avatar bot={members[0]} size={44} /> : <GroupAvatar bots={members} size={44} />}
        <span className="conv-text">
          <span className="conv-title">
            <strong>{c.title}</strong>
            {c.kind === 'dm' && members[0]?.primary && <span className="star" title="Hauptbot">★</span>}
            {roleOf(c) && <span className="pill">{roleOf(c)}</span>}
          </span>
          <span className="conv-preview">{c.running ? 'Arbeitet …' : c.preview.replace(/\s+/g, ' ') || 'Noch keine Nachrichten'}</span>
        </span>
        {c.running ? <span className="spinner" title="Arbeitet gerade" /> : c.unread && <span className="unread" title="Ungelesen" />}
      </button>
    )
  }

  const renderBlock = (b: Block) => {
    // Feste Abschnitte ohne Chats verschwinden, eigene Bereiche bleiben sichtbar (zum Befüllen, Umbenennen, Löschen).
    if (b.items.length === 0 && !b.custom) return null
    const isCollapsed = !!collapsed[b.key] && !q
    const attention = isCollapsed && b.items.some((c) => c.unread || c.running)
    const canDrop = (c: Conversation | null) => !!c && b.accepts(c) && (c.sectionId ?? null) !== b.target
    return (
      <section
        key={b.key}
        className={`block ${dragOver === b.key ? 'drop-target' : ''}`}
        onDragOver={(e) => {
          if (canDrop(dragging.current)) {
            e.preventDefault()
            e.dataTransfer.dropEffect = 'move'
            if (dragOver !== b.key) setDragOver(b.key)
          }
        }}
        onDragLeave={(e) => {
          if (!e.currentTarget.contains(e.relatedTarget as Node)) setDragOver((cur) => (cur === b.key ? null : cur))
        }}
        onDrop={(e) => {
          e.preventDefault()
          const c = dragging.current
          setDragOver(null)
          dragging.current = null
          if (c && canDrop(c)) patch(c.id, { sectionId: b.target })
        }}
      >
        <button
          className="block-head"
          onClick={() => !lp.consumed() && toggle(b.key)}
          onContextMenu={b.custom ? (e) => sectionMenu(e, b.custom!) : undefined}
          {...(b.custom ? lp.bind((x, y) => sectionMenuAt(x, y, b.custom!)) : {})}
          title={isCollapsed ? 'Ausklappen' : 'Einklappen'}
        >
          <span className="block-title">{b.title}</span>
          {attention && <span className="unread" />}
          <span className={`chev ${isCollapsed ? 'closed' : ''}`}>⌄</span>
        </button>
        {!isCollapsed && b.items.map(renderRow)}
        {!isCollapsed && b.custom && b.items.length === 0 && (
          <p className="block-empty">Leer. Ziehe Chats hierher oder nutze „Verschieben nach“.</p>
        )}
      </section>
    )
  }

  return (
    <aside className="sidebar">
      <div className="side-top">
        {query === null ? (
          <span className="grow" />
        ) : (
          <input
            className="search"
            autoFocus
            placeholder="Suchen …"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => e.key === 'Escape' && setQuery(null)}
          />
        )}
        <button className="circle" title="Suchen" onClick={() => setQuery(query === null ? '' : null)}>⌕</button>
        <button className="circle" title="Neuer Chat" onClick={p.onNewChat}>＋</button>
      </div>

      <div
        className="side-scroll"
        onContextMenu={(e) => {
          // Rechtsklick auf freie Fläche: neuen Bereich anlegen
          if ((e.target as HTMLElement).closest('.conv, .tile, .block-head, button, input')) return
          e.preventDefault()
          setMenu({ x: e.clientX, y: e.clientY, items: [{ label: 'Neuer Bereich …', icon: '🗂', onClick: () => p.onNewSection() }] })
        }}
      >
        {p.conversations.length === 0 && (
          <p className="empty-hint">Noch keine Teammates. Mit ＋ legst du deinen ersten Bot an.</p>
        )}

        {pinned.length > 0 && (
          <div className="tiles">
            {pinned.map((c) => {
              const members = botsOf(c)
              return (
                <button
                  key={c.id}
                  className={`tile ${c.id === p.activeId ? 'active' : ''}`}
                  onClick={() => !lp.consumed() && p.onSelect(c.id)}
                  onContextMenu={(e) => openMenu(e, c)}
                  {...lp.bind((x, y) => openMenuAt(x, y, c))}
                >
                  {c.kind === 'dm' && members[0] ? <Avatar bot={members[0]} size={56} /> : <GroupAvatar bots={members} size={56} />}
                  <span className="tile-name">
                    {c.title}
                    {c.kind === 'dm' && members[0]?.primary && <span className="star" title="Hauptbot">★</span>}
                  </span>
                  {roleOf(c) && <span className="pill">{roleOf(c)}</span>}
                  {c.unread && <span className="unread tile-unread" />}
                </button>
              )
            })}
          </div>
        )}

        {blocks.map(renderBlock)}

        {hidden.length > 0 && (
          <section className="block">
            <button className="link" onClick={() => setShowHidden((v) => !v)}>
              {showHidden ? 'Ausgeblendete verbergen' : `Ausgeblendete anzeigen (${hidden.length})`}
            </button>
            {showHidden && hidden.map(renderRow)}
          </section>
        )}
      </div>

      <footer className="side-foot">
        <button
          className="me"
          title="Einstellungen"
          aria-label="Einstellungen"
          onClick={(e) => {
            const r = e.currentTarget.getBoundingClientRect()
            setMenu({
              x: r.left,
              y: r.top - 100,
              items: [
                { label: 'Einstellungen', icon: '⚙', onClick: p.onSettings },
                { label: 'Abmelden', icon: '↩', divider: true, onClick: p.onLogout },
              ],
            })
          }}
        >
          <SettingsIcon size={38} />
        </button>
        <button className="connect" onClick={p.onOpenConnections}>
          Apps verbinden
        </button>
      </footer>

      {menu && <ContextMenu x={menu.x} y={menu.y} items={menu.items} onClose={() => setMenu(null)} />}
    </aside>
  )
}
