import { useEffect, useRef, useState } from 'react'
import { Icon } from './icons'
import { createPortal } from 'react-dom'
import { api, type Bot, type LoginField, type LoginRequest } from './api'
import { ScreenView } from './ComputerTab'

// Sicheres Formular wie bei Grok Bot: Der Bot bittet um eine Anmeldung in seinem Browser. Die Karte im Chat öffnet ein Formular
// mit den Feldern der echten Seite; die Eingaben gehen direkt dorthin und werden abgeschickt, der Bot sieht sie nicht.

function SiteIcon({ icon, host, size = 40 }: { icon?: string; host: string; size?: number }) {
  return (
    <span className="login-icon" style={{ width: size, height: size }}>
      {icon ? <img src={icon} alt="" /> : <span>{(host.replace(/^www\./, '')[0] ?? '?').toUpperCase()}</span>}
    </span>
  )
}

const LockIcon = () => (
  <svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden>
    <rect x="5" y="11" width="14" height="10" rx="2" />
    <path d="M8 11V8a4 4 0 0 1 8 0v3" />
  </svg>
)

const EyeIcon = ({ off }: { off: boolean }) => (
  <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" aria-hidden>
    <path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12z" />
    <circle cx="12" cy="12" r="3" />
    {off && <path d="M3 3l18 18" />}
  </svg>
)

/** Karte im Chat: „Bei … anmelden · Sicheres Formular“ mit Knopf „Öffnen“; danach nur noch der Status. */
export function LoginCard({ messageId, login, bot }: { messageId: string; login: LoginRequest; bot?: Bot }) {
  const [open, setOpen] = useState(false)
  if (login.mode === 'screen') return <ScreenCard messageId={messageId} login={login} bot={bot} />
  const status = login.status === 'done' ? (login.vault ? `Aus dem Tresor eingetragen: ${login.vault}` : 'Daten eingetragen ✓') : login.status === 'dismissed' ? 'Nicht mehr aktuell' : 'Sicheres Formular'
  return (
    <div className={`login-card ${login.status}`}>
      <SiteIcon icon={login.icon} host={login.host || login.service} />
      <span className="login-card-text">
        <strong>Bei {login.service} anmelden</strong>
        <span className="muted">{status}</span>
      </span>
      {login.status === 'open' && (
        <button className="login-open" onClick={() => setOpen(true)}>Öffnen</button>
      )}
      {open && <LoginDialog messageId={messageId} login={login} onClose={() => setOpen(false)} />}
    </div>
  )
}

