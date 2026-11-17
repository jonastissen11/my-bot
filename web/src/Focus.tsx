import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { api, fileUrl, formatBytes, type Bot, type Conversation, type LibraryFile, type NotionTasks, type PageMeta, type Today, type TodayWaiting } from './api'
import { Avatar } from './Avatar'
import { ContextMenu, type MenuItem } from './ContextMenu'
import { FileIcon, type FileRef, groupByDate } from './Files'
import { Icon } from './icons'
import { PageView } from './PageView'
import { RoutineIcon, RoutinesTab } from './RoutinesTab'
import { dayRange } from './Today'
import { WAITING_KIND, WaitingSheet } from './WaitingSheet'

// Ein Hauptbot für alles, nach dem Vorbild von Claude Duet (claude.com/duet) und ChatGPT Dots:
// keine Seitenleiste, eine ruhige Spalte. Oben links ein Menü-Knopf, der Bot in der Mitte; unten über allem
// eine schwebende Leiste mit Chat, Aufgaben und Erstellt. Am Computer und am Handy gleich.

export type FocusTab = 'chat' | 'tasks' | 'made' | 'computer'

/** Symbole der drei Bereiche, im Stil der übrigen Strich-Symbole */
const TabIcon = ({ tab }: { tab: FocusTab }) => (
  <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
    {tab === 'chat' && <><path d="M12 3.5a8.5 8.5 0 0 0-7.4 12.7L3.5 20.5l4.4-1.1A8.5 8.5 0 1 0 12 3.5z" /><path d="M8.5 12.5c1-1.2 2-1.2 3 0s2 1.2 3 0" /></>}
    {tab === 'tasks' && <><path d="m4 6.5 1.5 1.5L8.5 5" /><path d="M11.5 6.5h8.5" /><path d="m4 13 1.5 1.5L8.5 11.5" /><path d="M11.5 13h8.5" /><path d="M4.5 19.5h4M11.5 19.5h8.5" /></>}
    {tab === 'made' && <><path d="M13.5 4H6a1.5 1.5 0 0 0-1.5 1.5v13A1.5 1.5 0 0 0 6 20h4" /><path d="M8 4v0M15 4v5M12.5 6.5h5" /><path d="m13.5 20 1-3.5 5-5a1.8 1.8 0 0 1 2.5 2.5l-5 5z" /></>}
    {tab === 'computer' && <><rect x="3" y="4.5" width="18" height="12" rx="2" /><path d="M9 20h6M12 16.5V20" /></>}
  </svg>
)

const TABS: { id: FocusTab; label: string }[] = [
  { id: 'chat', label: 'Chat' },
  { id: 'tasks', label: 'Aufgaben' },
  { id: 'made', label: 'Erstellt' },
  { id: 'computer', label: 'Computer' },
]

const MenuIcon = () => (
  <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" aria-hidden>
    <path d="M4 7h16M4 12h12M4 17h8" />
  </svg>
)

/** Kopfzeile: links ein Knopf mit deinem Anfangsbuchstaben für alles (Menü und Konto), in der Mitte der Hauptbot (antippen = Details). */
export function FocusTop(props: {
  bot: Bot
  running: boolean
  userName: string
  onBot?: () => void
  onSearch: () => void
  onRoutines: () => void
  onOpenConnections: () => void
  onSettings: () => void
  onLogout: () => void
  onBack?: () => void
  /** Titel statt des Bots, z. B. ein Chat eines anderen Bots */
  title?: React.ReactNode
}) {
  const [menu, setMenu] = useState<{ x: number; y: number; items: MenuItem[] } | null>(null)
  const open = (e: React.MouseEvent<HTMLElement>, items: MenuItem[], right = false) => {
    const r = e.currentTarget.getBoundingClientRect()
    setMenu({ x: right ? r.right - 220 : r.left, y: r.bottom + 8, items })
  }
  return (
    <div className="focus-top">
      {props.onBack ? (
        <button className="focus-circle" aria-label="Zurück" title="Zurück" onClick={props.onBack}><Icon name="back" size={20} /></button>
      ) : (
        <button
          className="focus-circle focus-me"
          aria-label="Menü"
          title="Menü"
          onClick={(e) =>
            open(e, [
              { label: 'Suchen', icon: <Icon name="search" />, onClick: props.onSearch },
              { label: 'Routinen', icon: <RoutineIcon size={16} />, onClick: props.onRoutines },
              { label: 'Apps verbinden', icon: <Icon name="link" />, onClick: props.onOpenConnections },
              { label: 'Einstellungen', icon: <Icon name="gear" />, divider: true, onClick: props.onSettings },
              { label: 'Abmelden', icon: <Icon name="logout" />, onClick: props.onLogout },
            ])
          }
        >
          {props.userName.trim().charAt(0).toUpperCase() || <MenuIcon />}
        </button>
      )}
      {props.title ?? (
        <button className={`focus-bot ${props.running ? 'working' : ''}`} onClick={props.onBot} title={props.onBot ? `${props.bot.name}: Details` : props.bot.name} aria-label={props.bot.name}>
          <Avatar bot={props.bot} size={46} />
        </button>
      )}
      {/* Platzhalter, damit der Bot genau in der Mitte steht (rechts liegen am Computer die Fensterknöpfe) */}
      <span className="focus-circle-space" aria-hidden />
      {menu && <ContextMenu x={menu.x} y={menu.y} items={menu.items} onClose={() => setMenu(null)} />}
    </div>
  )
}

