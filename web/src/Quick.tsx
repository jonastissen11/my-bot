import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { api, type Bot, type Conversation } from './api'
import { Avatar } from './Avatar'
import { ChatView } from './ChatView'
import { Icon } from './icons'

// Fenster der Desktop-App (desktop/extras.cjs):
// - Schnelleingabe (Strg+Umschalt+Leertaste): kleines Feld, Nachricht an den Hauptbot, Antwort kommt als Hinweis.
//   Bildschirmfoto (Strg+Umschalt+S) und aufs Symbol gezogene Dateien hängen schon dran.
// - Chat in eigenem Fenster: nur der Verlauf eines Chats, auf Wunsch immer im Vordergrund.

interface DesktopFile {
  name: string
  mime: string
  data: Uint8Array
}

export function QuickInput() {
  const desktop = window.mybotDesktop
  const [bots, setBots] = useState<Bot[]>([])
  const [chats, setChats] = useState<Conversation[]>([])
  const [botId, setBotId] = useState<string | null>(null)
  const [text, setText] = useState('')
  const [files, setFiles] = useState<File[]>([])
  const [state, setState] = useState<'idle' | 'sending' | 'sent'>('idle')
  const [sentTo, setSentTo] = useState<{ name: string; chatId: string } | null>(null)
  const [error, setError] = useState('')
  const box = useRef<HTMLDivElement>(null)
  const input = useRef<HTMLTextAreaElement>(null)

  const toFiles = (list: DesktopFile[]) => list.map((f) => new File([new Uint8Array(f.data)], f.name, { type: f.mime }))

  useEffect(() => {
    Promise.all([api.bots(), api.conversations(), api.settings()])
      .then(([b, c, s]) => {
        const visible = b.filter((x) => c.some((chat) => chat.kind === 'dm' && chat.botIds[0] === x.id && !chat.hidden))
        setBots(visible)
        setChats(c)
        setBotId((visible.find((x) => x.id === s.primaryBotId) ?? visible[0])?.id ?? null)
      })
      .catch((e: Error) => setError(/401|anmelden/i.test(e.message) ? 'Bitte zuerst im Hauptfenster anmelden.' : e.message))
    desktop?.quick?.takeFiles().then((f) => f.length && setFiles(toFiles(f)))
    // Wird die Schnelleingabe erneut geöffnet (Fenster bleibt im Hintergrund bestehen): neu anfangen
    const off = desktop?.quick?.onFiles((f) => {
      setFiles(toFiles(f))
      setState('idle')
      setSentTo(null)
      setError('')
      setTimeout(() => input.current?.focus(), 0)
    })
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && desktop?.quick?.close()
    window.addEventListener('keydown', onKey)
    return () => {
      off?.()
      window.removeEventListener('keydown', onKey)
    }
  }, [])

  // Fenster so hoch wie der Inhalt
  useLayoutEffect(() => {
    if (box.current) desktop?.quick?.resize(box.current.offsetHeight + 2)
  })

  const bot = bots.find((b) => b.id === botId)
  const chat = chats.find((c) => c.kind === 'dm' && c.botIds[0] === botId)

  const send = async () => {
    if (!chat || !bot || state === 'sending' || (!text.trim() && !files.length)) return
    setState('sending')
    setError('')
    try {
      const uploaded = await Promise.all(files.map((f) => api.upload(f)))
      await api.send(chat.id, text.trim(), uploaded.map((u) => u.id))
      setSentTo({ name: bot.name, chatId: chat.id })
      setState('sent')
      setText('')
      setFiles([])
      setTimeout(() => desktop?.quick?.close(), 1800)
    } catch (e) {
      setState('idle')
      setError((e as Error).message)
    }
  }

  return (
    <div className="quick" ref={box}>
      {state === 'sent' && sentTo ? (
        <div className="quick-sent">
          <Icon name="check" />
          <span className="grow">An {sentTo.name} geschickt. Die Antwort kommt als Hinweis.</span>
          <button className="pill-btn" onClick={() => desktop?.quick?.openChat(sentTo.chatId)}>Chat öffnen</button>
        </div>
      ) : (
        <>
          <div className="quick-row">
            {bot && (
              <button
                className="quick-bot"
                title={bots.length > 1 ? 'Anderen Bot wählen' : bot.name}
                onClick={() => bots.length > 1 && setBotId(bots[(bots.findIndex((b) => b.id === botId) + 1) % bots.length].id)}
              >
                <Avatar bot={bot} size={30} />
              </button>
            )}
            <textarea
              ref={input}
              autoFocus
              rows={1}
              value={text}
              placeholder={bot ? `Frag ${bot.name} …` : 'Lade …'}
              onChange={(e) => setText(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey) {
                  e.preventDefault()
                  send()
                }
                // Tab wechselt den Bot
                if (e.key === 'Tab' && bots.length > 1) {
                  e.preventDefault()
                  setBotId(bots[(bots.findIndex((b) => b.id === botId) + (e.shiftKey ? bots.length - 1 : 1)) % bots.length].id)
                }
              }}
            />
            <button className="send" disabled={state === 'sending' || (!text.trim() && !files.length)} onClick={send} title="Senden" aria-label="Senden">
              {state === 'sending' ? <span className="spinner" /> : <Icon name="send" size={18} />}
            </button>
          </div>
          {files.length > 0 && (
            <div className="quick-files">
              {files.map((f, i) => (
                <span key={i} className="quick-file">
                  {f.type.startsWith('image/') ? <img src={URL.createObjectURL(f)} alt="" /> : <Icon name="file" size={16} />}
                  <span>{f.name}</span>
                  <button className="icon" aria-label="Entfernen" onClick={() => setFiles(files.filter((_, j) => j !== i))}><Icon name="close" size={14} /></button>
                </span>
              ))}
            </div>
          )}
          <div className="quick-hint">
            {error ? <span className="quick-error">{error}</span> : <span>{bot ? `An ${bot.name}${bots.length > 1 ? ' · Tab wechselt den Bot' : ''} · Esc schließt` : ''}</span>}
          </div>
        </>
      )}
    </div>
  )
}

/** Ein Chat allein in einem kleinen Fenster (Desktop-App: „In eigenem Fenster öffnen“). */
export function SoloChat({ chatId }: { chatId: string }) {
  const [bots, setBots] = useState<Bot[]>([])
  const [onTop, setOnTop] = useState(true)
  const [missing, setMissing] = useState(false)
  useEffect(() => {
    api.bots().then(setBots).catch(() => setMissing(true))
    document.documentElement.classList.add('solo')
  }, [])
  if (missing) return <div className="empty">Bitte zuerst im Hauptfenster anmelden.</div>
  if (!bots.length) return <div className="empty">Lade …</div>
  return (
    <div className="app solo-app">
      <main>
        <button
          className={`solo-pin ${onTop ? 'on' : ''}`}
          title={onTop ? 'Bleibt im Vordergrund (antippen zum Lösen)' : 'Im Vordergrund halten'}
          onClick={() => {
            window.mybotDesktop?.setOnTop?.(!onTop)
            setOnTop(!onTop)
          }}
        >
          <Icon name="pin" size={15} />
        </button>
        <ChatView chatId={chatId} allBots={bots} onOpenPair={() => {}} rightOpen={false} onToggleRight={() => {}} onChanged={() => {}} memberKey="" solo />
      </main>
    </div>
  )
}
