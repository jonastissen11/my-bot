import { useState, type ReactNode } from 'react'
import { api, type Bot, type Conversation, type Section } from './api'
import { Avatar, GroupAvatar } from './Avatar'
import { ContextMenu, type MenuItem } from './ContextMenu'

interface Props {
  bots: Bot[]
  conversations: Conversation[]
  sections: Section[]
  activeId: string | null
  onSelect: (id: string) => void
  onChanged: () => void
  onNewChat: () => void
  onNewSection: (moveChatId?: string) => void
  onRename: (c: Conversation) => void
  onOpenConnections: () => void
  onSettings: () => void
  onLogout: () => void
}

export function Sidebar(p: Props) {
  const [query, setQuery] = useState<string | null>(null)
  const [menu, setMenu] = useState<{ x: number; y: number; items: MenuItem[] } | null>(null)
  const [showHidden, setShowHidden] = useState(false)

  const botOf = (id: string) => p.bots.find((b) => b.id === id)
  const botsOf = (c: Conversation) => c.botIds.map(botOf).filter((b): b is Bot => !!b)
  const roleOf = (c: Conversation) => (c.kind === 'dm' ? botsOf(c)[0]?.role ?? '' : '')

  const q = query?.trim().toLowerCase()
  const matches = (c: Conversation) => !q || c.title.toLowerCase().includes(q) || c.preview.toLowerCase().includes(q)

  const visible = p.conversations.filter((c) => !c.hidden && matches(c))
  const hidden = p.conversations.filter((c) => c.hidden && matches(c))
  const pinned = visible.filter((c) => c.pinned).sort((a, b) => a.pinnedAt - b.pinnedAt)
  const rest = visible.filter((c) => !c.pinned)
  const groups = rest.filter((c) => c.kind === 'group' && !c.sectionId)
  const privat = rest.filter((c) => c.kind === 'dm' && !c.sectionId)

  const patch = async (id: string, change: Parameters<typeof api.patchChat>[1]) => {
    await api.patchChat(id, change)
    p.onChanged()
  }

  const openMenu = (e: React.MouseEvent, c: Conversation) => {
    e.preventDefault()
    const move: MenuItem[] = [
      ...p.sections.map((s) => ({ label: s.name, icon: c.sectionId === s.id ? '✓' : '', onClick: () => patch(c.id, { sectionId: s.id }) })),
      ...(c.sectionId ? [{ label: 'Kein Bereich', icon: '', onClick: () => patch(c.id, { sectionId: null }) }] : []),
      { label: 'Neuer Bereich …', icon: '＋', onClick: () => p.onNewSection(c.id) },
    ]
    setMenu({
      x: e.clientX,
      y: e.clientY,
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

  const Row = ({ c }: { c: Conversation }) => {
    const members = botsOf(c)
    return (
      <button
        className={`conv ${c.id === p.activeId ? 'active' : ''}`}
        onClick={() => p.onSelect(c.id)}
        onContextMenu={(e) => openMenu(e, c)}
      >
        {c.kind === 'dm' && members[0] ? <Avatar bot={members[0]} size={44} /> : <GroupAvatar bots={members} size={44} />}
        <span className="conv-text">
          <span className="conv-title">
            <strong>{c.title}</strong>
            {roleOf(c) && <span className="pill">{roleOf(c)}</span>}
          </span>
          <span className="conv-preview">{c.running ? 'Arbeitet …' : c.preview.replace(/\s+/g, ' ') || 'Noch keine Nachrichten'}</span>
        </span>
        {c.running ? <span className="spinner" title="Arbeitet gerade" /> : c.unread && <span className="unread" title="Ungelesen" />}
      </button>
    )
  }

  const Block = ({ title, items, children }: { title: string; items: Conversation[]; children?: ReactNode }) =>
    items.length === 0 && !children ? null : (
      <section className="block">
        <h3>{title}</h3>
        {items.map((c) => <Row key={c.id} c={c} />)}
        {children}
      </section>
    )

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

      <div className="side-scroll">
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
                  onClick={() => p.onSelect(c.id)}
                  onContextMenu={(e) => openMenu(e, c)}
                >
                  {c.kind === 'dm' && members[0] ? <Avatar bot={members[0]} size={56} /> : <GroupAvatar bots={members} size={56} />}
                  <span className="tile-name">{c.title}</span>
                  {roleOf(c) && <span className="pill">{roleOf(c)}</span>}
                  {c.unread && <span className="unread tile-unread" />}
                </button>
              )
            })}
          </div>
        )}

        <Block title="Gruppen" items={groups} />
        <Block title="Privat" items={privat} />
        {p.sections.map((s) => (
          <Block key={s.id} title={s.name} items={rest.filter((c) => c.sectionId === s.id)} />
        ))}

        {hidden.length > 0 && (
          <section className="block">
            <button className="link" onClick={() => setShowHidden((v) => !v)}>
              {showHidden ? 'Ausgeblendete verbergen' : `Ausgeblendete anzeigen (${hidden.length})`}
            </button>
            {showHidden && hidden.map((c) => <Row key={c.id} c={c} />)}
          </section>
        )}
      </div>

      <footer className="side-foot">
        <button
          className="me"
          title="Konto"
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
        />
        <button className="connect" onClick={p.onOpenConnections}>
          Apps verbinden
          <span className="connect-icons">
            <i style={{ background: '#d97757' }}>C</i>
            <i style={{ background: '#10a37f' }}>G</i>
          </span>
        </button>
      </footer>

      {menu && <ContextMenu x={menu.x} y={menu.y} items={menu.items} onClose={() => setMenu(null)} />}
    </aside>
  )
}
