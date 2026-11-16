import { useEffect, useState } from 'react'

async function post(path: string, body: unknown) {
  return fetch(`/api${path}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
}

export type Credentials = { key: string } | { code: string }

/**
 * Der Server verlangt einen geheimen Schlüssel (data/token), damit die Bots im Arbeitsrechner die API nicht benutzen können.
 * `start.bat` öffnet die App mit ?key=…; der Schlüssel wird dann als Cookie gespeichert und aus der Adresse entfernt.
 * Neue Geräte (Handy) melden sich mit einem 6-stelligen Kopplungs-Code an, den ein angemeldetes Gerät erzeugt.
 */
export function useAuth() {
  const [state, setState] = useState<'checking' | 'ok' | 'needed'>('checking')

  useEffect(() => {
    ;(async () => {
      const url = new URL(location.href)
      const key = url.searchParams.get('key')
      if (key) {
        await post('/login', { key }).catch(() => {})
        url.searchParams.delete('key')
        history.replaceState(null, '', url.pathname + url.search + url.hash)
      }
      const res = await fetch('/api/session').catch(() => null)
      setState(res?.ok ? 'ok' : 'needed')
    })()
  }, [])

  /** Gibt null bei Erfolg zurück, sonst die Fehlermeldung des Servers. */
  const login = async (credentials: Credentials): Promise<string | null> => {
    const res = await post('/login', credentials).catch(() => null)
    if (!res) return 'Der Server ist nicht erreichbar.'
    if (!res.ok) return ((await res.json().catch(() => null)) as { error?: string } | null)?.error ?? 'Anmeldung fehlgeschlagen.'
    setState('ok')
    return null
  }
  return { state, login }
}

/** Ist auf dem Server die Anmeldung mit Google eingerichtet? */
function useGoogleEnabled() {
  const [enabled, setEnabled] = useState(false)
  useEffect(() => {
    fetch('/api/login/google/status')
      .then((r) => r.json())
      .then((j: { enabled?: boolean }) => setEnabled(!!j.enabled))
      .catch(() => {})
  }, [])
  return enabled
}

export function LoginScreen({ onLogin }: { onLogin: (credentials: Credentials) => Promise<string | null> }) {
  const [code, setCode] = useState('')
  const [key, setKey] = useState('')
  const [useKey, setUseKey] = useState(false)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const google = useGoogleEnabled()
  const desktop = !!window.mybotDesktop

  // Im Browser geht es direkt zu Google und zurück. Die Desktop- und die iPhone-App können Google nicht im eigenen Fenster zeigen: Sie öffnen den
  // normalen Browser, der nach der Anmeldung einen 6-stelligen Code anzeigt, den man hier eingibt.
  const loginWithGoogle = () => {
    if (desktop) window.open('/api/login/google?mode=code', '_blank')
    else location.href = '/api/login/google'
  }

  const submit = async (credentials: Credentials) => {
    setError('')
    setBusy(true)
    const message = await onLogin(credentials)
    setBusy(false)
    if (message) setError(message)
  }
  const onCode = (value: string) => {
    const digits = value.replace(/\D/g, '').slice(0, 6)
    setCode(digits)
    if (digits.length === 6) void submit({ code: digits })
  }

  return (
    <div className="empty login">
      <img className="login-logo" src="/icon-192.png" alt="" width={72} height={72} />
      <h2>Willkommen bei My Bot</h2>
      {google && !useKey && (
        <>
          <button className="pill-btn on" onClick={loginWithGoogle}>Mit Google anmelden</button>
          <p className="muted">{desktop ? 'Öffnet deinen Browser. Danach gibst du den angezeigten Code unten ein.' : 'oder mit Kopplungs-Code:'}</p>
        </>
      )}
      {useKey ? (
        <>
          <p className="muted">Füge den Schlüssel aus der Datei <code>data/token</code> ein:</p>
          <div className="login-box">
            <input type="password" value={key} onChange={(e) => setKey(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && key.trim() && submit({ key: key.trim() })} placeholder="Schlüssel" autoFocus />
            <button className="pill-btn on" onClick={() => submit({ key: key.trim() })} disabled={!key.trim() || busy}>Anmelden</button>
          </div>
        </>
      ) : (
        <>
          <p>{google ? 'Alternativ: ' : ''}Öffne auf einem angemeldeten Gerät <strong>Einstellungen → Gerät koppeln</strong> und gib den 6-stelligen Code hier ein.</p>
          <div className="login-box">
            <input
              className="code-input"
              value={code}
              onChange={(e) => onCode(e.target.value)}
              inputMode="numeric"
              autoComplete="one-time-code"
              placeholder="······"
              maxLength={7}
              autoFocus
              disabled={busy}
            />
          </div>
        </>
      )}
      {error && <div className="banner">{error}</div>}
      <button className="link-btn" onClick={() => { setUseKey(!useKey); setError('') }}>
        {useKey ? 'Lieber mit Kopplungs-Code anmelden' : 'Stattdessen mit Schlüssel anmelden'}
      </button>
    </div>
  )
}