function LoginDialog({ messageId, login, onClose }: { messageId: string; login: LoginRequest; onClose: () => void }) {
  const [form, setForm] = useState<{ host: string; fields: LoginField[]; icon?: string; vault?: { id: string; title: string; username: string }[] } | null>(null)
  const [values, setValues] = useState<Record<string, string>>({})
  const [shown, setShown] = useState<Record<string, boolean>>({})
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const first = useRef<HTMLInputElement>(null)

  useEffect(() => {
    api.loginForm(messageId).then(setForm).catch((e: Error) => setError(e.message))
  }, [messageId])
  useEffect(() => {
    if (form) first.current?.focus()
  }, [form])
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && !busy && onClose()
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [busy, onClose])

  const filled = (f: LoginField) => (values[f.id] ?? '').length > 0
  // Pflichtfelder müssen ausgefüllt sein; markiert die Seite keine, dann alle
  const ready = !!form && form.fields.length > 0 && (form.fields.some((f) => f.required) ? form.fields.filter((f) => f.required).every(filled) : form.fields.every(filled))

  const submit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!form || !ready || busy) return
    setBusy(true)
    setError('')
    try {
      await api.login(messageId, { host: form.host, values })
      setValues({}) // nichts im Speicher der Seite liegen lassen
      onClose()
    } catch (err) {
      setError((err as Error).message)
      setBusy(false)
    }
  }

  /** Login aus dem Tresor eintragen lassen (das Passwort setzt der Server ein, es kommt nie hierher). */
  const useVault = async (vaultId: string) => {
    if (!form || busy) return
    setBusy(true)
    setError('')
    try {
      await api.login(messageId, { host: form.host, vaultId })
      onClose()
    } catch (err) {
      setError((err as Error).message)
      setBusy(false)
    }
  }

  const autocomplete = (f: LoginField) =>
    f.type === 'password' ? 'current-password' : f.type === 'email' || f.autocomplete === 'username' ? 'username' : f.autocomplete === 'one-time-code' ? 'one-time-code' : 'off'

  return createPortal(
    <div className="overlay login-layer" onClick={() => !busy && onClose()}>
      <form className="dialog login-dialog" onClick={(e) => e.stopPropagation()} onSubmit={submit} autoComplete="on">
        <div className="login-head">
          <SiteIcon icon={form?.icon ?? login.icon} host={form?.host || login.host || login.service} size={42} />
          <span className="login-card-text">
            <strong>Bei {login.service} anmelden</strong>
            <span className="muted">Sicheres Formular</span>
          </span>
          <button type="button" className="login-close" onClick={onClose} disabled={busy} aria-label="Schließen"><Icon name="close" size={16} /></button>
        </div>

        {!form && !error && <div className="login-state">Anmeldeseite wird geprüft…</div>}
        {form?.vault?.map((v) => (
          <button key={v.id} type="button" className="vault-use" disabled={busy} onClick={() => useVault(v.id)}>
            <LockIcon />
            <span className="grow">Aus dem Tresor: <strong>{v.title}</strong>{v.username && <span className="muted"> · {v.username}</span>}</span>
          </button>
        ))}
        {form?.fields.map((f, i) => (
          <label key={f.id} className="login-field">
            <span>{f.label}{f.required ? '*' : ''}</span>
            <span className="login-input">
              <input
                ref={i === 0 ? first : undefined}
                type={f.type === 'password' && !shown[f.id] ? 'password' : f.type === 'email' ? 'email' : f.type === 'tel' ? 'tel' : 'text'}
                name={f.type === 'password' ? 'password' : f.type === 'email' || f.autocomplete === 'username' ? 'username' : `feld-${f.id}`}
                autoComplete={autocomplete(f)}
                autoCapitalize="off"
                autoCorrect="off"
                spellCheck={false}
                value={values[f.id] ?? ''}
                onChange={(e) => setValues({ ...values, [f.id]: e.target.value })}
                disabled={busy}
              />
              {f.type === 'password' && (
                <button type="button" className="login-eye" onClick={() => setShown({ ...shown, [f.id]: !shown[f.id] })} aria-label={shown[f.id] ? 'Verbergen' : 'Anzeigen'}>
                  <EyeIcon off={!!shown[f.id]} />
                </button>
              )}
            </span>
          </label>
        ))}
        {form && (
          <p className="login-note">
            <LockIcon />
            <span>Wird deinem Bot nie angezeigt. Wird direkt auf <strong>{form.host}</strong> eingetragen.</span>
          </p>
        )}
        {error && <div className="banner">{error}</div>}
        <div className="login-actions">
          <button type="submit" className="login-submit" disabled={!ready || busy}>{busy ? 'Wird eingetragen…' : 'Weiter'}</button>
        </div>
      </form>
    </div>,
    document.body,
  )
}

/**
 * Bildschirm übernehmen, direkt im Chat (z. B. „Mit Google anmelden“, CAPTCHA): kleine Live-Ansicht des Bots,
 * „Übernehmen“ macht sie groß zum Selbsttippen, „Fertig“ gibt sie zurück und weckt den Bot.
 */
function ScreenCard({ messageId, login, bot }: { messageId: string; login: LoginRequest; bot?: Bot }) {
  const [error, setError] = useState('')
  const done = async () => {
    setError('')
    try {
      await api.login(messageId, { done: true })
    } catch (e) {
      setError((e as Error).message)
    }
  }
  const status = login.status === 'done' ? 'Erledigt ✓' : login.status === 'dismissed' ? 'Nicht mehr aktuell' : 'Übernimm kurz den Bildschirm, dann „Fertig“'
  return (
    <div className={`login-card screen-card ${login.status}`}>
      <div className="screen-card-head">
        <SiteIcon icon={login.icon} host={login.host || login.service} />
        <span className="login-card-text">
          <strong>{login.service}</strong>
          <span className="muted">{status}</span>
        </span>
      </div>
      {login.status === 'open' && bot && <ScreenView bot={bot} onDone={done} inline />}
      {error && <div className="banner">{error}</div>}
    </div>
  )
}
