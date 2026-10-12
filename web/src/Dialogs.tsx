import { useEffect, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { currentTheme, setTheme, type Theme } from './theme'
import { api, type Bot, type ProviderInfo, type ProviderStatus, type Settings, type TelegramStatus, type UpdateStatus } from './api'
import { Avatar } from './Avatar'
import { LOGIN_COMMANDS } from './ComputerTab'
import { UsageSection } from './Usage'
import { inIosApp, postToApp, requestPush } from './iosApp'

export function Modal(props: { title: string; onClose: () => void; children: ReactNode }) {
  // direkt in <body>, damit kein Elternteil den Dialog abschneidet (z. B. die ausgeblendeten Ränder im rechten Panel)
  return createPortal(
    <div className="overlay" onMouseDown={(e) => e.target === e.currentTarget && props.onClose()}>
      <div className="dialog" role="dialog" aria-label={props.title}>
        <h2>{props.title}</h2>
        {props.children}
      </div>
    </div>,
    document.body,
  )
}

export function GroupDialog(props: { bots: Bot[]; onClose: () => void; onCreate: (botIds: string[], title: string) => void }) {
  const [selected, setSelected] = useState<string[]>([])
  const [title, setTitle] = useState('')
  const toggle = (id: string) => setSelected((s) => (s.includes(id) ? s.filter((x) => x !== id) : [...s, id]))

  return (
    <Modal title="Neue Gruppe" onClose={props.onClose}>
      <label className="field">
        Name (optional)
        <input value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Leer = Namen der Teammates" />
      </label>
      <p className="muted">Wähle mindestens zwei Teammates. Mit @Name sprichst du einen gezielt an, und sie können sich gegenseitig ansprechen.</p>
      <div className="pick-list">
        {props.bots.map((b) => (
          <label key={b.id} className="check">
            <input type="checkbox" checked={selected.includes(b.id)} onChange={() => toggle(b.id)} />
            <Avatar bot={b} size={32} />
            <strong>{b.name}</strong>
            <span className="muted">{b.role || b.provider}</span>
          </label>
        ))}
      </div>
      <div className="actions">
        <span className="grow" />
        <button className="secondary" onClick={props.onClose}>Abbrechen</button>
        <button disabled={selected.length < 2} onClick={() => props.onCreate(selected, title)}>Gruppe erstellen</button>
      </div>
    </Modal>
  )
}

/** Kleiner Dialog mit einem Textfeld (Bereich anlegen, umbenennen). */
export function PromptDialog(props: {
  title: string
  label: string
  initial?: string
  confirm: string
  onClose: () => void
  onSubmit: (value: string) => void
}) {
  const [value, setValue] = useState(props.initial ?? '')
  const submit = () => value.trim() && props.onSubmit(value.trim())
  return (
    <Modal title={props.title} onClose={props.onClose}>
      <label className="field">
        {props.label}
        <input value={value} autoFocus onChange={(e) => setValue(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && submit()} />
      </label>
      <div className="actions">
        <span className="grow" />
        <button className="secondary" onClick={props.onClose}>Abbrechen</button>
        <button disabled={!value.trim()} onClick={submit}>{props.confirm}</button>
      </div>
    </Modal>
  )
}

export function SettingsDialog(props: { providers: ProviderInfo[]; status: ProviderStatus | null; onClose: () => void }) {
  const [name, setName] = useState('')
  const [loaded, setLoaded] = useState(false)
  const [error, setError] = useState('')
  useEffect(() => {
    api.settings().then((s) => {
      setName(s.userName)
      setLoaded(true)
    }).catch((e) => setError(e.message))
  }, [])
  const save = async () => {
    try {
      await api.saveSettings({ userName: name })
      props.onClose()
    } catch (e) {
      setError((e as Error).message)
    }
  }
  return (
    <Modal title="Einstellungen" onClose={props.onClose}>
      <label className="field">
        Dein Name
        <input value={name} disabled={!loaded} onChange={(e) => setName(e.target.value)} maxLength={40} />
      </label>
      <p className="muted">So sprechen dich deine Teammates an.</p>
      <ThemeRow />
      <PrimaryBotRow />
      <TelegramRow />
      <UsageSection />
      <UpdatesRow />
      {inIosApp ? <IosAppRows /> : <NotificationRow />}
      <PairRow />
      <ProvidersSection providers={props.providers} status={props.status} />
      <p className="muted">Deine Daten (Chats, Gedächtnis, Dateien) liegen im Ordner <code>data</code> neben der App.</p>
      {error && <div className="banner">{error}</div>}
      <div className="actions">
        <span className="grow" />
        <button className="secondary" onClick={props.onClose}>Abbrechen</button>
        <button disabled={!name.trim()} onClick={save}>Speichern</button>
      </div>
    </Modal>
  )
}

/** Hauptbot (Stern) und wie oft er mitdenkt; gilt sofort. */
function PrimaryBotRow() {
  const [settings, setSettings] = useState<Settings | null>(null)
  const [bots, setBots] = useState<Bot[]>([])
  const [note, setNote] = useState('')
  useEffect(() => {
    api.settings().then(setSettings).catch(() => {})
    api.bots().then(setBots).catch(() => {})
  }, [])
  if (!settings) return null
  const save = (patch: Partial<Settings>) => api.saveSettings(patch).then(setSettings).catch((e: Error) => setNote(e.message))
  const tryNow = () =>
    api
      .runProactive()
      .then((r) => setNote(r.started ? 'Läuft. Meldet sich nur, wenn es etwas gibt.' : 'Der Hauptbot arbeitet gerade, versuch es gleich noch einmal.'))
      .catch((e: Error) => setNote(e.message))
  return (
    <>
      <h3 className="dialog-section">Hauptbot</h3>
      <p className="muted">Deine erste Anlaufstelle (★). Er denkt mit: Schaut regelmäßig nach neuen Mails, Terminen und Ergebnissen der Teammates und meldet sich, wenn er dir etwas abnehmen kann.</p>
      <div className="two">
        <label className="field">
          Hauptbot
          <select value={settings.primaryBotId ?? ''} onChange={(e) => save({ primaryBotId: e.target.value || null })}>
            <option value="">Keiner</option>
            {bots.map((b) => (
              <option key={b.id} value={b.id}>{b.name}</option>
            ))}
          </select>
        </label>
        <label className="field">
          Mitdenken
          <select value={settings.proactiveMinutes} disabled={!settings.primaryBotId} onChange={(e) => save({ proactiveMinutes: Number(e.target.value) })}>
            <option value={0}>Aus</option>
            <option value={60}>Jede Stunde</option>
            <option value={120}>Alle 2 Stunden</option>
            <option value={240}>Alle 4 Stunden</option>
          </select>
        </label>
      </div>
      {settings.primaryBotId && settings.proactiveMinutes > 0 && (
        <div className="row">
          <span className="muted grow">Zwischen 7 und 22 Uhr.</span>
          <button className="pill-btn" onClick={tryNow}>Jetzt mitdenken</button>
        </div>
      )}
      {note && <p className="muted">{note}</p>}
    </>
  )
}

/** Dem Hauptbot aus Telegram schreiben: Schlüssel von BotFather eintragen, dann das eigene Konto über den Link verbinden. */
function TelegramRow() {
  const [status, setStatus] = useState<TelegramStatus | null>(null)
  const [token, setToken] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  useEffect(() => {
    api.telegram().then(setStatus).catch(() => {})
  }, [])
  // Solange auf das Verbinden in Telegram gewartet wird, alle paar Sekunden nachsehen
  const waiting = !!status?.connected && !status.linked
  useEffect(() => {
    if (!waiting) return
    const timer = setInterval(() => api.telegram().then(setStatus).catch(() => {}), 3000)
    return () => clearInterval(timer)
  }, [waiting])
  if (!status) return null
  const act = (fn: () => Promise<TelegramStatus>) => {
    setBusy(true)
    setError('')
    fn()
      .then((s) => {
        setStatus(s)
        setToken('')
      })
      .catch((e: Error) => setError(e.message))
      .finally(() => setBusy(false))
  }
  const disconnect = () => {
    if (confirm('Telegram trennen? Danach musst du den Schlüssel neu eintragen.')) act(api.disconnectTelegram)
  }
  return (
    <>
      <h3 className="dialog-section">Telegram</h3>
      {!status.connected && (
        <>
          <p className="muted">
            Schreib deinem Hauptbot aus Telegram. So geht's: Öffne in Telegram den Kontakt <strong>@BotFather</strong>, schicke <code>/newbot</code> und wähle einen Namen. BotFather antwortet mit einem Schlüssel (sieht aus wie <code>123456789:ABC…</code>). Den hier einfügen:
          </p>
          <div className="row">
            <input className="grow" value={token} placeholder="Schlüssel von BotFather" autoComplete="off" spellCheck={false} onChange={(e) => setToken(e.target.value)} />
            <button className="pill-btn on" disabled={busy || !token.trim()} onClick={() => act(() => api.connectTelegram(token))}>
              {busy ? 'Prüfe…' : 'Verbinden'}
            </button>
          </div>
        </>
      )}
      {waiting && (
        <div className="connection">
          <span className="dot" />
          <div className="conv-text">
            <strong>Fast fertig: @{status.botName}</strong>
            <span className="muted">Öffne den Link auf dem Handy mit Telegram und tippe dort auf „Starten“. Nur dein Konto kann sich so verbinden.</span>
            <div className="row" style={{ marginTop: 6 }}>
              {status.link && (
                <a className="pill-btn on" style={{ textDecoration: 'none' }} href={status.link} target="_blank" rel="noreferrer">In Telegram öffnen</a>
              )}
              <button className="pill-btn" onClick={disconnect}>Abbrechen</button>
            </div>
          </div>
        </div>
      )}
      {status.connected && status.linked && (
        <div className="connection">
          <span className={`dot ${status.error ? '' : 'ok'}`} />
          <div className="conv-text">
            <strong>Verbunden{status.user ? ` mit ${status.user}` : ''} über @{status.botName}</strong>
            <span className="muted">Was du dort schreibst, geht an deinen Hauptbot; seine Antworten kommen in Telegram zurück und stehen auch hier im Chat.</span>
            <label className="check" style={{ marginTop: 6 }}>
              <input type="checkbox" checked={status.notify} onChange={(e) => act(() => api.setTelegramNotify(e.target.checked))} />
              <span>Meldungen des Hauptbots (Mitdenken, Routinen, Ergebnisse) auch per Telegram</span>
            </label>
            <button className="pill-btn" style={{ alignSelf: 'flex-start', marginTop: 6 }} onClick={disconnect}>Trennen</button>
          </div>
        </div>
      )}
      {status.error && <p className="muted">{status.error}</p>}
      {error && <p className="muted">{error}</p>}
    </>
  )
}

/** „claude-haiku-5-5“ → „Claude Haiku 5.5“ */
const modelName = (id: string) => id.replace(/^claude-([a-z]+)-(\d+)-(\d+)$/, (_, f: string, a: string, b: string) => `Claude ${f[0].toUpperCase()}${f.slice(1)} ${a}.${b}`)

/** Versionen von Claude Code, Codex und Browser-Werkzeug im Arbeitsrechner; nachts automatisch aktualisiert. */
function UpdatesRow() {
  const [status, setStatus] = useState<UpdateStatus | null>(null)
  const [error, setError] = useState('')
  const load = () => api.updates().then(setStatus).catch((e: Error) => setError(e.message))
  useEffect(() => {
    load()
  }, [])
  // Während ein Update läuft, alle paar Sekunden nachsehen
  useEffect(() => {
    if (!status?.running) return
    const timer = setInterval(load, 3000)
    return () => clearInterval(timer)
  }, [status?.running])
  if (!status && !error) return null
  const outdated = status?.packages.filter((p) => p.latest && p.installed !== p.latest) ?? []
  const last = status?.last
  const when = (t: number) => new Date(t).toLocaleString('de-DE', { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })
  const start = () => {
    setError('')
    api.runUpdates().then(() => setStatus((s) => (s ? { ...s, running: true } : s))).catch((e: Error) => setError(e.message))
  }
  return (
    <>
      <h3 className="dialog-section">KI-Programme</h3>
      <p className="muted">My Bot aktualisiert Claude Code und Codex jede Nacht selbst, wenn gerade kein Bot arbeitet, und nimmt neue Claude-Modelle in die Auswahl auf.</p>
      {status && status.packages.length > 0 && (
        <ul className="update-list">
          {status.packages.map((p) => (
            <li key={p.npm}>
              <span>{p.label}</span>
              <span className="muted">
                {p.installed ?? '–'}
                {p.latest && p.latest !== p.installed ? ` → ${p.latest} verfügbar` : ' ✓'}
              </span>
            </li>
          ))}
        </ul>
      )}
      <div className="row">
        <span className="muted grow">
          {status?.running
            ? 'Wird aktualisiert …'
            : last
              ? last.error
                ? `Zuletzt fehlgeschlagen (${when(last.at)}): ${last.error}`
                : `Zuletzt geprüft: ${when(last.at)}${last.changes.length ? ` · ${last.changes.map((c) => `${c.label} → ${c.to}`).join(', ')}` : ''}${last.newModels.length ? ` · neue Modelle: ${last.newModels.map(modelName).join(', ')}` : ''}`
              : 'Noch nicht geprüft.'}
        </span>
        {!status?.running && outdated.length > 0 && <button className="pill-btn" onClick={start}>Jetzt aktualisieren</button>}
      </div>
      {error && <p className="muted">{error}</p>}
    </>
  )
}

/** Aussehen umschalten (gilt sofort und nur auf diesem Gerät). */
function ThemeRow() {
  const [theme, setThemeState] = useState<Theme>(currentTheme())
  const choose = (t: Theme) => {
    setTheme(t)
    setThemeState(t)
  }
  return (
    <div className="field">
      Aussehen
      <div className="segmented">
        <button className={theme === 'standard' ? 'on' : ''} onClick={() => choose('standard')}>Standard</button>
        <button className={theme === 'apple' ? 'on' : ''} onClick={() => choose('apple')}>Apple (iMessage)</button>
      </div>
      <span className="muted">Gilt nur auf diesem Gerät.</span>
    </div>
  )
}

/** Erzeugt einen Code, mit dem sich ein neues Gerät (z. B. das Handy) anmelden kann. */
function PairRow() {
  const [pairing, setPairing] = useState<{ code: string; expiresAt: number } | null>(null)
  const [error, setError] = useState('')
  const [left, setLeft] = useState(0)
  useEffect(() => {
    if (!pairing) return
    const tick = () => {
      const seconds = Math.max(0, Math.round((pairing.expiresAt - Date.now()) / 1000))
      setLeft(seconds)
      if (seconds === 0) setPairing(null)
    }
    tick()
    const timer = setInterval(tick, 1000)
    return () => clearInterval(timer)
  }, [pairing])
  const create = () => api.pair().then(setPairing).catch((e) => setError(e.message))
  return (
    <div className="connection">
      <span className={`dot ${pairing ? 'ok' : ''}`} />
      <div className="conv-text">
        <strong>Gerät koppeln</strong>
        <span className="muted">Melde dein Handy oder einen anderen Rechner an, ohne den langen Schlüssel abzutippen.</span>
        {pairing ? (
          <>
            <div className="pair-code">{pairing.code.slice(0, 3)} {pairing.code.slice(3)}</div>
            <span className="muted">Gilt noch {Math.floor(left / 60)}:{String(left % 60).padStart(2, '0')} Minuten und nur einmal.</span>
          </>
        ) : (
          <button className="pill-btn on" style={{ alignSelf: 'flex-start', marginTop: 6 }} onClick={create}>Code erzeugen</button>
        )}
        {error && <span className="muted">{error}</span>}
      </div>
    </div>
  )
}

const urlBase64ToBytes = (value: string): Uint8Array<ArrayBuffer> => {
  const raw = atob((value + '='.repeat((4 - (value.length % 4)) % 4)).replace(/-/g, '+').replace(/_/g, '/'))
  return Uint8Array.from(raw, (c) => c.charCodeAt(0))
}

const isIos = /iPhone|iPad|iPod/.test(navigator.userAgent)
const isStandalone = window.matchMedia('(display-mode: standalone)').matches || (navigator as { standalone?: boolean }).standalone === true

/** Hinweise: im Browser als Benachrichtigung, in der installierten Web-App zusätzlich per Push bei geschlossener App. */
function NotificationRow() {
  const supported = typeof Notification !== 'undefined'
  const pushSupported = 'serviceWorker' in navigator && 'PushManager' in window
  const [permission, setPermission] = useState<NotificationPermission>(supported ? Notification.permission : 'denied')
  const [pushOn, setPushOn] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => {
    if (!pushSupported) return
    navigator.serviceWorker.ready
      .then((reg) => reg.pushManager.getSubscription())
      .then((sub) => sub && api.pushStatus(sub.endpoint).then((s) => setPushOn(s.subscribed)))
      .catch(() => {})
  }, [pushSupported])

  const enablePush = async () => {
    setError('')
    try {
      const result = await Notification.requestPermission()
      setPermission(result)
      if (result !== 'granted') return
      const reg = await navigator.serviceWorker.ready
      const { key } = await api.pushKey()
      const sub = (await reg.pushManager.getSubscription()) ?? (await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: urlBase64ToBytes(key) }))
      await api.pushSubscribe(sub.toJSON())
      setPushOn(true)
    } catch (e) {
      setError((e as Error).message)
    }
  }
  const disablePush = async () => {
    const sub = await (await navigator.serviceWorker.ready).pushManager.getSubscription()
    if (sub) {
      await api.pushUnsubscribe(sub.endpoint).catch(() => {})
      await sub.unsubscribe().catch(() => {})
    }
    setPushOn(false)
  }

  // iPhone: Push gibt es erst, wenn die Seite zum Home-Bildschirm hinzugefügt und von dort geöffnet wurde.
  const needsInstall = isIos && !isStandalone
  const body = needsInstall
    ? 'Auf dem iPhone: In Safari auf Teilen → „Zum Home-Bildschirm“ tippen und My Bot von dort öffnen. Dann lassen sich Hinweise aktivieren.'
    : !pushSupported && !supported
      ? 'Dieser Browser unterstützt keine Benachrichtigungen.'
      : pushOn
        ? 'Aktiv, auch wenn die App geschlossen ist.'
        : permission === 'denied'
          ? 'Im Browser blockiert. Erlaube Benachrichtigungen in den Einstellungen des Geräts oder der Website.'
          : 'Wenn ein Teammate fertig ist oder eine Freigabe braucht, während du woanders bist.'

  return (
    <div className="connection">
      <span className={`dot ${pushOn || permission === 'granted' ? 'ok' : ''}`} />
      <div className="conv-text">
        <strong>Benachrichtigungen</strong>
        <span className="muted">{body}</span>
        {!needsInstall && pushSupported && permission !== 'denied' && (
          <button className="pill-btn on" style={{ alignSelf: 'flex-start', marginTop: 6 }} onClick={pushOn ? disablePush : enablePush}>
            {pushOn ? 'Ausschalten' : 'Aktivieren'}
          </button>
        )}
        {!needsInstall && !pushSupported && supported && permission === 'default' && (
          <button className="pill-btn on" style={{ alignSelf: 'flex-start', marginTop: 6 }} onClick={() => Notification.requestPermission().then(setPermission)}>
            Aktivieren
          </button>
        )}
        {error && <span className="muted">{error}</span>}
      </div>
    </div>
  )
}