/** Schwebende Leiste unten: Chat, Aufgaben, Erstellt. */
export function FocusTabs(props: { tab: FocusTab; onTab: (tab: FocusTab) => void; waiting: number }) {
  // Die Leiste schwebt über dem Inhalt: ihr Platz (Höhe plus Abstand zum Rand) als --tabs-space für Chat und Seiten.
  // Ausgeblendet (Tastatur am Handy) oder weg: 0.
  const nav = useRef<HTMLElement>(null)
  useLayoutEffect(() => {
    const el = nav.current
    const host = el?.parentElement
    if (!el || !host) return
    const update = () => {
      const bottom = Number.parseFloat(getComputedStyle(el).bottom) || 0
      host.style.setProperty('--tabs-space', el.offsetHeight ? `${el.offsetHeight + bottom}px` : '0px')
    }
    update()
    const observer = new ResizeObserver(update)
    observer.observe(el)
    window.addEventListener('resize', update)
    return () => {
      observer.disconnect()
      window.removeEventListener('resize', update)
      host.style.setProperty('--tabs-space', '0px')
    }
  }, [])
  return (
    <nav ref={nav} className="focus-tabs" aria-label="Bereiche">
      {TABS.map((t) => (
        <button key={t.id} className={props.tab === t.id ? 'active' : ''} onClick={() => props.onTab(t.id)} aria-current={props.tab === t.id ? 'page' : undefined}>
          <span className="focus-tab-icon">
            <TabIcon tab={t.id} />
            {t.id === 'tasks' && props.waiting > 0 && <span className="focus-tab-count" title={`${props.waiting} wartet auf dich`}>{props.waiting > 9 ? '9+' : props.waiting}</span>}
          </span>
          <span>{t.label}</span>
        </button>
      ))}
    </nav>
  )
}

const time = (ms: number) => new Date(ms).toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' })
const when = (ms: number) => {
  const d = new Date(ms)
  const today = new Date()
  if (d.toDateString() === today.toDateString()) return time(ms)
  const yesterday = new Date(today.getTime() - 86_400_000)
  if (d.toDateString() === yesterday.toDateString()) return `Gestern, ${time(ms)}`
  return d.toLocaleDateString('de-DE', { day: 'numeric', month: 'short' })
}

/** Status-Zeichen vor einer Aufgabe: wartet auf dich (Hand), läuft (Kreis), geplant (Uhr), erledigt (Haken). */
function Status({ kind }: { kind: 'you' | 'running' | 'planned' | 'done' | 'failed' }) {
  return (
    <span className={`task-status ${kind}`} aria-hidden>
      {kind === 'you' ? (
        <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M8 13V6.5a1.5 1.5 0 0 1 3 0V12M11 11V5a1.5 1.5 0 0 1 3 0v6M14 11V6.5a1.5 1.5 0 0 1 3 0V14a6 6 0 0 1-6 6h-.5a5 5 0 0 1-4-2l-2.8-3.7a1.5 1.5 0 0 1 2.3-1.9L8 14" /></svg>
      ) : kind === 'running' ? (
        <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round"><path d="M19 12a7 7 0 1 1-4-6.3" /></svg>
      ) : kind === 'planned' ? (
        <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><circle cx="12" cy="12" r="7.5" /><path d="M12 8v4l2.5 2" /></svg>
      ) : kind === 'failed' ? (
        <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round"><path d="M12 7v6M12 16.5v.01" /></svg>
      ) : (
        <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><path d="m6 12.5 4 4 8-9" /></svg>
      )}
    </span>
  )
}

