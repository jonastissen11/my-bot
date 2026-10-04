import { useEffect, useState } from 'react'

async function post(path: string, body: unknown) {
  return fetch(`/api${path}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
}

/**
 * Der Server verlangt einen geheimen Schlüssel (data/token), damit die Bots im Arbeitsrechner die API nicht benutzen können.
 * `start.bat` öffnet die App mit ?key=…; der Schlüssel wird dann als Cookie gespeichert und aus der Adresse entfernt.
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

  const login = async (key: string): Promise<boolean> => {
    const res = await post('/login', { key }).catch(() => null)
    if (!res?.ok) return false
    setState('ok')
    return true
  }
  return { state, login }
}

export function LoginScreen({ onLogin }: { onLogin: (key: string) => Promise<boolean> }) {
  const [key, setKey] = useState('')
  const [error, setError] = useState('')
  const submit = async () => {
    setError('')
    if (!(await onLogin(key.trim()))) setError('Der Schlüssel stimmt nicht.')
  }
  return (
    <div className="empty login">
      <h2>Anmeldung nötig</h2>
      <p>Starte My Bot am besten mit <code>start.bat</code>, das meldet dich automatisch an.</p>
      <p className="muted">Oder füge den Schlüssel aus der Datei <code>data\token</code> ein:</p>
      <div className="login-box">
        <input type="password" value={key} onChange={(e) => setKey(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && submit()} placeholder="Schlüssel" autoFocus />
        <button className="pill-btn on" onClick={submit} disabled={!key.trim()}>Anmelden</button>
      </div>
      {error && <div className="banner">{error}</div>}
    </div>
  )
}
