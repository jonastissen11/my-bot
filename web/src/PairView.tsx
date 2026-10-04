import { useEffect, useMemo, useRef, useState } from 'react'
import Markdown from 'react-markdown'
import { api, type Bot, type BotThreadMessage } from './api'
import { Avatar, botColor } from './Avatar'

const pad = (n: number) => String(n).padStart(2, '0')
const GAP = 60 * 60 * 1000

function separatorLabel(ts: number): string {
  const d = new Date(ts)
  const time = `${pad(d.getHours())}:${pad(d.getMinutes())}`
  const startOfDay = (x: Date) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime()
  const days = Math.round((startOfDay(new Date()) - startOfDay(d)) / 86_400_000)
  if (days === 0) return `Heute ${time}`
  if (days === 1) return `Gestern ${time}`
  if (days < 7) return `${d.toLocaleDateString('de-DE', { weekday: 'long' })} ${time}`
  return `${pad(d.getDate())}.${pad(d.getMonth() + 1)}.${d.getFullYear()} ${time}`
}

/**
 * Das private Gespräch zweier Bots, nur zum Lesen: Kopfzeile „A ⇄ B“, Nachrichten wie im Gruppenchat,
 * unten der Knopf „Chat schließen“. Wie bei Grok Bot öffnet man es über „Nachricht gesendet“ im Chat.
 */
export function PairView({ a, b, bots, revision, onClose }: { a: string; b: string; bots: Bot[]; revision: number; onClose: () => void }) {
  const [thread, setThread] = useState<BotThreadMessage[] | null>(null)
  const bottom = useRef<HTMLDivElement>(null)
  const botA = bots.find((x) => x.id === a)
  const botB = bots.find((x) => x.id === b)
  const byId = useMemo(() => new Map(bots.map((x) => [x.id, x])), [bots])

  useEffect(() => {
    api.botThread(a, b).then(setThread).catch(() => setThread([]))
  }, [a, b, revision])

  useEffect(() => {
    bottom.current?.scrollIntoView()
  }, [thread?.length])

  const rows: React.ReactNode[] = []
  thread?.forEach((m, i) => {
    const prev = thread[i - 1]
    const next = thread[i + 1]
    const sender = byId.get(m.from)
    if (!prev || m.created_at - prev.created_at > GAP) rows.push(<div key={`sep-${m.id}`} className="separator">{separatorLabel(m.created_at)}</div>)
    const samePrev = prev?.from === m.from && m.created_at - prev.created_at <= GAP
    const sameNext = next?.from === m.from && next.created_at - m.created_at <= GAP
    rows.push(
      <div key={m.id} className="msg bot grouped">
        <div className="avatar-col">{!sameNext && sender && <Avatar bot={sender} size={28} />}</div>
        <div className="msg-main">
          {!samePrev && (
            <div className="who-name" style={sender ? { color: botColor(sender) } : undefined}>
              {sender?.name ?? 'Bot'}
              {m.priority && <span className="prio">wichtig</span>}
            </div>
          )}
          <div className="bubble-row">
            <div className="bubble"><Markdown>{m.content}</Markdown></div>
          </div>
        </div>
      </div>,
    )
  })

  return (
    <div className="chat">
      <div className="topbar">
        <div className="title-pill static">
          {botA && <Avatar bot={botA} size={24} />}
          <strong>{botA?.name ?? '?'}</strong>
          <span className="pair-arrow">⇄</span>
          {botB && <Avatar bot={botB} size={24} />}
          <strong>{botB?.name ?? '?'}</strong>
        </div>
      </div>

      <div className="messages">
        <div className="messages-inner">
          {thread?.length === 0 && <div className="intro"><p>Die beiden haben sich noch nicht privat geschrieben.</p></div>}
          {rows}
          <div ref={bottom} />
        </div>
      </div>

      <div className="pair-footer">
        <button className="pill-btn big" onClick={onClose}>Chat schließen</button>
      </div>
    </div>
  )
}