/** Status eines Notion-Tickets als Zeichen: in Arbeit = läuft, wartet = braucht dich, sonst geplant */
const STATUS_KIND: Record<string, 'running' | 'you' | 'planned'> = { 'in arbeit': 'running', wartet: 'you' }

/** Gruppen in der Reihenfolge ihres ersten Vorkommens (die Tickets kommen schon sortiert vom Server) */
function groupBy<T>(items: T[], key: (item: T) => string): [string, T[]][] {
  const groups = new Map<string, T[]>()
  for (const item of items) groups.set(key(item), [...(groups.get(key(item)) ?? []), item])
  return [...groups]
}

/** „2026-10-17“ → „17.10.“, mit „heute“/„morgen“ */
const dueText = (date: string) => {
  const d = new Date(`${date}T12:00:00`)
  const day = (x: Date) => Math.round(new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime() / 86_400_000)
  const diff = day(d) - day(new Date())
  return diff === 0 ? 'heute' : diff === 1 ? 'morgen' : d.toLocaleDateString('de-DE', { day: 'numeric', month: 'numeric' })
}

/** „Aufgaben“ wie bei Claude Duet: was du entscheiden musst, was läuft, was geplant und was fertig ist. Ruhige Zeilen statt Karten. */
export function TasksView(props: {
  bots: Bot[]
  conversations: Conversation[]
  mainBotId: string
  revision: number
  onOpenChat: (chatId: string, messageId?: string) => void
}) {
  const [data, setData] = useState<Today | null>(null)
  const [notion, setNotion] = useState<NotionTasks | null>(null)
  const [error, setError] = useState('')
  /** Geöffnete Sache aus „Wartet auf dich“; bleibt stehen, bis du sie schließt, auch wenn sie erledigt ist */
  const [openItem, setOpenItem] = useState<TodayWaiting | null>(null)
  useEffect(() => {
    const { start, end } = dayRange()
    api.today(start, end).then(setData).catch((e: Error) => setError(e.message))
    api.notionTasks().then(setNotion).catch(() => setNotion(null))
  }, [props.revision])

  const bot = (id: string | null) => props.bots.find((b) => b.id === id)
  const who = (id: string | null) => (id && id !== props.mainBotId ? bot(id)?.name : undefined)
  if (!data) return <div className="focus-page"><p className="focus-empty">{error || 'Lade …'}</p></div>

  const running = props.conversations.filter((c) => c.running)
  const tickets = notion?.tasks ?? []
  const nothing = !data.waiting.length && !running.length && !tickets.length && !notion?.error

  const row = (key: string, kind: Parameters<typeof Status>[0]['kind'], title: React.ReactNode, meta: string, onClick?: () => void) => (
    <button key={key} className="task-row" onClick={onClick} disabled={!onClick}>
      <Status kind={kind} />
      <span className="task-text">
        <span className="task-title">{title}</span>
        <span className="task-meta">{meta}</span>
      </span>
    </button>
  )

  return (
    <div className="focus-page">
      <h1 className="focus-title">Aufgaben</h1>
      {data.notices?.map((n) => (
        <p key={n.id} className="focus-notice">{n.text}</p>
      ))}
      {nothing && <p className="focus-empty">{notion?.configured ? 'In Notion ist gerade nichts offen.' : 'Gerade ist nichts offen.'} Gib deinem Bot im Chat einfach eine Aufgabe, sie erscheint dann hier.</p>}

      {/* Alles, wo ein Bot auf dich wartet; antippen öffnet es hier zum Erledigen */}
      {data.waiting.length > 0 && (
        <section className="task-group">
          <h2>Wartet auf dich</h2>
          {data.waiting.map((w) =>
            row(w.messageId, 'you', w.kind === 'login' ? `Bei ${w.text} anmelden` : w.text.split('\n')[0], [WAITING_KIND[w.kind], w.routine ?? who(w.botId), when(w.at)].filter(Boolean).join(' · '), () => setOpenItem(w)),
          )}
        </section>
      )}
      {openItem && (
        <WaitingSheet
          key={openItem.messageId}
          item={openItem}
          open={data.waiting.some((w) => w.messageId === openItem.messageId)}
          bot={bot(openItem.botId)}
          bots={props.bots}
          onClose={() => setOpenItem(null)}
          onOpenChat={() => {
            setOpenItem(null)
            props.onOpenChat(openItem.chatId, openItem.messageId)
          }}
        />
      )}

      {running.length > 0 && (
        <section className="task-group">
          <h2>Läuft gerade</h2>
          {running.map((c) => {
            const id = c.botIds[0]
            return row(c.id, 'running', c.preview.replace(/\s+/g, ' ').slice(0, 120) || 'Arbeitet daran', id === props.mainBotId ? bot(id)?.name ?? '' : `${bot(id)?.name ?? c.title} hilft`, () => props.onOpenChat(c.id))
          })}
        </section>
      )}

      {/* Tickets aus Notion, gruppiert nach Status (In Arbeit, Wartet, Offen …); antippen öffnet das Ticket in Notion */}
      {groupBy(tickets, (t) => t.status || 'Ohne Status').map(([status, list]) => (
        <section key={status} className="task-group">
          <h2>{status}</h2>
          {list.map((t) =>
            row(t.id, STATUS_KIND[t.status.toLowerCase()] ?? 'planned', t.title, [t.number, t.owner, t.priority && `Priorität ${t.priority}`, t.due && `fällig ${dueText(t.due)}`].filter(Boolean).join(' · '), t.url ? () => window.open(t.url, '_blank', 'noopener') : undefined),
          )}
        </section>
      ))}
      {notion?.error && <p className="focus-notice">{notion.error}</p>}
      {notion && !notion.configured && (
        <p className="focus-empty small">{notion.connected ? 'Deine Notion-Tickets kannst du hier anzeigen: Einstellungen → Aufgaben aus Notion.' : 'Deine Notion-Tickets erscheinen hier, sobald Notion verbunden ist (Menü → Apps verbinden).'}</p>
      )}
    </div>
  )
}

