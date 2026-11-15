import { useEffect, useState } from 'react'
import { api, fileUrl, type Bot, type Conversation, type Today } from './api'
import { Avatar } from './Avatar'
import type { FileRef } from './Files'
import { Icon } from './icons'
import { PageView } from './PageView'

// Startseite „Heute“: was auf dich wartet, was gerade läuft, welche Routinen heute dran sind und was fertig wurde.
// Am Computer steht sie, solange kein Chat offen ist; am Handy über „Heute“ oben in der Liste.

const KIND_LABEL = { approval: 'Freigabe', question: 'Frage', login: 'Anmeldung' } as const

const time = (ms: number) => new Date(ms).toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' })
const when = (ms: number) => {
  const d = new Date(ms)
  const today = new Date()
  if (d.toDateString() === today.toDateString()) return time(ms)
  const yesterday = new Date(today.getTime() - 86_400_000)
  if (d.toDateString() === yesterday.toDateString()) return `gestern ${time(ms)}`
  return d.toLocaleDateString('de-DE', { day: 'numeric', month: 'short' })
}

/** Heutiger Tag in der Zeitzone des Geräts. */
export function dayRange(now = new Date()) {
  const start = new Date(now)
  start.setHours(0, 0, 0, 0)
  const end = new Date(start)
  end.setDate(end.getDate() + 1)
  return { start: start.getTime(), end: end.getTime() }
}

