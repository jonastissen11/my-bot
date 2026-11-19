import { useState } from 'react'
import { api, parseApproval, parseLogin, parseQuestion, type Bot, type Message, type TodayWaiting } from './api'
import { Avatar } from './Avatar'
import { QuestionCard, Rich } from './ChatView'
import { Icon } from './icons'
import { LoginCard } from './LoginCard'
import { Modal } from './Modals'

// „Wartet auf dich“ unter Aufgaben: Antippen öffnet die Sache hier zum Erledigen, ohne in den Chat zu wechseln.
// Freigaben genehmigen oder ablehnen, Fragen beantworten, Anmeldungen ausfüllen, auf Rückfragen im Text antworten.
// Alles läuft über dieselben Wege wie im Chat; dort steht danach dasselbe.

export const WAITING_KIND = { approval: 'Freigabe', question: 'Frage', login: 'Anmeldung', reply: 'Rückfrage' } as const

const clock = (ms: number) => {
  const d = new Date(ms)
  const t = d.toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' })
  return d.toDateString() === new Date().toDateString() ? `heute, ${t}` : `${d.toLocaleDateString('de-DE', { day: 'numeric', month: 'short' })}, ${t}`
}

export function WaitingSheet(props: {
  item: TodayWaiting
  /** false, sobald die Sache erledigt ist (hier oder im Chat) */
  open: boolean
  bot?: Bot
  bots: Bot[]
  onClose: () => void
  onOpenChat: () => void
}) {
  const { item, bot } = props
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [text, setText] = useState('')
  const [sent, setSent] = useState('')
  /** Ganze Nachricht aufgeklappt; sonst steht nur die eigentliche Frage da (die Karte bzw. der letzte Fragesatz) */
  const [full, setFull] = useState(false)
  // Die Karte als Nachricht, damit dieselben Auswerter wie im Chat greifen
  const m = { id: item.messageId, author: 'bot', bot_id: item.botId, content: item.content, created_at: item.at, [item.kind]: item.card } as Message
  const approval = item.kind === 'approval' ? parseApproval(m) : null
  const question = item.kind === 'question' ? parseQuestion(m) : null
  const login = item.kind === 'login' ? parseLogin(m) : null
  const name = bot?.name ?? 'Der Bot'
  // Lohnt das Aufklappen? Nur wenn die Nachricht mehr enthält als die Frage selbst
  const shown = approval?.text ?? question?.text ?? (item.kind === 'reply' ? item.text : '')
  const hasMore = !!item.content.trim() && item.content.replace(/\*\*/g, '').trim() !== shown.trim()

  const run = async (done: string, fn: () => Promise<unknown>) => {
    setBusy(true)
    setError('')
    try {
      await fn()
      setSent(done)
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setBusy(false)
    }
  }
  const reply = () => {
    const content = text.trim()
    if (content) void run(`Gesendet. ${name} antwortet im Chat.`, () => api.send(item.chatId, content, [], item.messageId))
  }

  const finished = sent || (!props.open && 'Erledigt.')
  return (
    <Modal title={WAITING_KIND[item.kind]} onClose={props.onClose}>
      <div className="wait-sheet">
        <div className="wait-head">
          {bot && <Avatar bot={bot} size={30} />}
          <span className="wait-who">
            <strong>{name}</strong>
            <span className="task-meta">{[item.routine && `Routine „${item.routine}“`, clock(item.at)].filter(Boolean).join(' · ')}</span>
          </span>
          <button className="icon" aria-label="Schließen" title="Schließen" onClick={props.onClose}><Icon name="close" size={16} /></button>
        </div>

        {full ? (
          <div className="wait-message"><Rich text={item.content} bots={props.bots} fileBot={item.botId} /></div>
        ) : (
          item.kind === 'reply' && <div className="wait-message wait-summary">{item.text}</div>
        )}

        {finished ? (
          <div className="wait-done">
            <span className="task-status done"><Icon name="check" size={14} /></span>
            <span>{finished}</span>
          </div>
        ) : (
          <>
            {approval && (
              <div className="approval pending">
                <div className="approval-title">Freigabe nötig</div>
                <div className="approval-text">{approval.text}</div>
                <div className="approval-actions">
                  <button className="pill-btn on" disabled={busy} onClick={() => run('Freigegeben.', () => api.decide(item.chatId, item.messageId, 'approve'))}>Genehmigen</button>
                  <button className="pill-btn" disabled={busy} onClick={() => run('Abgelehnt.', () => api.decide(item.chatId, item.messageId, 'reject'))}>Ablehnen</button>
                </div>
              </div>
            )}
            {question && <QuestionCard q={question} busy={busy} onAnswer={(b) => run(b.dismiss ? 'Ohne Antwort geschlossen.' : `Beantwortet. ${name} macht weiter.`, () => api.answer(item.chatId, item.messageId, b))} />}
            {login && <LoginCard messageId={item.messageId} login={login} bot={bot} />}
            {item.kind === 'reply' && (
              <form
                className="wait-reply"
                onSubmit={(e) => {
                  e.preventDefault()
                  reply()
                }}
              >
                <textarea
                  rows={2}
                  placeholder={`Antwort an ${name}`}
                  value={text}
                  disabled={busy}
                  onChange={(e) => setText(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                      e.preventDefault()
                      reply()
                    }
                  }}
                />
                <div className="wait-actions">
                  <button type="button" className="pill-btn" disabled={busy} onClick={() => run('Als erledigt markiert.', () => api.taskDone(item.messageId))} title="Ohne Antwort aus der Liste nehmen">Erledigt</button>
                  <button type="submit" className="pill-btn on" disabled={busy || !text.trim()}>Senden</button>
                </div>
              </form>
            )}
          </>
        )}
        {error && <p className="wait-error">{error}</p>}
        <div className="wait-links">
          {hasMore && <button className="wait-chat" onClick={() => setFull(!full)}>{full ? 'Nur die Frage zeigen' : 'Ganze Nachricht zeigen'}</button>}
          <button className="wait-chat" onClick={props.onOpenChat}>Im Chat ansehen ›</button>
        </div>
      </div>
    </Modal>
  )
}
