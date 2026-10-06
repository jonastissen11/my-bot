import { useEffect, useState, type ReactNode } from 'react'
import { api, type Bot, type ConnectedApps, type ProviderInfo, type ProviderStatus } from './api'
import { Avatar } from './Avatar'
import { BotForm } from './BotForm'
import { LOGIN_COMMANDS } from './ComputerTab'

export function Modal(props: { title: string; onClose: () => void; children: ReactNode }) {
  return (
    <div className="overlay" onMouseDown={(e) => e.target === e.currentTarget && props.onClose()}>
      <div className="dialog" role="dialog" aria-label={props.title}>
        <h2>{props.title}</h2>
        {props.children}
      </div>
    </div>
  )
}

export function NewBotDialog(props: { providers: ProviderInfo[]; onClose: () => void; onCreated: (chatId: string) => void }) {
  return (
    <Modal title="Neuer Teammate" onClose={props.onClose}>
      <BotForm
        bot={null}
        providers={props.providers}
        onCancel={props.onClose}
        onSaved={(bot) => bot.chatId && props.onCreated(bot.chatId)}
      />
    </Modal>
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

export function SettingsDialog(props: { onClose: () => void }) {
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
      <NotificationRow />
      <PairRow />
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

export function ConnectionsDialog(props: { providers: ProviderInfo[]; status: ProviderStatus | null; onClose: () => void }) {
  const inComputer = props.status?.mode === 'computer'
  const [apps, setApps] = useState<ConnectedApps | null>(null)
  useEffect(() => {
    api.apps().then(setApps).catch(() => setApps({}))
  }, [])
  const loginHint: Record<string, string> = inComputer ? LOGIN_COMMANDS : { claude: 'claude auth login', codex: 'codex login' }
  return (
    <Modal title="Apps verbinden" onClose={props.onClose}>
      <p className="muted">
        {inComputer
          ? 'Deine KI-Abos laufen über die offiziellen Programme im Arbeitsrechner (Docker). Jeder Login dort ist getrennt von deinem PC.'
          : 'Der Arbeitsrechner läuft nicht: Die Bots antworten nur mit Text, über die Programme auf diesem PC.'}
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
              {p.id === 'claude' && (
                <span className="app-chips">
                  {!apps && <span className="muted">Apps werden geprüft …</span>}
                  {apps?.claude?.map((a) => (
                    <span key={a.name} className={`app-chip ${a.ok ? 'ok' : 'bad'}`} title={a.detail}>
                      {a.ok ? '✓' : '!'} {a.name}
                    </span>
                  ))}
                  {apps && !apps.claude?.length && <span className="muted">Noch keine Apps verbunden</span>}
                </span>
              )}
            </div>
          </div>
        )
      })}
      <p className="muted">
        Apps wie Gmail, Google Kalender, Google Drive und Notion verbindest du einmal in deinem Claude-Konto unter{' '}
        <a href="https://claude.ai/settings/connectors" target="_blank" rel="noreferrer">claude.ai → Einstellungen → Connectors</a>. Sie stehen dann
        allen Bots mit Claude zur Verfügung.
      </p>
      <NotificationRow />
      <div className="actions">
        <span className="grow" />
        <button onClick={props.onClose}>Schließen</button>
      </div>
    </Modal>
  )
}