/** Alle Routinen als schlichte Liste (Menü → Routinen); antippen zeigt Details, der Schalter pausiert. */
export function RoutinesView(props: { mainBotId: string; revision: number }) {
  return (
    <div className="focus-page">
      <h1 className="focus-title">Routinen</h1>
      <RoutinesTab newBotId={props.mainBotId} revision={props.revision} />
    </div>
  )
}

type Made = { key: string; at: number; page?: PageMeta; file?: LibraryFile }

/** „Erstellt“ wie „Make“ bei Claude Duet: Berichte, Seiten und Dateien aller Bots als ruhiges Raster, neueste zuerst. */
export function MadeView(props: { bots: Bot[]; revision: number; onOpenFile: (file: FileRef) => void }) {
  const [items, setItems] = useState<Made[] | null>(null)
  const [page, setPage] = useState<string | null>(null)

  const load = () => {
    Promise.all([
      api.pages().catch(() => [] as PageMeta[]),
      ...props.bots.map((b) => api.library({ bot: b.id }).catch(() => [] as LibraryFile[])),
    ]).then(([pages, ...files]) => {
      const seen = new Set<string>()
      const all: Made[] = [
        ...(pages as PageMeta[]).map((p) => ({ key: `p-${p.id}`, at: p.updated_at, page: p })),
        ...(files as LibraryFile[][]).flat().filter((f) => !seen.has(f.id) && seen.add(f.id)).map((f) => ({ key: `f-${f.id}`, at: f.created_at, file: f })),
      ]
      setItems(all.sort((a, b) => b.at - a.at))
    })
  }
  useEffect(load, [props.revision, props.bots.map((b) => b.id).join()])

  return (
    <div className="focus-page">
      <h1 className="focus-title">Erstellt</h1>
      {!items ? (
        <p className="focus-empty">Lade …</p>
      ) : items.length === 0 ? (
        <p className="focus-empty">Noch nichts. Bitte deinen Bot um einen Bericht, eine Übersicht oder eine Datei, dann liegt sie hier.</p>
      ) : (
        groupByDate(items, (i) => i.at).map(([label, list]) => (
          <section key={label} className="task-group">
            <h2>{label}</h2>
            <div className="made-grid">
              {list.map((i) =>
                i.page ? (
                  <button key={i.key} className="made-tile" onClick={() => setPage(i.page!.id)}>
                    <span className="made-thumb page"><Icon name="page" size={26} /></span>
                    <strong>{i.page.title}</strong>
                    <span className="task-meta">Seite · {when(i.at)}</span>
                  </button>
                ) : (
                  <button key={i.key} className="made-tile" onClick={() => props.onOpenFile({ name: i.file!.name, url: fileUrl(i.file!.id), size: i.file!.size, mime: i.file!.mime })}>
                    <span className="made-thumb"><FileIcon name={i.file!.name} size={40} /></span>
                    <strong>{i.file!.name}</strong>
                    <span className="task-meta">{formatBytes(i.file!.size)} · {when(i.at)}</span>
                  </button>
                ),
              )}
            </div>
          </section>
        ))
      )}
      {page && <PageView pageId={page} bots={props.bots} onClose={() => { setPage(null); load() }} />}
    </div>
  )
}
