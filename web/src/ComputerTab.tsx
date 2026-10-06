import { useEffect, useRef, useState } from 'react'
import type RFB from '@novnc/novnc'
import { api, type Activity, type Bot, type ComputerStatus } from './api'

export const LOGIN_COMMANDS: Record<string, string> = {
  claude: 'docker exec -it mybot-computer claude auth login',
  codex: 'docker exec -it mybot-computer codex login --device-auth',
  google: 'docker exec -it mybot-computer agy',
}

/** Der Reiter „Computer“: der Bildschirm des Bots (live, zum Übernehmen) und seine letzte Aktivität. */
export function ComputerTab({ bot, revision }: { bot: Bot; revision: number }) {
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
        <button className="link restart" onClick={() => api.restartComputer().then(refresh).catch((e) => setError(e.message))}>
          Arbeitsrechner neu starten
        </button>
      )}
      {error && <div className="banner">{error}</div>}
      <ActivityLog botId={bot.id} revision={revision} />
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
      {!status.busy && <span className="muted">Neu: Spracherkennung fürs Diktieren. Das Aktualisieren dauert einige Minuten und braucht rund 5 GB freien Speicher.</span>}
      {status.busy && <pre className="build-log">{status.log.slice(-6).join('\n')}</pre>}
      {(status.error || error) && <div className="banner">{status.error || error}</div>}
      {!status.busy && <button className="pill-btn on" onClick={update}>Aktualisieren</button>}
    </div>
  )
}

/**
 * Der Bildschirm eines Bots (noVNC über die geschützte Brücke des Servers). Standardmäßig nur zum Zuschauen;
 * „Übernehmen“ schaltet Maus und Tastatur frei, zum Beispiel für Anmeldungen, Codes oder CAPTCHAs.
 */
function ScreenView({ bot }: { bot: Bot }) {
  const host = useRef<HTMLDivElement>(null)
  const frame = useRef<HTMLDivElement>(null)
  const rfbRef = useRef<InstanceType<typeof RFB> | null>(null)
  const [phase, setPhase] = useState<'starting' | 'live' | 'error'>('starting')
  const [error, setError] = useState('')
  const [control, setControl] = useState(false)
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

  return (
    <div className="screen-wrap">
      <div ref={frame} className={`screen-frame ${control ? 'control' : ''}`}>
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
        {phase === 'live' && (
          <div className="screen-toolbar">
            <button className={`pill-btn ${control ? '' : 'on'}`} onClick={() => setControl((c) => !c)}>
              {control ? 'Zurückgeben' : 'Übernehmen'}
            </button>
            <button className="pill-btn" title="Vollbild" onClick={() => frame.current?.requestFullscreen?.()}>⛶</button>
          </div>
        )}
        {phase === 'live' && control && <div className="screen-badge">Du steuerst gerade</div>}
      </div>
      <span className="muted screen-caption">Bildschirm von {bot.name}</span>
    </div>
  )
}

const ICON: Record<string, string> = { command: '>_', edit: '✎', read: '▤', search: '⌕', web: '◍', tool: '⚙' }

export function ActivityLog({ botId, revision }: { botId: string; revision: number }) {
  const [items, setItems] = useState<Activity[] | null>(null)
  useEffect(() => {
    api.activity(botId).then(setItems).catch(() => setItems([]))
  }, [botId, revision])

  if (!items) return null
  return (
    <div className="activity">
      <h4>Letzte Aktivität</h4>
      {items.length === 0 ? (
        <p className="muted">Noch keine Arbeitsschritte.</p>
      ) : (
        items.slice(0, 20).map((a, i) => (
          <div key={`${a.id}-${i}`} className={`activity-row ${a.status}`}>
            <span className="step-icon">{ICON[a.kind] ?? '•'}</span>
            <span className={`step-title ${a.kind === 'command' ? 'mono' : ''}`} title={a.title}>{a.title}</span>
          </div>
        ))
      )}
    </div>
  )
}
