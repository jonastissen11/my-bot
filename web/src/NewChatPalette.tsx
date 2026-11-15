import { useEffect, useMemo, useRef, useState } from 'react'
import type { Bot, Conversation } from './api'
import { Avatar, GroupAvatar } from './Avatar'
import { Icon } from './icons'
import { TEMPLATES, type BotTemplate } from './templates'

interface Item {
  key: string
  label: string
  icon: React.ReactNode
  run: () => void
}

/** „An: …“-Leiste mit Liste, wie bei Grok Bot: neuen Bot oder Gruppe anlegen oder direkt einen Chat öffnen. */
export function NewChatPalette(props: {
  bots: Bot[]
  conversations: Conversation[]
  onClose: () => void
  onOpen: (chatId: string) => void
  onNewBot: () => void
  onNewGroup: () => void
  /** Bot aus einer Vorlage anlegen. */
  onTemplate: (t: BotTemplate) => void
}) {
  const [query, setQuery] = useState('')
  /** Zweite Liste: Vorlagen statt Chats. */
  const [templates, setTemplates] = useState(false)
  const [index, setIndex] = useState(0)
  const listRef = useRef<HTMLDivElement>(null)

  const items = useMemo<Item[]>(() => {
    const q = query.trim().toLowerCase()
    const matches = (text: string) => !q || text.toLowerCase().includes(q)
    const botOf = (id: string) => props.bots.find((b) => b.id === id)
    const list: Item[] = []
    if (templates) {
      return TEMPLATES.filter((t) => matches(`${t.name} ${t.role}`)).map((t) => ({
        key: `template-${t.name}`,
        label: `${t.name} · ${t.role}`,
        icon: <span className="palette-icon">{t.name[0]}</span>,
        run: () => props.onTemplate(t),
      }))
    }
    if (!q) {
      list.push({ key: 'new-bot', label: 'Neuen Bot erstellen', icon: <span className="palette-icon"><Icon name="plus" size={14} /></span>, run: props.onNewBot })
      list.push({ key: 'templates', label: 'Bot aus Vorlage …', icon: <span className="palette-icon">❖</span>, run: () => setTemplates(true) })
      list.push({ key: 'new-group', label: 'Gruppenchat erstellen', icon: <span className="palette-icon"><Icon name="users" size={14} /></span>, run: props.onNewGroup })
    }
    const convs = [...props.conversations].sort((a, b) => (a.kind === b.kind ? 0 : a.kind === 'dm' ? -1 : 1))
    for (const c of convs) {
      if (!matches(c.title)) continue
      const members = c.botIds.map(botOf).filter((b): b is Bot => !!b)
      list.push({
        key: c.id,
        label: c.title,
        icon: c.kind === 'dm' && members[0] ? <Avatar bot={members[0]} size={24} /> : <GroupAvatar bots={members} size={26} />,
        run: () => props.onOpen(c.id),
      })
    }
    return list
  }, [query, templates, props.bots, props.conversations])

  useEffect(() => setIndex(0), [query, templates])
  useEffect(() => {
    listRef.current?.querySelector('.palette-item.on')?.scrollIntoView({ block: 'nearest' })
  }, [index])

  const choose = (item?: Item) => {
    if (!item) return
    // „Bot aus Vorlage …“ wechselt nur die Liste
    if (item.key === 'templates') {
      setQuery('')
      return item.run()
    }
    props.onClose()
    item.run()
  }

  return (
    <div className="palette-layer" onMouseDown={(e) => e.target === e.currentTarget && props.onClose()}>
      <div className="palette-bar">
        <span className="muted">{templates ? 'Vorlage:' : 'An:'}</span>
        <input
          autoFocus
          value={query}
          placeholder={templates ? 'Vorlage suchen …' : 'Chat starten mit …'}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Escape') (templates ? setTemplates(false) : props.onClose())
            else if (e.key === 'ArrowDown') {
              e.preventDefault()
              setIndex((i) => Math.min(i + 1, items.length - 1))
            } else if (e.key === 'ArrowUp') {
              e.preventDefault()
              setIndex((i) => Math.max(i - 1, 0))
            } else if (e.key === 'Enter') choose(items[index])
          }}
        />
        <button className="icon" onClick={props.onClose} title="Schließen" aria-label="Schließen"><Icon name="close" size={16} /></button>
      </div>
      <div className="palette-list" ref={listRef}>
        {items.length === 0 && <div className="palette-empty muted">Keine Treffer</div>}
        {items.map((item, i) => (
          <button key={item.key} className={`palette-item ${i === index ? 'on' : ''}`} onMouseMove={() => setIndex(i)} onClick={() => choose(item)}>
            {item.icon}
            <span>{item.label}</span>
          </button>
        ))}
      </div>
    </div>
  )
}
