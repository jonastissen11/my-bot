import { useEffect, useState } from 'react'
import { api, fileUrl, formatBytes, type Bot, type LibraryFile, type PageMeta } from './api'
import { Avatar, SettingsIcon } from './Avatar'
import { FileIcon, type FileRef, groupByDate } from './Files'
import { Icon } from './icons'
import { PageView } from './PageView'

// Ein Hauptbot für alles, aufgebaut wie ChatGPT Dots und Claude Duet: drei Bereiche statt einer Chatliste.
// Chat (ein durchgehendes Gespräch mit dem Hauptbot), Aufgaben (was wartet, läuft, geplant und fertig ist)
// und Erstellt (Seiten und Dateien aller Bots). Am Computer links als Leiste, am Handy als Reiter unten.

export type FocusTab = 'chat' | 'tasks' | 'made'

const TABS: { id: FocusTab; label: string; icon: 'chat' | 'check' | 'page' }[] = [
  { id: 'chat', label: 'Chat', icon: 'chat' },
  { id: 'tasks', label: 'Aufgaben', icon: 'check' },
  { id: 'made', label: 'Erstellt', icon: 'page' },
]

/** Linke Leiste am Computer: der Hauptbot oben, darunter die drei Bereiche, unten Suche, Apps und Einstellungen. */
export function FocusSide(props: {
  bot: Bot
  tab: FocusTab
  onTab: (tab: FocusTab) => void
  waiting: number
  running: boolean
  onSearch: () => void
  onOpenConnections: () => void
  onSettings: () => void
}) {
  return (
    <aside className="sidebar focus-side">
      <div className="focus-bot">
        <span className={`conv-avatar ${props.running ? 'working' : ''}`}>
          <Avatar bot={props.bot} size={44} />
        </span>
        <span className="focus-bot-text">
          <strong>{props.bot.name}</strong>
          <span className="muted">{props.running ? 'arbeitet gerade …' : 'Dein Assistent'}</span>
        </span>
      </div>
      <nav className="focus-nav">
        {TABS.map((t) => (
          <button key={t.id} className={`today-link ${props.tab === t.id ? 'active' : ''}`} onClick={() => props.onTab(t.id)}>
            <Icon name={t.icon} size={18} />
            <span className="grow">{t.label}</span>
            {t.id === 'tasks' && props.waiting > 0 && <span className="today-count" title="Wartet auf dich">{props.waiting}</span>}
          </button>
        ))}
        <button className="today-link" onClick={props.onSearch}>
          <Icon name="search" size={18} />
          <span className="grow">Suchen</span>
        </button>
      </nav>
      <span className="grow" />
      <footer className="side-foot">
        <button className="me" title="Einstellungen" aria-label="Einstellungen" onClick={props.onSettings}>
          <SettingsIcon size={38} />
        </button>
        <button className="connect" onClick={props.onOpenConnections}>
          Apps verbinden
        </button>
      </footer>
    </aside>
  )
}

/** Reiter unten am Handy. */
export function FocusTabBar(props: { tab: FocusTab; onTab: (tab: FocusTab) => void; waiting: number }) {
  return (
    <nav className="focus-tabbar">
      {TABS.map((t) => (
        <button key={t.id} className={props.tab === t.id ? 'active' : ''} onClick={() => props.onTab(t.id)}>
          <span className="focus-tab-icon">
            <Icon name={t.icon} size={22} />
            {t.id === 'tasks' && props.waiting > 0 && <span className="focus-tab-badge">{props.waiting}</span>}
          </span>
          <span>{t.label}</span>
        </button>
      ))}
    </nav>
  )
}

/** Kopfzeile der Bereiche am Handy: Suche und Einstellungen oben rechts. */
export function FocusHeadButtons(props: { onSearch: () => void; onSettings: () => void }) {
  return (
    <span className="focus-head-buttons">
      <button className="circle" aria-label="Suchen" title="Suchen" onClick={props.onSearch}><Icon name="search" size={18} /></button>
      <button className="circle" aria-label="Einstellungen" title="Einstellungen" onClick={props.onSettings}><Icon name="gear" size={18} /></button>
    </span>
  )
}

type Made = { key: string; at: number; page?: PageMeta; file?: LibraryFile }

/** „Erstellt“ wie bei Claude Duet: alle Seiten und Dateien, die deine Bots gemacht haben, neueste zuerst. */
export function MadeView(props: { bots: Bot[]; revision: number; onOpenFile: (file: FileRef) => void; head?: React.ReactNode }) {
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

  const bot = (id: string | null | undefined) => props.bots.find((b) => b.id === id)
  const time = (t: number) =>
    new Date(t).toLocaleString('de-DE', Date.now() - t < 86_400_000 ? { hour: '2-digit', minute: '2-digit' } : { day: 'numeric', month: 'short' })

  return (
    <div className="today">
      <header className="today-head">
        <div className="grow">
          <h1>Erstellt</h1>
          <p className="muted">Berichte, Seiten und Dateien von deinen Bots</p>
        </div>
        {props.head}
      </header>
      {!items ? (
        <p className="muted">Lade …</p>
      ) : items.length === 0 ? (
        <p className="muted today-none">Noch nichts. Bitte deinen Bot zum Beispiel um einen Bericht oder eine Übersicht, dann erscheint sie hier.</p>
      ) : (
        groupByDate(items, (i) => i.at).map(([label, list]) => (
          <section key={label}>
            <h3>{label}</h3>
            {list.map((i) =>
              i.page ? (
                <button key={i.key} className="today-item" onClick={() => setPage(i.page!.id)}>
                  <span className="today-icon"><Icon name="page" size={18} /></span>
                  <span className="grow today-text">
                    <strong>{i.page.title}</strong>
                    <span className="muted">Seite · {bot(i.page.bot_id)?.name ?? 'Bot'} · {time(i.at)}</span>
                  </span>
                </button>
              ) : (
                <button key={i.key} className="today-item" onClick={() => props.onOpenFile({ name: i.file!.name, url: fileUrl(i.file!.id), size: i.file!.size, mime: i.file!.mime })}>
                  <FileIcon name={i.file!.name} size={34} />
                  <span className="grow today-text">
                    <strong>{i.file!.name}</strong>
                    <span className="muted">{formatBytes(i.file!.size)} · {bot(i.file!.botId)?.name ?? 'Bot'} · {time(i.at)}</span>
                  </span>
                </button>
              ),
            )}
          </section>
        ))
      )}
      {page && <PageView pageId={page} bots={props.bots} onClose={() => { setPage(null); load() }} />}
    </div>
  )
}
