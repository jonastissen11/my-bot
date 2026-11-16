import { useEffect, useRef, useState } from 'react'
import type RFB from '@novnc/novnc'
import { api, type Bot, type ComputerStatus } from './api'
import { Icon } from './icons'

export const LOGIN_COMMANDS: Record<string, string> = {
  claude: 'docker exec -it mybot-computer claude auth login',
  codex: 'docker exec -it mybot-computer codex login --device-auth',
  google: 'docker exec -it mybot-computer agy',
}

/** Der Reiter „Computer“: der Bildschirm des Bots (live, zum Übernehmen). */
export function ComputerTab({ bot }: { bot: Bot }) {
  const [status, setStatus] = useState<ComputerStatus | null>(null)
  const [error, setError] = useState('')

  const refresh = async () => {
    try {
      setStatus(await api.computer())
    } catch (e) {
      setError((e as Error).message)
    }
  }

  useEffect(() => {
    refresh()
    const timer = setInterval(refresh, status?.busy ? 1500 : 8000)
    return () => clearInterval(timer)
  }, [status?.busy])

  if (!status) return <p className="muted">{error || 'Prüfe Arbeitsrechner …'}</p>

  const running = status.container === 'running'
  return (
    <div className="computer-tab">
      {running && (status.outdated || status.busy) && <UpdateCard status={status} onChanged={refresh} />}
      {running ? <ScreenView bot={bot} /> : <SetupCard status={status} onChanged={refresh} />}
      {running && (
        <button className="link restart" onClick={() => confirm('Arbeitsrechner neu starten? Laufende Aufträge der Teammates werden abgebrochen.') && api.restartComputer().then(refresh).catch((e) => setError(e.message))}>
          Arbeitsrechner neu starten
        </button>
      )}
      {error && <div className="banner">{error}</div>}
    </div>
  )
}

/** Wird gezeigt, solange der Arbeitsrechner noch nicht läuft: einrichten oder starten. */
function SetupCard({ status, onChanged }: { status: ComputerStatus; onChanged: () => void }) {
  const [error, setError] = useState('')
  const act = async () => {
    setError('')
    try {
      await api.setupComputer()
      onChanged()
    } catch (e) {
      setError((e as Error).message)
    }
  }
  const label = !status.docker ? 'Docker läuft nicht' : status.busy ? 'Wird eingerichtet …' : status.image ? 'Der Computer ist ausgeschaltet' : 'Noch nicht eingerichtet'
  return (
    <div className="screen-frame idle">
      <div className="screen-message">
        <strong>{label}</strong>
        {!status.docker && <span className="muted">Starte Docker Desktop und versuche es erneut.</span>}
        {status.docker && !status.busy && (
          <span className="muted">Hier arbeiten deine Teammates auf einem eigenen Computer. Beim ersten Mal dauert das Einrichten einige Minuten.</span>
        )}
        {(status.busy || status.log.length > 0) && <pre className="build-log">{status.log.slice(-8).join('\n')}</pre>}
        {(status.error || error) && <div className="banner">{status.error || error}</div>}
        {!status.busy && (
          <button className="pill-btn on" disabled={!status.docker} onClick={act}>
            {status.image ? 'Computer starten' : 'Einrichten'}
          </button>
        )}
      </div>
    </div>
  )
}

/** Hinweis, wenn eine neue Version des Arbeitsrechners bereitsteht (z. B. mit Spracherkennung fürs Diktieren). */
function UpdateCard({ status, onChanged }: { status: ComputerStatus; onChanged: () => void }) {
  const [error, setError] = useState('')
  const update = async () => {
    if (!confirm('Der Arbeitsrechner wird neu gebaut und neu gestartet. Laufende Aufträge der Teammates werden dabei abgebrochen, Dateien und Logins bleiben erhalten. Jetzt aktualisieren?')) return
    setError('')
    try {
      await api.setupComputer(true)
      onChanged()
    } catch (e) {
      setError((e as Error).message)
    }
  }
  return (
    <div className="update-card">
      <strong>{status.busy ? 'Arbeitsrechner wird aktualisiert …' : 'Update für den Arbeitsrechner verfügbar'}</strong>
      {!status.busy && <span className="muted">Neu: Hintergrundbilder im WebP-Format auf den Desktops der Bots. Das Aktualisieren dauert einige Minuten und braucht rund 5 GB freien Speicher.</span>}
      {status.busy && <pre className="build-log">{status.log.slice(-6).join('\n')}</pre>}
      {(status.error || error) && <div className="banner">{status.error || error}</div>}
      {!status.busy && <button className="pill-btn on" onClick={update}>Aktualisieren</button>}
    </div>
  )
}

