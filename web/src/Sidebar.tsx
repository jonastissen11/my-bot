import { useEffect, useRef, useState } from 'react'
import { api, type Bot, type Conversation, type Section } from './api'
import { Avatar, GroupAvatar, SettingsIcon } from './Avatar'
import { ContextMenu, type MenuItem } from './ContextMenu'
import { useLongPress } from './mobile'
import { highestUsage } from './Usage'
import { Icon } from './icons'
import { RoutineIcon } from './RoutinesTab'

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
  /** Globale Suche öffnen (Strg+K). */
  onSearch: () => void
  /** Schmale Leiste nur mit den Avataren (am Computer, Strg+B). */
  narrow?: boolean
  onToggleNarrow?: () => void
  /** Handy-Ansicht: Startseite im iOS-Stil (Initialen oben links, angeheftete Bots groß in der Mitte, Zeilen mit Zeit). */
  mobile?: boolean
  /** Startseite „Heute“ öffnen; `todayCount` = was auf dich wartet, `todayActive` = sie ist gerade offen. */
  onToday: () => void
  todayCount: number
  todayActive: boolean
  /** Wochenplan aller Routinen öffnen */
  onRoutines: () => void
  routinesActive: boolean
}

/** Symbol für „Seitenleiste ein-/ausklappen“: Fenster mit Leiste links. */
const SidebarIcon = () => (
  <svg viewBox="0 0 24 24" width="19" height="19" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden>
    <rect x="3" y="4.5" width="18" height="15" rx="3" />
    <path d="M9.5 4.5v15" />
  </svg>
)

const StoreIcon = () => (
  <svg viewBox="0 0 24 24" width="19" height="19" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round" aria-hidden>
    <path d="M4 9.5 5.5 4.5h13L20 9.5" />
    <path d="M4 9.5a2.7 2.7 0 0 0 5.3 0 2.7 2.7 0 0 0 5.4 0 2.7 2.7 0 0 0 5.3 0" />
    <path d="M5.5 11.5v8h13v-8" />
  </svg>
)

/** Lupe und Plus für die Glas-Kreise oben rechts am Handy. */
const SearchIcon = () => (
  <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" aria-hidden>
    <circle cx="10.5" cy="10.5" r="6.5" />
    <path d="M15.5 15.5 20 20" />
  </svg>
)
const PlusIcon = () => (
  <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" aria-hidden>
    <path d="M12 4v16M4 12h16" />
  </svg>
)

