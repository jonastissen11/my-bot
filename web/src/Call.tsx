import { useEffect, useRef, useState } from 'react'
import type { Bot, Message } from './api'
import { Avatar } from './Avatar'
import { startRecording, type Recording } from './dictation'
import { Icon } from './icons'
import { canSpeak, stopSpeaking, toggleSpeak } from './speak'

// Sprachanruf mit einem Bot: zuhören, bei einer Sprechpause abschicken, Antwort vorlesen, wieder zuhören.
// Alles kostenlos: Erkennung wie beim Diktieren (lokal im Arbeitsrechner), Vorlesen mit der Stimme des Geräts.
// Die Nachrichten stehen ganz normal im Chat, der Anruf ist nur eine andere Art, ihn zu bedienen.

/** So lange Stille nach dem letzten Wort gilt als „fertig gesprochen“. */
export const END_OF_TURN_SECONDS = 1.3

type Phase = 'listening' | 'sending' | 'thinking' | 'speaking' | 'muted' | 'error'

/** Neue Antworten des Bots seit dem Absenden, in der Reihenfolge im Chat (Fehler zählen mit, damit der Anruf nicht hängt). */
export function newReplies(messages: Message[], known: Set<string>): Message[] {
  return messages.filter((m) => !known.has(m.id) && m.author === 'bot' && (!m.source || m.source === 'error') && m.content.trim())
}

/** Was vorgelesen wird: die Antworten, bei Karten ein Hinweis, dass sie im Chat warten. */
export function spokenReply(replies: Message[]): string {
  return replies
    .map((m) => {
      if (m.source === 'error') return 'Da ist etwas schiefgegangen. Die Meldung steht im Chat.'
      const card = m.approval || m.question || m.login ? ' Die Karte dazu findest du im Chat.' : ''
      return m.content + card
    })
    .join('\n\n')
}