/** In der iPhone-App: Hinweise über Apple Push statt Web Push, dazu die Adresse des Servers. */
function IosAppRows() {
  const push = window.mybotIos?.push
  const [state, setState] = useState<{ configured: boolean; registered: boolean } | null>(null)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  const available = !!window.mybotIos?.pushAvailable

  useEffect(() => {
    if (available) api.apnsStatus(push?.token ?? '').then(setState).catch(() => {})
  }, [available, push?.token])

  const enable = async () => {
    setError('')
    setBusy(true)
    const result = await requestPush()
    setBusy(false)
    if (result.type === 'push-denied') setError('Hinweise sind für My Bot ausgeschaltet. Erlaube sie in den iPhone-Einstellungen unter Mitteilungen → My Bot.')
    else if (result.type === 'push-error') setError(result.message)
    else if (result.type === 'push-token') {
      try {
        const { configured } = await api.apnsRegister(result.token, result.environment)
        setState({ configured, registered: true })
      } catch (e) {
        setError((e as Error).message)
      }
    }
  }

  const on = !!state?.registered
  const body = !available
    ? 'Diese iPhone-App kann keine Hinweise empfangen (das erlaubt Apple nur mit bezahltem Entwicklerkonto). Hinweise bekommst du weiter über die Web-App: in Safari öffnen, Teilen → „Zum Home-Bildschirm“ und dort unter Einstellungen aktivieren.'
    : !state
      ? 'Wird geprüft …'
      : on && state.configured
        ? 'Aktiv, auch wenn die App geschlossen ist.'
        : on
          ? 'Dieses iPhone ist angemeldet. Der Server hat aber noch keinen Apple-Schlüssel, deshalb kommen noch keine Hinweise an (siehe docs/ios.md).'
          : 'Wenn ein Teammate fertig ist oder eine Freigabe braucht, während du woanders bist.'

  return (
    <>
      <div className="connection">
        <span className={`dot ${on && state?.configured ? 'ok' : ''}`} />
        <div className="conv-text">
          <strong>Benachrichtigungen</strong>
          <span className="muted">{body}</span>
          {state && !on && (
            <button className="pill-btn on" style={{ alignSelf: 'flex-start', marginTop: 6 }} disabled={busy} onClick={enable}>
              Aktivieren
            </button>
          )}
          {error && <span className="muted">{error}</span>}
        </div>
      </div>
      <div className="connection">
        <span className="dot ok" />
        <div className="conv-text">
          <strong>Server</strong>
          <span className="muted">{location.host}</span>
          <button className="pill-btn" style={{ alignSelf: 'flex-start', marginTop: 6 }} onClick={() => postToApp({ type: 'change-server' })}>
            Adresse ändern
          </button>
        </div>
      </div>
    </>
  )
}