/** Zeit der letzten Nachricht wie in iMessage: heute die Uhrzeit, dann „Gestern“, der Wochentag und ältere als Datum. */
function shortTime(t: number): string {
  if (!t) return ''
  const d = new Date(t)
  const today = new Date()
  today.setHours(0, 0, 0, 0)
  const day = new Date(d)
  day.setHours(0, 0, 0, 0)
  const days = Math.round((today.getTime() - day.getTime()) / 86400000)
  if (days <= 0) return d.toLocaleTimeString('de-DE', { hour: 'numeric', minute: '2-digit' })
  if (days === 1) return 'Gestern'
  if (days < 7) return d.toLocaleDateString('de-DE', { weekday: 'long' })
  return d.toLocaleDateString('de-DE', { day: '2-digit', month: '2-digit', year: '2-digit' })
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
  const [menu, setMenu] = useState<{ x: number; y: number; items: MenuItem[] } | null>(null)
  const [showHidden, setShowHidden] = useState(false)
  const [collapsed, setCollapsed] = useState<Record<string, boolean>>(loadCollapsed)
  const [dragOver, setDragOver] = useState<string | null>(null)
  const dragging = useRef<Conversation | null>(null)
  const lp = useLongPress() // Langdruck ersetzt am Handy den Rechtsklick
  const [userName, setUserName] = useState('')

  // Am Handy steht oben links der Anfangsbuchstabe deines Namens (wie das Profilbild bei iOS)
  useEffect(() => {
    if (p.mobile) api.settings().then((s) => setUserName(s.userName)).catch(() => {})
  }, [p.mobile])

  const botOf = (id: string) => p.bots.find((b) => b.id === id)
  const botsOf = (c: Conversation) => c.botIds.map(botOf).filter((b): b is Bot => !!b)
  const roleOf = (c: Conversation) => (c.kind === 'dm' ? botsOf(c)[0]?.role ?? '' : '')

  const visible = p.conversations.filter((c) => !c.hidden)
  const hidden = p.conversations.filter((c) => c.hidden)
  const pinned = visible.filter((c) => c.pinned).sort((a, b) => a.pinnedAt - b.pinnedAt)
  const rest = visible.filter((c) => !c.pinned)

  // Ein Hauptbot für alles (wie ChatGPT Dots und Claude Duet): Gibt es einen, steht nur sein Chat in der Leiste.
  // Andere Chats (Helfer, Gruppen) bleiben gespeichert und über die Suche auffindbar. Ohne Hauptbot bleibt alles wie bisher.
  const mainConv = p.conversations.find((c) => c.kind === 'dm' && botsOf(c)[0]?.primary)
  const mainBot = mainConv ? botsOf(mainConv)[0] : undefined

  const blocks: Block[] = mainConv
    ? []
    : [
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
        { label: 'Bereich umbenennen', icon: <Icon name="pen" />, onClick: () => p.onRenameSection(section) },
        ...(index > 0 ? [{ label: 'Nach oben', icon: '↑', onClick: () => api.moveSection(section.id, 'up').then(p.onChanged) }] : []),
        ...(index < p.sections.length - 1 ? [{ label: 'Nach unten', icon: '↓', onClick: () => api.moveSection(section.id, 'down').then(p.onChanged) }] : []),
        {
          label: 'Bereich löschen', icon: <Icon name="trash" />, danger: true, divider: true,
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
      { label: 'Neuer Bereich …', icon: <Icon name="plus" />, onClick: () => p.onNewSection(c.id) },
    ]
    setMenu({
      x,
      y,
      items: [
        { label: c.pinned ? 'Lösen' : 'Anheften', icon: <Icon name="pin" />, onClick: () => patch(c.id, { pinned: !c.pinned }) },
        { label: 'Verschieben nach', icon: <Icon name="folder" />, submenu: move },
        { label: c.unread ? 'Als gelesen markieren' : 'Als ungelesen markieren', icon: <Icon name="bell" />, onClick: () => patch(c.id, { unread: !c.unread }) },
        { label: c.kind === 'dm' ? 'Bot umbenennen' : 'Gruppe umbenennen', icon: <Icon name="pen" />, divider: true, onClick: () => p.onRename(c) },
        { label: 'Unterhaltungs-ID kopieren', icon: '⧉', onClick: () => navigator.clipboard?.writeText(c.id) },
        c.hidden
          ? { label: 'Wieder in der Seitenleiste zeigen', icon: <Icon name="eye" />, divider: true, onClick: () => patch(c.id, { hidden: false }) }
          : { label: 'Aus der Seitenleiste ausblenden', icon: <Icon name="eyeOff" />, divider: true, onClick: () => patch(c.id, { hidden: true }) },
        ...(c.kind === 'group'
          ? [{
              label: 'Gruppe löschen', icon: <Icon name="trash" />, danger: true,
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

  const accountMenu = (e: React.MouseEvent<HTMLElement>) => {
    const r = e.currentTarget.getBoundingClientRect()
    const open = (used: number | null) =>
      setMenu({
        // Am Handy sitzt der Knopf oben links, das Menü klappt darunter auf; am Computer unten, es klappt nach oben
        x: r.left,
        y: p.mobile ? r.bottom + 8 : r.top - (used === null ? 100 : 148),
        items: [
          ...(used === null ? [] : [{ label: `Nutzung ${Math.round(used)} %`, icon: <Icon name="chart" />, onClick: p.onSettings }]),
          { label: 'Einstellungen', icon: <Icon name="gear" />, onClick: p.onSettings },
          ...(p.mobile ? [{ label: 'Apps verbinden', icon: <StoreIcon />, onClick: p.onOpenConnections }] : []),
          { label: 'Abmelden', icon: <Icon name="logout" />, divider: true, onClick: p.onLogout },
        ],
      })
    // Wie bei Grok Bot steht die Nutzung im Konto-Menü; ohne Angabe öffnet es sich gleich
    api.usage().then((u) => open(highestUsage(u))).catch(() => open(null))
  }

  // Schmale Leiste wie bei Grok Bot: nur Avatare, Bereiche durch Linien getrennt; Name beim Drüberfahren
  if (p.narrow) {
    const groups = (mainConv ? [[mainConv]] : [pinned, ...blocks.map((b) => b.items)]).filter((g) => g.length > 0)
    const railItem = (c: Conversation) => {
      const members = botsOf(c)
      return (
        <button
          key={c.id}
          className={`rail-item ${c.id === p.activeId ? 'active' : ''}`}
          title={c.title}
          aria-label={c.title}
          onClick={() => p.onSelect(c.id)}
          onContextMenu={(e) => openMenu(e, c)}
        >
          {c.kind === 'dm' && members[0] ? <Avatar bot={members[0]} size={40} /> : <GroupAvatar bots={members} size={40} />}
          {c.running ? <span className="spinner rail-badge" /> : c.unread && <span className="unread rail-badge" />}
        </button>
      )
    }
    return (
      <aside className="sidebar rail">
        <div className="side-top rail-top">
          <button className="circle" title="Seitenleiste ausklappen (Strg+B)" onClick={p.onToggleNarrow}><SidebarIcon /></button>
        </div>
        <div className="side-scroll rail-scroll">
          {groups.map((g, i) => (
            <div key={i} className="rail-group">{g.map(railItem)}</div>
          ))}
        </div>
        <footer className="rail-foot">
          <button className={`rail-btn ${p.todayActive ? 'active' : ''}`} title="Heute" onClick={p.onToday}>
            <Icon name="sun" size={18} />
            {p.todayCount > 0 && <span className="unread rail-badge" />}
          </button>
          <button className={`rail-btn ${p.routinesActive ? 'active' : ''}`} title="Routinen" onClick={p.onRoutines}><RoutineIcon size={18} /></button>
          <button className="rail-btn" title="Suchen (Strg+K)" aria-label="Suchen" onClick={p.onSearch}><Icon name="search" size={18} /></button>
          {!mainConv && <button className="rail-btn" title="Neuer Chat" aria-label="Neuer Chat" onClick={p.onNewChat}><Icon name="plus" size={18} /></button>}
          <button className="rail-btn" title="Apps verbinden" onClick={p.onOpenConnections}><StoreIcon /></button>
          <button className="me" title="Einstellungen" aria-label="Einstellungen" onClick={accountMenu}>
            <SettingsIcon size={38} />
          </button>
        </footer>
        {menu && <ContextMenu x={menu.x} y={menu.y} items={menu.items} onClose={() => setMenu(null)} />}
      </aside>
    )
  }

  // Bewusst Funktionen statt Komponenten: Sie dürfen bei einer Änderung nicht neu aufgebaut werden, sonst bricht das Ziehen ab.
  const renderRow = (c: Conversation) => {
    const members = botsOf(c)
    return (
      <button
        key={c.id}
        className={`conv ${c.id === p.activeId ? 'active' : ''} ${c.unread && !c.running ? 'is-unread' : ''}`}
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
        {/* Arbeitet der Bot gerade, pulsiert ein Ring um seine Figur */}
        <span className={`conv-avatar ${c.running ? 'working' : ''}`}>
          {c.kind === 'dm' && members[0] ? <Avatar bot={members[0]} size={p.mobile ? 54 : 44} /> : <GroupAvatar bots={members} size={p.mobile ? 54 : 44} />}
        </span>
        <span className="conv-text">
          <span className="conv-title">
            <strong>{c.title}</strong>
            {c.kind === 'dm' && members[0]?.primary && <span className="star" title="Hauptbot">★</span>}
            {!p.mobile && roleOf(c) && <span className="pill">{roleOf(c)}</span>}
            {p.mobile && <span className="conv-time">{shortTime(c.lastAt)}</span>}
          </span>
          <span className="conv-preview">{c.running ? <span className="working-text">arbeitet gerade<i>.</i><i>.</i><i>.</i></span> : c.preview.replace(/\s+/g, ' ') || 'Noch keine Nachrichten'}</span>
        </span>
        {!c.running && c.unread && <span className="unread" title="Ungelesen" />}
        {p.mobile && <span className="conv-chev" aria-hidden>›</span>}
      </button>
    )
  }

  const renderBlock = (b: Block) => {
    // Feste Abschnitte ohne Chats verschwinden, eigene Bereiche bleiben sichtbar (zum Befüllen, Umbenennen, Löschen).
    if (b.items.length === 0 && !b.custom) return null
    const isCollapsed = !!collapsed[b.key]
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
      {p.mobile ? (
        <div className="side-top">
          <button className="circle initials" title="Konto" aria-label="Konto und Einstellungen" onClick={accountMenu}>
            {userName.trim().charAt(0).toUpperCase()}
          </button>
          <span className="grow" />
          <button className="circle tint" title="Suchen" aria-label="Suchen" onClick={p.onSearch}><SearchIcon /></button>
          {!mainConv && <button className="circle tint" title="Neuer Chat" aria-label="Neuer Chat" onClick={p.onNewChat}><PlusIcon /></button>}
        </div>
      ) : (
        <div className="side-top">
          <span className="grow" />
          {p.onToggleNarrow && (
            <button className="circle" title="Seitenleiste einklappen (Strg+B)" onClick={p.onToggleNarrow}><SidebarIcon /></button>
          )}
          <button className="circle" title="Suchen (Strg+K)" aria-label="Suchen" onClick={p.onSearch}><Icon name="search" size={18} /></button>
          {!mainConv && <button className="circle" title="Neuer Chat" aria-label="Neuer Chat" onClick={p.onNewChat}><Icon name="plus" size={18} /></button>}
        </div>
      )}

      <div
        className="side-scroll"
        onContextMenu={(e) => {
          // Rechtsklick auf freie Fläche: neuen Bereich anlegen
          if (mainConv || (e.target as HTMLElement).closest('.conv, .tile, .block-head, button, input')) return
          e.preventDefault()
          setMenu({ x: e.clientX, y: e.clientY, items: [{ label: 'Neuer Bereich …', icon: <Icon name="folder" />, onClick: () => p.onNewSection() }] })
        }}
      >
        {p.conversations.length === 0 && (
          <p className="empty-hint">Noch keine Teammates. Mit ＋ legst du deinen ersten Bot an.</p>
        )}

        {mainConv && mainBot && (
          <button
            className={`main-bot ${mainConv.id === p.activeId ? 'active' : ''}`}
            onClick={() => p.onSelect(mainConv.id)}
          >
            <span className={`conv-avatar ${mainConv.running ? 'working' : ''}`}>
              <Avatar bot={mainBot} size={p.mobile ? 60 : 48} />
            </span>
            <span className="conv-text">
              <span className="conv-title">
                <strong>{mainBot.name}</strong>
                {p.mobile && <span className="conv-time">{shortTime(mainConv.lastAt)}</span>}
              </span>
              <span className="conv-preview">
                {mainConv.running ? <span className="working-text">arbeitet gerade<i>.</i><i>.</i><i>.</i></span> : mainConv.preview.replace(/\s+/g, ' ') || 'Dein Assistent für alles'}
              </span>
            </span>
            {!mainConv.running && mainConv.unread && <span className="unread" title="Ungelesen" />}
          </button>
        )}

        {!mainConv && pinned.length > 0 && (
          <div className={p.mobile ? 'tiles hero' : 'tiles'}>
            {pinned.map((c) => {
              const members = botsOf(c)
              // Am Handy stehen die angehefteten Bots groß nebeneinander in der Mitte, der Hauptbot mit Stern am Avatar
              if (p.mobile) {
                const size = pinned.length > 3 ? 64 : 84
                return (
                  <button
                    key={c.id}
                    className="tile"
                    onClick={() => !lp.consumed() && p.onSelect(c.id)}
                    onContextMenu={(e) => openMenu(e, c)}
                    {...lp.bind((x, y) => openMenuAt(x, y, c))}
                  >
                    <span className="tile-avatar">
                      {c.kind === 'dm' && members[0] ? <Avatar bot={members[0]} size={size} /> : <GroupAvatar bots={members} size={size} />}
                      {c.kind === 'dm' && members[0]?.primary && <span className="star-badge" title="Hauptbot">★</span>}
                      {c.running ? <span className="spinner tile-unread" /> : c.unread && <span className="unread tile-unread" />}
                    </span>
                    <span className="tile-name">{c.title}</span>
                  </button>
                )
              }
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

        {p.conversations.length > 0 && (
          <button className={`today-link ${p.todayActive ? 'active' : ''}`} onClick={p.onToday}>
            <Icon name="sun" size={p.mobile ? 22 : 18} />
            <span className="grow">Heute</span>
            {p.todayCount > 0 && <span className="today-count" title="Wartet auf dich">{p.todayCount}</span>}
          </button>
        )}
        {p.conversations.length > 0 && (
          <button className={`today-link ${p.routinesActive ? 'active' : ''}`} onClick={p.onRoutines}>
            <RoutineIcon size={p.mobile ? 22 : 18} />
            <span className="grow">Routinen</span>
          </button>
        )}
        {!mainConv && <RunningNow conversations={p.conversations} botsOf={botsOf} onSelect={p.onSelect} mobile={!!p.mobile} />}

        {blocks.map(renderBlock)}

        {!mainConv && hidden.length > 0 && (
          <section className="block">
            <button className="link" onClick={() => setShowHidden((v) => !v)}>
              {showHidden ? 'Ausgeblendete verbergen' : `Ausgeblendete anzeigen (${hidden.length})`}
            </button>
            {showHidden && hidden.map(renderRow)}
          </section>
        )}
      </div>

      {!p.mobile && <footer className="side-foot">
        <button className="me" title="Einstellungen" aria-label="Einstellungen" onClick={accountMenu}>
          <SettingsIcon size={38} />
        </button>
        <button className="connect" onClick={p.onOpenConnections}>
          Apps verbinden
        </button>
      </footer>}

      {menu && <ContextMenu x={menu.x} y={menu.y} items={menu.items} onClose={() => setMenu(null)} />}
    </aside>
  )
}

/** Was läuft gerade? Welche Bots arbeiten, mit Stopp-Knopf (aufklappbar unter „Heute“). */
function RunningNow(props: { conversations: Conversation[]; botsOf: (c: Conversation) => Bot[]; onSelect: (id: string) => void; mobile: boolean }) {
  const [open, setOpen] = useState(false)
  const [stopping, setStopping] = useState<Set<string>>(new Set())
  const running = props.conversations.filter((c) => c.running)
  useEffect(() => {
    if (!running.length) setOpen(false)
    // Gestoppte, die nicht mehr laufen, aus der Liste der „wird gestoppt“ nehmen
    setStopping((s) => new Set([...s].filter((id) => running.some((c) => c.id === id))))
  }, [running.map((c) => c.id).join()])
  if (!running.length) return null
  const stop = (id: string) => {
    setStopping((s) => new Set(s).add(id))
    api.stop(id).catch(() => setStopping((s) => new Set([...s].filter((x) => x !== id))))
  }
  return (
    <div className={`running-now ${open ? 'open' : ''}`}>
      <button className="today-link running-link" onClick={() => setOpen(!open)} aria-expanded={open}>
        <span className="running-dot" />
        <span className="grow">{running.length === 1 ? '1 Chat arbeitet gerade' : `${running.length} Chats arbeiten gerade`}</span>
        <Icon name={open ? 'close' : 'next'} size={14} />
      </button>
      {open &&
        running.map((c) => {
          const members = props.botsOf(c)
          return (
            <div key={c.id} className="running-row">
              <button className="running-open" onClick={() => props.onSelect(c.id)} title="Chat öffnen">
                {members[0] && <Avatar bot={members[0]} size={props.mobile ? 30 : 24} />}
                <span className="grow running-title">{c.title}</span>
              </button>
              <button className="pill-btn small" disabled={stopping.has(c.id)} onClick={() => stop(c.id)} title="Antwort abbrechen">
                <Icon name="stop" size={12} /> {stopping.has(c.id) ? 'Stoppt …' : 'Stopp'}
              </button>
            </div>
          )
        })}
    </div>
  )
}