/**
 * Der Bildschirm eines Bots (noVNC über die geschützte Brücke des Servers). Standardmäßig nur zum Zuschauen;
 * „Übernehmen“ schaltet Maus und Tastatur frei, zum Beispiel für Anmeldungen, Codes oder CAPTCHAs, und zeigt den Bildschirm
 * groß im ganzen Fenster von My Bot (wie bei Grok Bot, kein Vollbild über den ganzen Monitor).
 */
export function ScreenView({ bot, onDone, inline, demo }: {
  bot: Bot
  /** Zeigt beim Steuern „Fertig“ statt „Zurückgeben“. */
  onDone?: () => void
  /** Im Chat: Knöpfe immer sichtbar, ohne Unterschrift. */
  inline?: boolean
  /** „Aufgabe beibringen“: immer groß, eigene Leiste oben; Maus und Tastatur nur während der Aufnahme. */
  demo?: { recording: boolean; bar: React.ReactNode }
}) {
  const host = useRef<HTMLDivElement>(null)
  const rfbRef = useRef<InstanceType<typeof RFB> | null>(null)
  const [phase, setPhase] = useState<'starting' | 'live' | 'error'>('starting')
  const [error, setError] = useState('')
  const [control, setControl] = useState(false)
  const [big, setBig] = useState(!!demo)
  const [attempt, setAttempt] = useState(0)

  useEffect(() => {
    let cancelled = false
    let rfb: InstanceType<typeof RFB> | null = null
    setPhase('starting')
    setError('')
    setControl(false)
    // noVNC wird erst geladen, wenn jemand den Computer-Reiter öffnet.
    Promise.all([api.screen(bot.id), import('@novnc/novnc')])
      .then(([{ password }, { default: RFBClient }]) => {
        if (cancelled || !host.current) return
        const proto = location.protocol === 'https:' ? 'wss' : 'ws'
        rfb = new RFBClient(host.current, `${proto}://${location.host}/api/bots/${bot.id}/screen/ws`, { credentials: { password } })
        rfb.scaleViewport = true
        rfb.viewOnly = true
        rfb.background = '#151517'
        rfb.addEventListener('connect', () => !cancelled && setPhase('live'))
        rfb.addEventListener('disconnect', () => {
          if (cancelled) return
          setPhase('error')
          setError('Die Verbindung zum Bildschirm wurde getrennt.')
        })
        rfbRef.current = rfb
      })
      .catch((e: Error) => {
        if (cancelled) return
        setPhase('error')
        setError(e.message)
      })
    return () => {
      cancelled = true
      try {
        rfb?.disconnect()
      } catch {
        // schon getrennt
      }
      rfbRef.current = null
    }
  }, [bot.id, attempt])

  useEffect(() => {
    const rfb = rfbRef.current
    if (!rfb) return
    rfb.viewOnly = !control
    if (control) rfb.focus()
  }, [control, phase])

  // Bei einer Aufnahme steuerst du genau so lange, wie sie läuft
  const recording = demo?.recording
  useEffect(() => {
    if (recording !== undefined) setControl(recording)
  }, [recording, phase])

  // Groß: die weichen Ränder der Seitenleiste (mask-image) abschalten, sonst bleibt die Ansicht in ihr gefangen
  // (eine Maske macht das Element zum Bezugsrahmen für position: fixed) und die Knöpfe verschwinden im Ausblenden.
  useEffect(() => {
    document.documentElement.classList.toggle('screen-big', big)
    return () => document.documentElement.classList.remove('screen-big')
  }, [big])

  // Escape verkleinert wieder, solange du nicht steuerst (dann gehört Escape dem Bildschirm des Bots)
  useEffect(() => {
    if (!big || control || demo) return
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setBig(false)
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [big, control])

  const takeOver = () => {
    setControl(true)
    setBig(true)
  }
  const giveBack = () => {
    setControl(false)
    setBig(false)
    keyInput.current?.blur()
  }

  // Handy: Die Bildschirmtastatur erscheint nur für ein Eingabefeld. Ein unsichtbares Feld nimmt die Eingaben an und
  // schickt sie als Tastendrücke an den Bildschirm des Bots.
  const keyInput = useRef<HTMLInputElement>(null)
  const touch = typeof window !== 'undefined' && window.matchMedia('(pointer: coarse)').matches
  const sendText = (text: string) => {
    const rfb = rfbRef.current
    if (!rfb) return
    for (const ch of text) {
      if (ch === '\n') rfb.sendKey(0xff0d, 'Enter')
      else {
        const code = ch.codePointAt(0)!
        rfb.sendKey(code < 0x100 ? code : 0x01000000 + code, null)
      }
    }
  }
  const onKeyInput = (e: React.FormEvent<HTMLInputElement>) => {
    const ev = e.nativeEvent as InputEvent
    if (ev.inputType === 'deleteContentBackward') rfbRef.current?.sendKey(0xff08, 'Backspace')
    else if (ev.data) sendText(ev.data)
    e.currentTarget.value = ''
  }
  const onKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    const special: Record<string, [number, string]> = { Enter: [0xff0d, 'Enter'], Tab: [0xff09, 'Tab'], Escape: [0xff1b, 'Escape'], ArrowLeft: [0xff51, 'ArrowLeft'], ArrowUp: [0xff52, 'ArrowUp'], ArrowRight: [0xff53, 'ArrowRight'], ArrowDown: [0xff54, 'ArrowDown'] }
    const k = special[e.key]
    if (k) {
      e.preventDefault()
      rfbRef.current?.sendKey(k[0], k[1])
    } else if (e.key === 'Backspace' && !e.currentTarget.value) {
      // Leeres Feld: iOS meldet dann kein input-Ereignis
      e.preventDefault()
      rfbRef.current?.sendKey(0xff08, 'Backspace')
    }
  }

  return (
    <div className="screen-wrap">
      <div className={`screen-frame ${control ? 'control' : ''} ${big ? 'big' : ''} ${inline ? 'inline' : ''} ${demo ? `demo ${demo.recording ? 'recording' : ''}` : ''}`}>
        {demo && <div className="demo-bar">{demo.bar}</div>}
        {demo && control && touch && (
          <button className="pill-btn demo-keys" title="Tastatur" onClick={() => keyInput.current?.focus()}><Icon name="keyboard" /> Tastatur</button>
        )}
        <div ref={host} className="screen-host" />
        {phase !== 'live' && (
          <div className="screen-message">
            {phase === 'starting' ? (
              <>
                <span className="spinner" />
                <span className="muted">Bildschirm von {bot.name} startet …</span>
              </>
            ) : (
              <>
                <strong>Bildschirm von {bot.name} ist nicht erreichbar</strong>
                <span className="muted">{error}</span>
                <button className="pill-btn" onClick={() => setAttempt((n) => n + 1)}>Erneut versuchen</button>
              </>
            )}
          </div>
        )}
        {phase === 'live' && !demo && (
          <div className="screen-toolbar">
            {control && onDone ? (
              <button className="pill-btn on" onClick={() => { giveBack(); onDone() }}>Fertig</button>
            ) : (
              <button className={`pill-btn ${control ? '' : 'on'}`} onClick={control ? giveBack : takeOver}>
                {control ? 'Zurückgeben' : 'Übernehmen'}
              </button>
            )}
            {control && touch && (
              <button className="pill-btn" title="Tastatur" onClick={() => keyInput.current?.focus()}><Icon name="keyboard" /> Tastatur</button>
            )}
            {big ? (
              <button className="pill-btn" title="Verkleinern" onClick={giveBack}>{touch ? <Icon name="close" size={14} /> : 'Verkleinern'}</button>
            ) : (
              <button className="pill-btn" title="Groß ansehen" onClick={() => setBig(true)}>⤢</button>
            )}
          </div>
        )}
        {phase === 'live' && control && !demo && <div className="screen-badge">Du steuerst gerade</div>}
        {control && touch && (
          <input
            ref={keyInput}
            className="screen-keys"
            aria-label="Tastatur für den Bildschirm"
            autoComplete="off"
            autoCorrect="off"
            autoCapitalize="off"
            spellCheck={false}
            onInput={onKeyInput}
            onKeyDown={onKeyDown}
          />
        )}
      </div>
      {!inline && <span className="muted screen-caption">Bildschirm von {bot.name}</span>}
    </div>
  )
}