/** Status der KI-Abos (Claude, ChatGPT, Google) im Arbeitsrechner, mit dem Anmeldebefehl, falls einer fehlt. */
function ProvidersSection(props: { providers: ProviderInfo[]; status: ProviderStatus | null }) {
  const inComputer = props.status?.mode === 'computer'
  const loginHint: Record<string, string> = inComputer ? LOGIN_COMMANDS : { claude: 'claude auth login', codex: 'codex login' }
  return (
    <>
      <h3 className="dialog-section">KI-Abos</h3>
      <p className="muted">
        {inComputer
          ? 'Deine KI-Abos laufen über die offiziellen Programme im Arbeitsrechner (Docker). Jeder Login dort ist getrennt von deinem PC.'
          : 'Der Arbeitsrechner läuft nicht: Die Bots antworten nur mit Text, über die Programme auf diesem Rechner.'}
      </p>
      {props.providers.map((p) => {
        const s = props.status?.providers[p.id]
        return (
          <div key={p.id} className="connection">
            <span className={`dot ${s ? (s.ok ? 'ok' : 'bad') : ''}`} />
            <div className="conv-text">
              <strong>{p.label}</strong>
              <span className="muted">{s ? s.detail : 'wird geprüft …'}</span>
              {s && !s.ok && loginHint[p.id] && <code>{loginHint[p.id]}</code>}
            </div>
          </div>
        )
      })}
    </>
  )
}