export function TodayView(props: {
  bots: Bot[]
  conversations: Conversation[]
  /** Ändert sich, wenn der Server etwas Neues meldet: dann neu laden */
  revision: number
  userName?: string
  onOpenChat: (chatId: string, messageId?: string) => void
  onOpenFile: (file: FileRef) => void
  onBack?: () => void
  /** Als „Aufgaben“ des Hauptbots (wie bei ChatGPT Dots): eigene Überschrift, Knöpfe rechts oben und Link zum Wochenplan */
  tasks?: { head?: React.ReactNode; onAllRoutines: () => void }
}) {
  const [data, setData] = useState<Today | null>(null)
  const [error, setError] = useState('')
  const [page, setPage] = useState<string | null>(null)

  useEffect(() => {
    const { start, end } = dayRange()
    api.today(start, end).then(setData).catch((e: Error) => setError(e.message))
  }, [props.revision])

  const bot = (id: string | null) => props.bots.find((b) => b.id === id)

  /** Knopf an einem Hinweis: Gedächtnis vom Bot aufräumen lassen oder Einstellungen öffnen */
  const notice = async (action: NonNullable<NonNullable<Today['notices']>[number]['action']>) => {
    if (action.kind === 'settings') return void window.dispatchEvent(new CustomEvent('mybot:settings'))
    const chat = props.conversations.find((c) => c.kind === 'dm' && c.botIds.length === 1 && c.botIds[0] === action.botId)
    if (!chat) return
    try {
      await api.send(chat.id, 'Dein Gedächtnis ist voll. Räum es bitte auf: Fass ähnliche oder alte Einträge zusammen (vergessen und neu merken), streich Veraltetes und Doppeltes. Sag mir danach kurz, was du geändert hast.')
      props.onOpenChat(chat.id)
    } catch (e) {
      setError((e as Error).message)
    }
  }
  const running = props.conversations.filter((c) => c.running && !c.hidden)
  const greeting = (() => {
    const h = new Date().getHours()
    return h < 11 ? 'Guten Morgen' : h < 18 ? 'Hallo' : 'Guten Abend'
  })()
  const date = new Date().toLocaleDateString('de-DE', { weekday: 'long', day: 'numeric', month: 'long' })

  if (!data) return <div className="empty">{error || 'Lade …'}</div>
  const done = [
    ...data.pages.map((p) => ({ key: `p-${p.id}`, at: p.updatedAt, node: (
      <button key={`p-${p.id}`} className="today-item" onClick={() => setPage(p.id)}>
        <span className="today-icon"><Icon name="page" size={18} /></span>
        <span className="grow today-text"><strong>{p.title}</strong><span className="muted">Seite · {bot(p.botId)?.name ?? 'Bot'} · {when(p.updatedAt)}</span></span>
      </button>
    ) })),
    ...data.files.map((f) => ({ key: `f-${f.file.id}`, at: f.at, node: (
      <button key={`f-${f.file.id}`} className="today-item" onClick={() => props.onOpenFile({ name: f.file.name, url: fileUrl(f.file.id), size: f.file.size, mime: f.file.mime })}>
        <span className="today-icon"><Icon name="file" size={18} /></span>
        <span className="grow today-text"><strong>{f.file.name}</strong><span className="muted">Datei · {bot(f.botId)?.name ?? 'Bot'} · {when(f.at)}</span></span>
      </button>
    ) })),
  ].sort((a, b) => b.at - a.at)

  return (
    <div className="today">
      <header className="today-head">
        {props.onBack && (
          <button className="icon" onClick={props.onBack} aria-label="Zurück" title="Zurück"><Icon name="back" /></button>
        )}
        <div className="grow">
          <h1>{props.tasks ? 'Aufgaben' : <>{greeting}{props.userName ? `, ${props.userName}` : ''}</>}</h1>
          <p className="muted">{props.tasks ? `${greeting}${props.userName ? `, ${props.userName}` : ''} · ${date}` : date}</p>
        </div>
        {props.tasks?.head}
      </header>

      {!!data.notices?.length && (
        <section className="today-notices">
          {data.notices.map((n) => (
            <div key={n.id} className="today-notice">
              <Icon name="alert" size={16} />
              <span className="grow">{n.text}</span>
              {n.action && (
                <button className="pill-btn small" onClick={() => notice(n.action!)}>{n.action.label}</button>
              )}
            </div>
          ))}
        </section>
      )}

      <section>
        <h3>Wartet auf dich</h3>
        {data.waiting.length === 0 ? (
          <p className="muted today-none">Nichts offen.</p>
        ) : (
          data.waiting.map((w) => {
            const b = bot(w.botId)
            return (
              <button key={w.messageId} className="today-item waiting" onClick={() => props.onOpenChat(w.chatId, w.messageId)}>
                {b ? <Avatar bot={b} size={34} /> : <span className="today-icon"><Icon name="alert" size={18} /></span>}
                <span className="grow today-text">
                  <span className="today-kind">{KIND_LABEL[w.kind]} · {b?.name ?? 'Bot'} · {when(w.at)}</span>
                  <span className="today-snippet">{w.kind === 'login' ? `Bei ${w.text} anmelden` : w.text}</span>
                </span>
              </button>
            )
          })
        )}
      </section>

      {running.length > 0 && (
        <section>
          <h3>{props.tasks ? 'Läuft gerade' : 'Arbeitet gerade'}</h3>
          {running.map((c) => {
            const b = bot(c.botIds[0])
            return (
              <button key={c.id} className="today-item" onClick={() => props.onOpenChat(c.id)}>
                {b && <span className="conv-avatar working"><Avatar bot={b} size={34} /></span>}
                <span className="grow today-text"><strong>{c.title}</strong><span className="muted">arbeitet gerade …</span></span>
              </button>
            )
          })}
        </section>
      )}

      {(data.routines.length > 0 || props.tasks) && (
        <section>
          <h3 className="today-h3-row">
            <span className="grow">{props.tasks ? 'Geplant für heute' : 'Routinen heute'}</span>
            {props.tasks && <button className="link" onClick={props.tasks.onAllRoutines}>Alle Routinen</button>}
          </h3>
          {data.routines.length === 0 && <p className="muted today-none">Heute ist nichts geplant.</p>}
          {data.routines.map((r) => {
            const b = bot(r.botId)
            const failed = r.last && r.status.startsWith('Fehler')
            const chat = props.conversations.find((c) => c.kind === 'dm' && c.botIds[0] === r.botId)
            return (
              <button key={r.id} className="today-item" onClick={() => chat && props.onOpenChat(chat.id)}>
                <span className="today-time">{time(r.last ?? r.next ?? 0)}</span>
                <span className="grow today-text"><strong>{r.name}</strong><span className="muted">{b?.name ?? 'Bot'}</span></span>
                <span className={`today-status ${failed ? 'bad' : r.last ? 'ok' : ''}`}>
                  {failed ? 'Fehler' : r.status === 'läuft' ? 'läuft' : r.last ? 'erledigt' : 'geplant'}
                </span>
              </button>
            )
          })}
        </section>
      )}

      {done.length > 0 && (
        <section>
          <h3>{props.tasks ? 'Erledigt' : 'Fertig geworden'}</h3>
          {done.map((d) => d.node)}
        </section>
      )}

      {page && <PageView pageId={page} bots={props.bots} onClose={() => setPage(null)} />}
    </div>
  )
}
