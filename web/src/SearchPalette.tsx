import { useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { api, fileUrl, formatBytes, type Bot, type Conversation, type SearchResults } from './api'
import { Avatar, GroupAvatar, SettingsIcon } from './Avatar'
import { FileIcon, type FileRef } from './Files'
import { SkillIcon } from './Skills'
import { RoutineIcon } from './RoutinesTab'
import { Icon } from './icons'

// Globale Suche wie bei Grok Bot (Lupe oder Strg+K): eine Liste über Chats, Nachrichten, Dateien, Routinen, Skills und Aktionen.
// Ohne Suchbegriff zeigt sie die Chats und die wichtigsten Aktionen. Pfeiltasten wählen, Enter öffnet, Escape schließt.

export interface SearchTargets {
  onChat: (chatId: string, focus?: { messageId?: string; routineId?: string }) => void
  onFile: (file: FileRef) => void
  onSkill: (skillId: string | null) => void
  onSettings: () => void
  onConnections: () => void
  onNewChat: () => void
}

interface Item {
  key: string
  icon: React.ReactNode
  title: string
  sub?: string
  open: () => void
}

const day = (t: number) => new Date(t).toLocaleDateString('de-DE', { day: 'numeric', month: 'short' })

export function SearchPalette({ conversations, bots, targets, onClose }: { conversations: Conversation[]; bots: Bot[]; targets: SearchTargets; onClose: () => void }) {
  const [query, setQuery] = useState('')
  const [found, setFound] = useState<SearchResults | null>(null)
  const [index, setIndex] = useState(0)
  const list = useRef<HTMLDivElement>(null)

  // Server-Suche kurz verzögert, damit nicht jeder Tastendruck eine Anfrage auslöst
  useEffect(() => {
    const q = query.trim()
    if (q.length < 2) return setFound(null)
    const timer = setTimeout(() => api.search(q).then(setFound).catch(() => setFound(null)), 150)
    return () => clearTimeout(timer)
  }, [query])

  const botOf = (id: string | null | undefined) => bots.find((b) => b.id === id)
  const dmOf = (botId: string) => conversations.find((c) => c.kind === 'dm' && c.botIds[0] === botId)
  const chatIcon = (c: Conversation) => {
    const members = c.botIds.map(botOf).filter((b): b is Bot => !!b)
    return c.kind === 'dm' && members[0] ? <Avatar bot={members[0]} size={30} /> : <GroupAvatar bots={members} size={30} />
  }
  const done = (fn: () => void) => () => {
    onClose()
    fn()
  }

  const items: Item[] = useMemo(() => {
    const q = query.trim().toLowerCase()
    const chats = conversations
      .filter((c) => !q || `${c.title} ${c.kind === 'dm' ? botOf(c.botIds[0])?.role ?? '' : ''}`.toLowerCase().includes(q))
      .slice(0, q ? 8 : 6)
      .map((c): Item => ({
        key: `chat-${c.id}`,
        icon: chatIcon(c),
        title: c.title,
        sub: c.kind === 'group' ? c.botIds.map((id) => botOf(id)?.name).filter(Boolean).join(', ') : botOf(c.botIds[0])?.role || 'Teammate',
        open: done(() => targets.onChat(c.id)),
      }))
    const actions: Item[] = [
      { key: 'new-chat', icon: <span className="search-glyph"><Icon name="plus" size={16} /></span>, title: 'Neuer Chat', sub: 'Bot oder Gruppe', open: done(targets.onNewChat) },
      { key: 'settings', icon: <span className="search-glyph"><SettingsIcon size={22} /></span>, title: 'Einstellungen', sub: 'Name, Aussehen, Hauptbot, KI-Programme, Benachrichtigungen', open: done(targets.onSettings) },
      { key: 'apps', icon: <span className="search-glyph">⌂</span>, title: 'Apps verbinden', sub: 'Apps und Skills durchsuchen', open: done(targets.onConnections) },
      { key: 'new-skill', icon: <span className="search-glyph"><SkillIcon size={16} /></span>, title: 'Neuer Skill', sub: 'Rezept für eine wiederkehrende Aufgabe', open: done(() => targets.onSkill(null)) },
    ].filter((a) => !q || `${a.title} ${a.sub}`.toLowerCase().includes(q))
    if (!found) return [...chats, ...actions]
    return [
      ...chats,
      ...found.skills.map((s): Item => ({
        key: `skill-${s.id}`,
        icon: <span className="search-glyph"><SkillIcon size={16} /></span>,
        title: s.name,
        sub: `Skill · /${s.slug}${s.description ? ` · ${s.description}` : ''}`,
        open: done(() => targets.onSkill(s.id)),
      })),
      ...found.routines.map((r): Item => ({
        key: `routine-${r.id}`,
        icon: <span className="search-glyph"><RoutineIcon size={16} /></span>,
        title: r.name,
        sub: `Routine · ${r.botName} · ${r.scheduleText}${r.enabled ? '' : ' · pausiert'}`,
        open: done(() => {
          const dm = dmOf(r.botId)
          if (dm) targets.onChat(dm.id, { routineId: r.id })
        }),
      })),
      ...found.files.map((f): Item => ({
        key: `file-${f.id}-${f.messageId}`,
        icon: <FileIcon name={f.name} size={30} />,
        title: f.name,
        sub: `Datei · ${f.chatTitle} · ${formatBytes(f.size)} · ${day(f.createdAt)}`,
        open: done(() => targets.onFile({ name: f.name, url: fileUrl(f.id), size: f.size, mime: f.mime })),
      })),
      ...found.messages.map((m): Item => ({
        key: `msg-${m.id}`,
        icon: <span className="search-glyph"><Icon name="chat" /></span>,
        title: m.text,
        sub: (() => {
          // Im Einzelchat ist der Bot schon durch den Chat genannt
          const who = m.author === 'user' ? 'du' : botOf(m.botId)?.name ?? 'Bot'
          return `Nachricht · ${m.chatTitle}${who !== m.chatTitle ? ` · ${who}` : ''} · ${day(m.createdAt)}`
        })(),
        open: done(() => targets.onChat(m.chatId, { messageId: m.id })),
      })),
      ...actions,
    ]
  }, [query, found, conversations, bots])

  useEffect(() => setIndex(0), [query, found])
  useEffect(() => {
    list.current?.querySelector('.search-item.on')?.scrollIntoView({ block: 'nearest' })
  }, [index])

  const onKey = (e: React.KeyboardEvent) => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault()
      if (items.length) setIndex((i) => (i + (e.key === 'ArrowDown' ? 1 : items.length - 1)) % items.length)
    } else if (e.key === 'Enter') {
      e.preventDefault()
      items[index]?.open()
    } else if (e.key === 'Escape') onClose()
  }

  return createPortal(
    <div className="overlay search-layer" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="search-palette" role="dialog" aria-label="Suchen">
        <div className="search-row">
          <span className="search-lupe" aria-hidden><Icon name="search" size={18} /></span>
          <input autoFocus value={query} onChange={(e) => setQuery(e.target.value)} onKeyDown={onKey} placeholder="Suchen" aria-label="Suchen" />
          <kbd className="search-kbd">Esc</kbd>
        </div>
        <div className="search-list" ref={list} role="listbox">
          {items.map((it, i) => (
            <button key={it.key} role="option" aria-selected={i === index} className={`search-item ${i === index ? 'on' : ''}`} onMouseEnter={() => setIndex(i)} onClick={it.open}>
              <span className="search-icon">{it.icon}</span>
              <span className="search-text">
                <strong>{it.title}</strong>
                {it.sub && <span className="muted">{it.sub}</span>}
              </span>
            </button>
          ))}
          {query.trim().length >= 2 && found && items.length === 0 && <p className="muted search-empty">Nichts gefunden für „{query.trim()}“.</p>}
        </div>
      </div>
    </div>,
    document.body,
  )
}
