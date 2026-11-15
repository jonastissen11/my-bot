import { useEffect, useRef, useState } from 'react'
import { api, type VaultEntry } from './api'
import { Icon } from './icons'

// Einstellungen → Tresor: Logins (Passwort bleibt auf dem Server), Adresse und Kontaktdaten, Import aus einer Passwort-Liste.

type Draft = { id?: string; kind: 'login' | 'data'; title: string; host: string; username: string; password: string; hint: string; text: string; auto: boolean }

const emptyDraft = (kind: 'login' | 'data'): Draft => ({ kind, title: '', host: '', username: '', password: '', hint: '', text: '', auto: true })

export function VaultSection() {
  const [entries, setEntries] = useState<VaultEntry[] | null>(null)
  const [draft, setDraft] = useState<Draft | null>(null)
  const [note, setNote] = useState('')
  const [error, setError] = useState('')
  const file = useRef<HTMLInputElement>(null)

  const load = () => api.vault().then(setEntries).catch((e: Error) => setError(e.message))
  useEffect(() => {
    load()
  }, [])

  const edit = (e: VaultEntry) =>
    setDraft(
      e.kind === 'login'
        ? { id: e.id, kind: 'login', title: e.title, host: e.host, username: e.username, password: '', hint: e.hint, text: '', auto: e.auto }
        : { id: e.id, kind: 'data', title: e.title, host: '', username: '', password: '', hint: e.hint, text: e.text, auto: true },
    )

  const save = async () => {
    if (!draft) return
    setError('')
    const body = draft.kind === 'login'
      ? { kind: 'login', title: draft.title, host: draft.host, username: draft.username, hint: draft.hint, auto: draft.auto, ...(draft.password ? { password: draft.password } : {}) }
      : { kind: 'data', title: draft.title, text: draft.text, hint: draft.hint }
    try {
      await api.saveVault(body, draft.id)
      setDraft(null)
      load()
    } catch (e) {
      setError((e as Error).message)
    }
  }

  const remove = async (e: VaultEntry) => {
    if (!confirm(`„${e.title}“ aus dem Tresor löschen?`)) return
    await api.deleteVault(e.id).catch((err: Error) => setError(err.message))
    load()
  }

  const importFile = async (f: File) => {
    setError('')
    setNote('')
    try {
      const r = await api.importVault(await f.text())
      setNote(`${r.added} neu, ${r.updated} aktualisiert${r.skipped ? `, ${r.skipped} übersprungen` : ''}. Lösche die Datei jetzt am besten, sie enthält deine Passwörter unverschlüsselt.`)
      load()
    } catch (e) {
      setError((e as Error).message)
    }
  }

  if (!entries) return error ? <p className="muted">{error}</p> : null
  const logins = entries.filter((e) => e.kind === 'login')
  const data = entries.filter((e) => e.kind === 'data')

  return (
    <>
      <h3 className="dialog-section">Tresor</h3>
      <p className="muted">
        Logins, Adresse und Kontaktdaten, verschlüsselt auf deinem Server. Will sich ein Bot auf einer dieser Seiten anmelden, trägt My Bot das Login selbst ein. Die Bots sehen nie ein Passwort, nur Name, Seite und deinen Hinweis.
      </p>
      {logins.length > 0 && (
        <ul className="vault-list">
          {logins.map((e) => e.kind === 'login' && (
            <li key={e.id}>
              <Icon name="lock" />
              <span className="grow vault-text">
                <strong>{e.title}</strong>
                <span className="muted">{e.host}{e.username ? ` · ${e.username}` : ''}{e.hint ? ` · ${e.hint}` : ''}{e.auto ? '' : ' · nur auf Tipp'}</span>
              </span>
              <button className="icon" title="Bearbeiten" aria-label="Bearbeiten" onClick={() => edit(e)}><Icon name="pen" /></button>
              <button className="icon" title="Löschen" aria-label="Löschen" onClick={() => remove(e)}><Icon name="trash" /></button>
            </li>
          ))}
        </ul>
      )}
      {data.length > 0 && (
        <ul className="vault-list">
          {data.map((e) => e.kind === 'data' && (
            <li key={e.id}>
              <Icon name="user" />
              <span className="grow vault-text">
                <strong>{e.title}</strong>
                <span className="muted">{e.text.replace(/\s*\n\s*/g, ', ')}{e.hint ? ` · ${e.hint}` : ''}</span>
              </span>
              <button className="icon" title="Bearbeiten" aria-label="Bearbeiten" onClick={() => edit(e)}><Icon name="pen" /></button>
              <button className="icon" title="Löschen" aria-label="Löschen" onClick={() => remove(e)}><Icon name="trash" /></button>
            </li>
          ))}
        </ul>
      )}

      {draft ? (
        <div className="vault-form">
          {draft.kind === 'login' ? (
            <>
              <div className="two">
                <label className="field">Seite<input value={draft.host} placeholder="z. B. aboutyou.de" onChange={(e) => setDraft({ ...draft, host: e.target.value })} autoCapitalize="off" /></label>
                <label className="field">Name<input value={draft.title} placeholder="z. B. About You" onChange={(e) => setDraft({ ...draft, title: e.target.value })} /></label>
              </div>
              <div className="two">
                <label className="field">E-Mail oder Benutzer<input value={draft.username} autoComplete="off" autoCapitalize="off" onChange={(e) => setDraft({ ...draft, username: e.target.value })} /></label>
                <label className="field">Passwort<input type="password" autoComplete="new-password" value={draft.password} placeholder={draft.id ? 'unverändert lassen' : ''} onChange={(e) => setDraft({ ...draft, password: e.target.value })} /></label>
              </div>
              <label className="field">Hinweis für die Bots<input value={draft.hint} placeholder="z. B. für Arbeit benutzen" onChange={(e) => setDraft({ ...draft, hint: e.target.value })} /></label>
              <label className="row">
                <input type="checkbox" className="switch" checked={draft.auto} onChange={(e) => setDraft({ ...draft, auto: e.target.checked })} />
                <span>My Bot darf es selbst eintragen (sonst erst nach deinem Tipp im Formular)</span>
              </label>
            </>
          ) : (
            <>
              <label className="field">Name<input value={draft.title} placeholder="z. B. Adresse, Telefon, Kontakt Arbeit" onChange={(e) => setDraft({ ...draft, title: e.target.value })} /></label>
              <label className="field">Daten<textarea rows={4} value={draft.text} placeholder={'z. B.\nJonas Tissen\nMusterstraße 1\n88471 Laupheim'} onChange={(e) => setDraft({ ...draft, text: e.target.value })} /></label>
              <label className="field">Hinweis für die Bots<input value={draft.hint} placeholder="z. B. Lieferadresse für Bestellungen" onChange={(e) => setDraft({ ...draft, hint: e.target.value })} /></label>
            </>
          )}
          <div className="row">
            <span className="grow" />
            <button className="pill-btn" onClick={() => setDraft(null)}>Abbrechen</button>
            <button className="pill-btn on" onClick={save}>Speichern</button>
          </div>
        </div>
      ) : (
        <div className="row wrap">
          <button className="pill-btn" onClick={() => setDraft(emptyDraft('login'))}>Login hinzufügen</button>
          <button className="pill-btn" onClick={() => setDraft(emptyDraft('data'))}>Adresse oder Daten hinzufügen</button>
          <button className="pill-btn" title="CSV-Datei aus Chrome, Edge, Firefox oder Bitwarden" onClick={() => file.current?.click()}>Passwort-Liste importieren</button>
          <input ref={file} type="file" accept=".csv,text/csv" hidden onChange={(e) => { const f = e.target.files?.[0]; if (f) importFile(f); e.target.value = '' }} />
        </div>
      )}
      {note && <p className="muted">{note}</p>}
      {error && <div className="banner">{error}</div>}
    </>
  )
}