export function CallView(props: {
  chatId: string
  bot: Bot
  messages: Message[]
  running: boolean
  /** Schickt das Gesagte als Nachricht (mit dem Hinweis „Sprachanruf“ für den Bot). */
  onSend: (text: string) => Promise<void>
  onClose: () => void
}) {
  const [phase, setPhase] = useState<Phase>('listening')
  const [heard, setHeard] = useState('')
  const [error, setError] = useState('')
  const [level, setLevel] = useState(0)
  const [seconds, setSeconds] = useState(0)
  const rec = useRef<Recording | null>(null)
  const closed = useRef(false)
  const known = useRef<Set<string>>(new Set())
  const sawRunning = useRef(false)
  const messagesRef = useRef(props.messages)
  messagesRef.current = props.messages

  // Gesprächsdauer
  useEffect(() => {
    const started = Date.now()
    const t = setInterval(() => setSeconds(Math.floor((Date.now() - started) / 1000)), 1000)
    return () => clearInterval(t)
  }, [])

  const listen = async () => {
    if (closed.current) return
    setPhase('listening')
    setError('')
    let r: Recording
    try {
      r = await startRecording({ context: () => ({ names: [props.bot.name], text: '' }) })
    } catch (e) {
      setError((e as Error).message)
      setPhase('error')
      return
    }
    if (closed.current) return r.cancel()
    rec.current = r
    // Sprechpause abwarten
    const timer = setInterval(async () => {
      if (rec.current !== r) return clearInterval(timer)
      setLevel(r.level())
      if (r.pause() < END_OF_TURN_SECONDS) return
      clearInterval(timer)
      rec.current = null
      setLevel(0)
      setPhase('sending')
      let text = ''
      try {
        text = (await r.stop()).trim()
      } catch {
        text = ''
      }
      if (closed.current) return
      if (!text) return listen()
      setHeard(text)
      known.current = new Set(messagesRef.current.map((m) => m.id))
      sawRunning.current = false
      try {
        await props.onSend(text)
        setPhase('thinking')
      } catch (e) {
        setError((e as Error).message)
        setPhase('error')
      }
    }, 100)
  }

  const stopListening = () => {
    rec.current?.cancel()
    rec.current = null
    setLevel(0)
  }

  // Start: Vorlesen freischalten (am iPhone nur nach einem Tipp möglich, der Anruf startet mit einem) und zuhören
  useEffect(() => {
    closed.current = false
    if (canSpeak()) speechSynthesis.speak(new SpeechSynthesisUtterance(''))
    listen()
    return () => {
      closed.current = true
      stopListening()
      stopSpeaking()
    }
  }, [])

  // Antwort abwarten: erst wenn der Bot fertig ist, alles Neue am Stück vorlesen
  useEffect(() => {
    if (phase !== 'thinking') return
    if (props.running) {
      sawRunning.current = true
      return
    }
    const replies = newReplies(props.messages, known.current)
    if (replies.length === 0) {
      // Der Bot war fertig, hat aber nichts gesagt: nicht ewig warten
      if (sawRunning.current) {
        const t = setTimeout(() => !closed.current && listen(), 3000)
        return () => clearTimeout(t)
      }
      return
    }
    setPhase('speaking')
    const id = `call-${replies[replies.length - 1].id}`
    const started = toggleSpeak(id, spokenReply(replies), () => {
      if (!closed.current) listen()
    })
    if (!started) listen()
  }, [phase, props.running, props.messages])

  const toggleMute = () => {
    if (phase === 'muted') return void listen()
    stopListening()
    setPhase('muted')
  }

  const hangUp = () => {
    closed.current = true
    stopListening()
    stopSpeaking()
    props.onClose()
  }

  const status: Record<Phase, string> = {
    listening: 'Hört zu …',
    sending: 'Versteht dich …',
    thinking: `${props.bot.name} denkt nach …`,
    speaking: `${props.bot.name} spricht`,
    muted: 'Stummgeschaltet',
    error: error || 'Fehler',
  }
  const time = `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`

  return (
    <div className="call" role="dialog" aria-label={`Sprachanruf mit ${props.bot.name}`}>
      <div className="call-top">
        <span className="muted">Sprachanruf · {time}</span>
      </div>
      <div className={`call-avatar ${phase}`} style={{ ['--call-level' as string]: String(level) }}>
        <Avatar bot={props.bot} size={120} />
      </div>
      <h2>{props.bot.name}</h2>
      <p className={`call-status ${phase === 'error' ? 'quick-error' : 'muted'}`}>{status[phase]}</p>
      {heard && phase !== 'listening' && <p className="call-heard">„{heard}“</p>}
      <div className="call-actions">
        {phase === 'speaking' ? (
          <button className="call-btn" onClick={() => stopSpeaking()} aria-label="Unterbrechen" title="Unterbrechen">
            <Icon name="stop" size={22} />
            <span>Unterbrechen</span>
          </button>
        ) : phase === 'error' ? (
          <button className="call-btn" onClick={() => listen()} aria-label="Noch einmal" title="Noch einmal">
            <Icon name="retry" size={22} />
            <span>Noch einmal</span>
          </button>
        ) : (
          <button className={`call-btn ${phase === 'muted' ? 'on' : ''}`} onClick={toggleMute} disabled={phase === 'sending' || phase === 'thinking'} aria-label={phase === 'muted' ? 'Mikrofon an' : 'Stumm'} title={phase === 'muted' ? 'Mikrofon an' : 'Stumm'}>
            <Icon name={phase === 'muted' ? 'micOff' : 'mic'} size={22} />
            <span>{phase === 'muted' ? 'Mikrofon an' : 'Stumm'}</span>
          </button>
        )}
        <button className="call-btn hangup" onClick={hangUp} aria-label="Auflegen" title="Auflegen">
          <Icon name="phone" size={22} />
          <span>Auflegen</span>
        </button>
      </div>
      <p className="call-hint muted">Sprich einfach. Nach einer kurzen Pause geht es los. Alles steht danach auch im Chat.</p>
    </div>
  )
}
