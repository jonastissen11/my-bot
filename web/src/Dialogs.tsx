import { useEffect, useRef, useState } from 'react'
import { Modal } from './Modals'
import { ACCENTS, applyAccent, applyTopBotSize, currentMode, setMode, type Mode } from './theme'
import { api, type Bot, type ComputerStatus, type NotionTasks, type ProviderInfo, type ProviderStatus, type Settings, type UpdateStatus } from './api'
import { LOGIN_COMMANDS } from './ComputerTab'
import { UsageSection } from './Usage'
import { VaultSection } from './Vault'
import { isStandalone as isStandaloneNow, subscribePush, unsubscribePush } from './webPush'

/**
 * Felder mit eigenem Speichern-Knopf (Gedächtnis, Freigabe-Regeln), die gerade geändert, aber noch nicht gespeichert sind.
 * Der große „Speichern“-Knopf speichert sie mit, und beim Schließen ohne Speichern wird nachgefragt.
 */
const unsaved = new Map<string, () => Promise<unknown>>()
function useUnsaved(key: string, dirty: boolean, save: () => Promise<unknown>) {
  useEffect(() => {
    if (dirty) unsaved.set(key, save)
    else unsaved.delete(key)
  })
  useEffect(() => () => void unsaved.delete(key), [])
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
      for (const flush of [...unsaved.values()]) await flush()
      await api.saveSettings({ userName: name })
      props.onClose()
    } catch (e) {
      setError((e as Error).message)
    }
  }
  const close = () => {
    if (unsaved.size && !confirm('Änderungen an Gedächtnis oder Freigabe-Regeln sind noch nicht gespeichert. Trotzdem schließen?')) return
    props.onClose()
  }
  return (
    <Modal title="Einstellungen" onClose={close}>
      <label className="field">
        Dein Name
        <input value={name} disabled={!loaded} onChange={(e) => setName(e.target.value)} maxLength={40} />
      </label>
      <p className="muted">So sprechen dich deine Bots an.</p>
      <ThemeRow />
      <GeneralRows />
      <PrimaryBotRow />
      <NotionTasksRow />
      <UserMemoryRow />
      <ApprovalRulesRow />
      <VaultSection />
      <h3 className="dialog-section">Geräte</h3>
      <NotificationRow />
      <PairRow />
      <SessionsRow />
      <DeviceRow />
      <ShortcutRow />
      <ProvidersSection providers={props.providers} status={props.status} />
      <UpdatesRow />
      <ComputerRow />
      <UsageSection />
      <StorageRow />
      <p className="muted">Deine Daten (Chats, Gedächtnis, Dateien) liegen im Ordner <code>data</code> neben der App.</p>
      {error && <div className="banner">{error}</div>}
      <div className="actions">
        <span className="grow" />
        <button className="secondary" onClick={close}>Abbrechen</button>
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
  const [size, setSize] = useState(64)
  const sizeTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  useEffect(() => {
    api.settings().then((s) => {
      setSettings(s)
      setSize(s.topBotSize)
    }).catch(() => {})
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
      <p className="muted">Deine erste Anlaufstelle. Er denkt mit: Schaut regelmäßig nach neuen Mails und Terminen und meldet sich, wenn er dir etwas abnehmen kann.</p>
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
      <label className="field">
        <span className="row">
          <span className="grow">Größe oben in der Mitte</span>
          <span className="muted">{size} px</span>
        </span>
        <input
          type="range"
          min={44}
          max={120}
          step={2}
          value={size}
          aria-label="Größe des Hauptbots oben"
          onChange={(e) => {
            // sofort sichtbar, gespeichert wird kurz nach dem Loslassen
            const px = Number(e.target.value)
            setSize(px)
            applyTopBotSize(px)
            clearTimeout(sizeTimer.current)
            sizeTimer.current = setTimeout(() => save({ topBotSize: px }), 400)
          }}
        />
      </label>
      {note && <p className="muted">{note}</p>}
    </>
  )
}

/** Welche Notion-Datenbank die Seite „Aufgaben“ zeigt (Link zu einer Seite mit der Datenbank oder zur Datenbank). */
function NotionTasksRow() {
  const [info, setInfo] = useState<NotionTasks | null>(null)
  const [link, setLink] = useState('')
  const [busy, setBusy] = useState(false)
  const [note, setNote] = useState('')
  useEffect(() => {
    api.notionTasks().then((n) => {
      setInfo(n)
      setLink(n.link)
    }).catch(() => {})
  }, [])
  if (!info) return null
  const save = (value: string) => {
    setBusy(true)
    setNote('')
    api
      .setNotionTasks(value)
      .then((n) => {
        setInfo(n)
        setLink(n.link)
        setNote(n.configured ? `Verbunden mit „${n.name || 'Notion'}“: ${n.tasks.length} offene Aufgaben.` : 'Aufgaben aus Notion ausgeschaltet.')
      })
      .catch((e: Error) => setNote(e.message))
      .finally(() => setBusy(false))
  }
  return (
    <>
      <h3 className="dialog-section">Aufgaben aus Notion</h3>
      <p className="muted">
        {info.connected
          ? 'Die Seite „Aufgaben“ zeigt die offenen Tickets dieser Notion-Datenbank. Füge den Link zur Seite mit der Datenbank ein.'
          : 'Verbinde zuerst Notion (Menü → Apps verbinden), dann kann die Seite „Aufgaben“ deine Tickets zeigen.'}
      </p>
      {info.connected && (
        <div className="row">
          <input className="grow" value={link} onChange={(e) => setLink(e.target.value)} placeholder="https://www.notion.so/…" disabled={busy} />
          <button className="pill-btn" disabled={busy || link.trim() === info.link} onClick={() => save(link)}>{busy ? 'Prüfe …' : 'Übernehmen'}</button>
        </div>
      )}
      {note && <p className="muted">{note}</p>}
    </>
  )
}

/** Gemeinsames Gedächtnis: was alle Bots über dich wissen; speichert mit eigenem Knopf. */
function UserMemoryRow() {
  const [content, setContent] = useState<string | null>(null)
  const [saved, setSaved] = useState('')
  const [note, setNote] = useState('')
  useEffect(() => {
    api.userMemory().then((m) => {
      setContent(m.content)
      setSaved(m.content)
    }).catch((e: Error) => setNote(e.message))
  }, [])
  const save = () => api.saveUserMemory(content ?? '').then(() => setSaved(content ?? ''))
  useUnsaved('memory', content !== null && content !== saved, save)
  if (content === null) return note ? <p className="muted">{note}</p> : null
  return (
    <>
      <h3 className="dialog-section">Gedächtnis über dich</h3>
      <p className="muted">Das wissen alle deine Bots. Sie ergänzen es selbst, wenn sie etwas über dich erfahren. Hier kannst du es korrigieren.</p>
      <textarea className="user-memory" value={content} onChange={(e) => setContent(e.target.value)} rows={6} placeholder="Noch leer. Sag einem Bot zum Beispiel: „Merk dir, dass ich Kaffee ohne Zucker trinke.“" />
      {note && <p className="muted">{note}</p>}
    </>
  )
}

/** Freigabe-Regeln in eigenen Worten (wie bei Grok Bot): danach entscheiden die Bots, ob sie fragen oder es gleich tun. */
function ApprovalRulesRow() {
  const [rules, setRules] = useState<string | null>(null)
  const [saved, setSaved] = useState('')
  const [note, setNote] = useState('')
  useEffect(() => {
    api.settings().then((s) => {
      setRules(s.approvalRules)
      setSaved(s.approvalRules)
    }).catch((e: Error) => setNote(e.message))
  }, [])
  const save = () => {
    setNote('')
    return api.saveSettings({ approvalRules: rules ?? '' }).then((s) => {
      setRules(s.approvalRules)
      setSaved(s.approvalRules)
    })
  }
  useUnsaved('rules', rules !== null && rules !== saved, save)
  if (rules === null) return note ? <p className="muted">{note}</p> : null
  return (
    <>
      <h3 className="dialog-section">Freigabe-Regeln</h3>
      <p className="muted">Eine Regel pro Zeile, in deinen Worten. Passt eine Regel, erledigt der Bot die Aktion ohne zu fragen; sonst fragt er wie gewohnt. Auf der Karte im Chat siehst du, welche Regel gegriffen hat.</p>
      <textarea className="user-memory" value={rules} onChange={(e) => setRules(e.target.value)} rows={5} placeholder={'Zum Beispiel:\nMails an mich selbst immer erlauben\nTermine löschen immer erst fragen'} />
      {note && <p className="muted">{note}</p>}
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

/** Hell oder dunkel (gilt sofort und nur auf diesem Gerät). */
function ThemeRow() {
  const [mode, setModeState] = useState<Mode>(currentMode())
  const chooseMode = (m: Mode) => {
    setMode(m)
    setModeState(m)
  }
  return (
    <div className="field">
      Aussehen
      <div className="segmented">
        <button className={mode === 'light' ? 'on' : ''} onClick={() => chooseMode('light')}>Hell</button>
        <button className={mode === 'dark' ? 'on' : ''} onClick={() => chooseMode('dark')}>Dunkel</button>
        <button className={mode === 'auto' ? 'on' : ''} onClick={() => chooseMode('auto')}>Wie das Gerät</button>
      </div>
      <span className="muted">Gilt nur auf diesem Gerät.</span>
    </div>
  )
}

/** Gemeinsamer Bot-Computer: neu starten, auf sauberen Stand zurücksetzen oder komplett aktualisieren (wie bei Grok Bot). */
function ComputerRow() {
  const [status, setStatus] = useState<ComputerStatus | null>(null)
  const [note, setNote] = useState('')
  const load = () => api.computer().then(setStatus).catch((e: Error) => setNote(e.message))
  useEffect(() => {
    load()
  }, [])
  // Während des Aufbaus den Fortschritt zeigen
  useEffect(() => {
    if (!status?.busy) return
    const timer = setInterval(load, 2000)
    return () => clearInterval(timer)
  }, [status?.busy])
  if (!status || !status.docker) return null
  const act = (what: 'restart' | 'reset' | 'update') => {
    const question = {
      restart: 'Arbeitsrechner neu starten? Laufende Aufträge der Bots werden abgebrochen.',
      reset: 'Arbeitsrechner auf einen sauberen Stand zurücksetzen? Was Bots am System verändert oder nachinstalliert haben, ist danach weg. Dateien, Logins der KI-Programme und Anmeldungen im Browser bleiben. Dauert etwa eine Minute.',
      update: 'Arbeitsrechner komplett neu bauen, mit dem neuesten Grundsystem? Dateien und Logins bleiben. Das dauert 10 bis 20 Minuten und braucht rund 5 GB freien Speicher; die Bots warten so lange.',
    }[what]
    if (!confirm(question)) return
    setNote('')
    const call = what === 'restart' ? api.restartComputer() : api.resetComputer(what === 'update')
    call.then(() => {
      if (what === 'restart') setNote('Neu gestartet.')
      load()
    }).catch((e: Error) => setNote(e.message))
  }
  const state = status.busy ? 'Wird eingerichtet …' : status.container === 'running' ? 'Läuft' : 'Ausgeschaltet'
  return (
    <>
      <h3 className="dialog-section">Arbeitsrechner</h3>
      <p className="muted">Der gemeinsame Computer deiner Bots. Zurücksetzen räumt ihn auf, Aktualisieren baut ihn mit dem neuesten Stand neu. Die KI-Programme holt My Bot danach von selbst wieder auf den neuesten Stand.</p>
      {status.busy && <pre className="build-log">{status.log.slice(-6).join('\n')}</pre>}
      {status.error && !status.busy && <p className="muted">Zuletzt fehlgeschlagen: {status.error}</p>}
      <div className="row">
        <span className="muted grow">{note || state}</span>
        {!status.busy && (
          <>
            {status.container === 'running' && <button className="pill-btn" onClick={() => act('restart')}>Neu starten</button>}
            <button className="pill-btn" onClick={() => act('reset')}>Zurücksetzen</button>
            <button className="pill-btn" onClick={() => act('update')}>Aktualisieren</button>
          </>
        )}
      </div>
      <ComputerLimitsRow />
    </>
  )
}

/** Arbeitsspeicher und Prozessorkerne für den Arbeitsrechner, passend zum Heimserver (gilt sofort). */
function ComputerLimitsRow() {
  const [limits, setLimits] = useState<Awaited<ReturnType<typeof api.computerLimits>> | null>(null)
  const [note, setNote] = useState('')
  useEffect(() => {
    api.computerLimits().then(setLimits).catch(() => {})
  }, [])
  if (!limits) return null
  const save = (change: Partial<{ memoryGb: number; cpus: number }>) => {
    setNote('')
    api.setComputerLimits({ memoryGb: limits.memoryGb, cpus: limits.cpus, ...change })
      .then((l) => {
        setLimits(l)
        setNote('Gespeichert, gilt sofort.')
      })
      .catch((e: Error) => setNote(e.message))
  }
  const memory = Array.from({ length: Math.max(0, limits.host.memoryGb - 1) }, (_, i) => i + 2)
  const cpus = Array.from({ length: limits.host.cpus * 2 - 1 }, (_, i) => (i + 2) / 2)
  return (
    <div className="row limits-row">
      <label>
        Arbeitsspeicher
        <select value={limits.memoryGb} onChange={(e) => save({ memoryGb: Number(e.target.value) })}>
          {memory.map((n) => <option key={n} value={n}>{n} GB</option>)}
        </select>
      </label>
      <label>
        Prozessorkerne
        <select value={limits.cpus} onChange={(e) => save({ cpus: Number(e.target.value) })}>
          {cpus.map((n) => <option key={n} value={n}>{String(n).replace('.', ',')}</option>)}
        </select>
      </label>
      <span className="muted grow">{note || `Der Server hat ${limits.host.memoryGb + 1} GB und ${limits.host.cpus} Kerne.`}</span>
    </div>
  )
}

/** Alle Zeitzonen des Browsers (für die Auswahl); ältere Browser kennen die Liste nicht, dann nur die wichtigsten. */
const timeZones = (): string[] => {
  try {
    return Intl.supportedValuesOf('timeZone')
  } catch {
    return ['Europe/Berlin', 'Europe/Vienna', 'Europe/Zurich', 'Europe/London', 'America/New_York', 'Asia/Tokyo', 'UTC']
  }
}

/** Akzentfarbe und Zeitzone wie bei Grok Bot (Einstellungen → Allgemein); gelten sofort und für alle Geräte. */
function GeneralRows() {
  const [settings, setSettings] = useState<Settings | null>(null)
  const [note, setNote] = useState('')
  useEffect(() => {
    api.settings().then(setSettings).catch((e: Error) => setNote(e.message))
  }, [])
  if (!settings) return note ? <p className="muted">{note}</p> : null
  const save = (patch: Partial<Settings>) => {
    setNote('')
    return api.saveSettings(patch).then(setSettings).catch((e: Error) => setNote(e.message))
  }
  const pickAccent = (color: string) => {
    applyAccent(color)
    save({ accentColor: color })
  }
  const zones = timeZones()
  return (
    <>
      <div className="field">
        Akzentfarbe
        <div className="accent-row" role="radiogroup" aria-label="Akzentfarbe">
          {ACCENTS.map((a) => (
            <button
              key={a.label}
              role="radio"
              aria-checked={settings.accentColor === a.color}
              title={a.label}
              className={`accent-swatch ${a.color ? '' : 'standard'} ${settings.accentColor === a.color ? 'on' : ''}`}
              style={a.color ? { background: a.color } : undefined}
              onClick={() => pickAccent(a.color)}
            />
          ))}
        </div>
        <span className="muted">Für Knöpfe, Schalter und Markierungen, auf allen Geräten.</span>
      </div>
      <label className="field">
        Zeitzone
        <select value={settings.timeZone} onChange={(e) => save({ timeZone: e.target.value })}>
          <option value="">Automatisch ({settings.systemTimeZone})</option>
          {settings.timeZone && !zones.includes(settings.timeZone) && <option value={settings.timeZone}>{settings.timeZone}</option>}
          {zones.map((z) => (
            <option key={z} value={z}>{z.replace(/_/g, ' ')}</option>
          ))}
        </select>
        <span className="muted">Danach richten sich Routinen, die Uhrzeit der Bots und die Zeiten des Hauptbots.</span>
      </label>
      {note && <p className="muted">{note}</p>}
    </>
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
          <button className="pill-btn" style={{ alignSelf: 'flex-start', marginTop: 6 }} onClick={create}>Code erzeugen</button>
        )}
        {error && <span className="muted">{error}</span>}
      </div>
    </div>
  )
}

/** Angemeldete Geräte: jedes einzeln abmelden (z. B. ein verlorenes Handy). */
function SessionsRow() {
  const [list, setList] = useState<Awaited<ReturnType<typeof api.sessions>> | null>(null)
  const [error, setError] = useState('')
  const load = () => api.sessions().then(setList).catch((e: Error) => setError(e.message))
  useEffect(() => {
    load()
  }, [])
  const act = (p: Promise<unknown>) => p.then(load).catch((e: Error) => setError(e.message))
  const seen = (ms: number) => {
    const minutes = Math.round((Date.now() - ms) / 60_000)
    if (minutes < 10) return 'gerade aktiv'
    if (minutes < 24 * 60) return `zuletzt ${new Date(ms).toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' })}`
    return `zuletzt ${new Date(ms).toLocaleDateString('de-DE', { day: 'numeric', month: 'short' })}`
  }
  if (!list) return null
  const others = list.filter((s) => !s.current)
  return (
    <div className="connection">
      <span className={`dot ${list.length ? 'ok' : ''}`} />
      <div className="conv-text">
        <strong>Angemeldete Geräte</strong>
        <span className="muted">Geht ein Gerät verloren, meldest du es hier ab. Die anderen bleiben angemeldet.</span>
        <ul className="session-list">
          {list.map((s) => (
            <li key={s.id}>
              <span className="grow">
                {s.name}
                <span className="muted"> · {s.current ? 'dieses Gerät' : seen(s.last_seen)}</span>
              </span>
              {!s.current && (
                <button className="link" onClick={() => confirm(`„${s.name}“ abmelden?`) && act(api.removeSession(s.id))}>Abmelden</button>
              )}
            </li>
          ))}
        </ul>
        {others.length > 1 && (
          <button className="pill-btn small" style={{ alignSelf: 'flex-start' }} onClick={() => confirm('Alle anderen Geräte abmelden?') && act(api.logoutOthers())}>Alle anderen abmelden</button>
        )}
        {error && <span className="quick-error">{error}</span>}
      </div>
    </div>
  )
}

/** Speicher: Platz pro Bot, Uploads, Datenbank und wie voll die Platte ist. */
function StorageRow() {
  const [info, setInfo] = useState<Awaited<ReturnType<typeof api.storage>> | null>(null)
  const [open, setOpen] = useState(false)
  const [loading, setLoading] = useState(false)
  const load = (neu = false) => {
    setLoading(true)
    api.storage(neu).then(setInfo).catch(() => {}).finally(() => setLoading(false))
  }
  useEffect(() => {
    if (open && !info) load()
  }, [open])
  const size = (n: number) => (n < 1024 ** 2 ? `${Math.round(n / 1024)} KB` : n < 1024 ** 3 ? `${Math.round(n / 1024 ** 2)} MB` : `${(n / 1024 ** 3).toFixed(1)} GB`)
  const used = info?.disk ? 1 - info.disk.free / info.disk.total : 0
  const rows = info ? [...info.bots.map((b) => ({ key: b.id, label: b.name, bytes: b.bytes })), { key: 'uploads', label: 'Hochgeladene Dateien', bytes: info.uploads }, { key: 'shared', label: 'Gemeinsamer Ordner', bytes: info.shared }, { key: 'db', label: 'Chats (Datenbank)', bytes: info.database }] : []
  const max = Math.max(1, ...rows.map((r) => r.bytes))
  return (
    <div className="connection">
      <span className={`dot ${info?.disk && used >= 0.85 ? 'warn' : info ? 'ok' : ''}`} />
      <div className="conv-text">
        <strong>Speicher</strong>
        <span className="muted">
          {info?.disk ? `Platte zu ${Math.round(used * 100)} % voll, ${size(info.disk.free)} frei.` : 'Wie viel Platz die Dateien der Bots, Uploads und Chats brauchen.'}
        </span>
        {!open ? (
          <button className="pill-btn" style={{ alignSelf: 'flex-start', marginTop: 6 }} onClick={() => setOpen(true)}>Anzeigen</button>
        ) : !info ? (
          <span className="muted">Zähle …</span>
        ) : (
          <>
            <div className="storage-bars">
              {info.disk && (
                <div className="storage-row">
                  <span>Platte</span>
                  <span className="muted">{size(info.disk.total - info.disk.free)} von {size(info.disk.total)}</span>
                  <div className={`storage-bar ${used >= 0.85 ? 'warn' : ''}`}><span style={{ width: `${Math.round(used * 100)}%` }} /></div>
                </div>
              )}
              {rows.map((r) => (
                <div key={r.key} className="storage-row">
                  <span>{r.label}</span>
                  <span className="muted">{size(r.bytes)}</span>
                  <div className="storage-bar"><span style={{ width: `${Math.max(1, Math.round((r.bytes / max) * 100))}%` }} /></div>
                </div>
              ))}
            </div>
            <span className="muted">Browser-Profile und Anmeldungen der Bots liegen im Arbeitsrechner und sind hier nicht mitgezählt. Stand {new Date(info.at).toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' })}.</span>
            <button className="pill-btn small" style={{ alignSelf: 'flex-start' }} disabled={loading} onClick={() => load(true)}>{loading ? 'Zähle …' : 'Neu zählen'}</button>
          </>
        )}
      </div>
    </div>
  )
}

/**
 * Dein Rechner als Arbeitsrechner: In der Windows- oder Mac-App einschalten und Ordner freigeben.
 * Im Browser und am Handy steht nur, welche Rechner gerade verbunden sind.
 */
function DeviceRow() {
  const bridge = window.mybotDesktop?.device
  const [config, setConfig] = useState<DeviceConfig | null>(null)
  const [devices, setDevices] = useState<{ id: string; name: string; folders: string[] }[]>([])
  const [error, setError] = useState('')
  useEffect(() => {
    bridge?.get().then(setConfig).catch(() => {})
    api.devices().then(setDevices).catch(() => {})
  }, [])
  const act = (p: Promise<DeviceConfig>) =>
    p.then((c) => {
      setConfig(c)
      setError('')
      setTimeout(() => api.devices().then(setDevices).catch(() => {}), 1500)
    }).catch((e: Error) => setError(e.message))
  if (!bridge && devices.length === 0) return null
  const self = config && devices.find((d) => d.id === config.id)
  const others = devices.filter((d) => d.id !== config?.id)
  return (
    <div className="connection">
      <span className={`dot ${self || (!bridge && devices.length) ? 'ok' : ''}`} />
      <div className="conv-text">
        <strong>{bridge ? 'Dieser Rechner für die Bots' : 'Verbundene Rechner'}</strong>
        <span className="muted">
          Bots dürfen Dateien in freigegebenen Ordnern lesen und finden. Speichern und Öffnen von Dateien, Links oder Programmen erst, nachdem du im Chat genehmigt hast.
        </span>
        {bridge && config && (
          <>
            <label className="switch-row">
              <input type="checkbox" checked={config.enabled} disabled={!config.folders.length && !config.enabled} onChange={(e) => act(bridge.setEnabled(e.target.checked))} />
              Bots dürfen diesen Rechner benutzen
            </label>
            <ul className="device-folders">
              {config.folders.map((f) => (
                <li key={f}>
                  <code>{f}</code>
                  <button className="link" onClick={() => act(bridge.removeFolder(f))}>Entfernen</button>
                </li>
              ))}
            </ul>
            <button className="pill-btn" style={{ alignSelf: 'flex-start' }} onClick={() => act(bridge.addFolder())}>Ordner freigeben …</button>
            {!config.folders.length && <span className="muted">Gib zuerst einen Ordner frei, zum Beispiel „Dokumente“ oder einen eigenen Ordner nur für die Bots.</span>}
            {config.enabled && config.folders.length > 0 && <span className="muted">{self ? 'Verbunden.' : 'Verbindet …'}</span>}
          </>
        )}
        {others.map((d) => (
          <span key={d.id} className="muted">{d.name}: {d.folders.join(', ')}</span>
        ))}
        {error && <span className="quick-error">{error}</span>}
      </div>
    </div>
  )
}

/** iPhone-Kurzbefehl „An My Bot senden“: aus jeder App über das Teilen-Menü etwas an den Hauptbot schicken. */
function ShortcutRow() {
  const [url, setUrl] = useState('')
  const [open, setOpen] = useState(false)
  const [copied, setCopied] = useState(false)
  useEffect(() => {
    if (open && !url) api.shareLink().then((r) => setUrl(r.url)).catch(() => {})
  }, [open, url])
  const copy = () => navigator.clipboard?.writeText(url).then(() => {
    setCopied(true)
    setTimeout(() => setCopied(false), 1500)
  })
  return (
    <div className="connection">
      <span className="dot" />
      <div className="conv-text">
        <strong>Kurzbefehl „An My Bot senden“</strong>
        <span className="muted">Aus jeder App am iPhone über Teilen: Text, Links, Fotos und PDFs gehen direkt an deinen Hauptbot.</span>
        {!open ? (
          <button className="pill-btn" style={{ alignSelf: 'flex-start', marginTop: 6 }} onClick={() => setOpen(true)}>Einrichten</button>
        ) : (
          <ol className="shortcut-steps">
            <li>
              Link kopieren: <button className="pill-btn small" disabled={!url} onClick={copy}>{copied ? 'Kopiert' : 'Link kopieren'}</button>
              <span className="muted"> Geheim halten, wer ihn hat, kann deinem Bot schreiben.</span>
            </li>
            <li>App „Kurzbefehle“ öffnen, oben rechts auf <b>+</b>, Name „An My Bot senden“.</li>
            <li>Unten auf das <b>i</b> (Details) und <b>„Im Share-Sheet anzeigen“</b> einschalten, als Typen Text, URLs, Bilder und PDFs.</li>
            <li>Aktion <b>„Inhalte von URL abrufen“</b> hinzufügen. Als URL den kopierten Link einsetzen, unter „Mehr anzeigen“ Methode <b>POST</b>, Anfragetext <b>Datei</b> und dort <b>Kurzbefehleingabe</b> wählen.</li>
            <li>Fertig. Für einen anderen Bot hänge <code>&amp;bot=Sofia</code> an den Link.</li>
          </ol>
        )}
      </div>
    </div>
  )
}

const isIos = /iPhone|iPad|iPod/.test(navigator.userAgent)
const isStandalone = isStandaloneNow()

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
      await subscribePush()
      setPushOn(true)
    } catch (e) {
      setError((e as Error).message)
    }
  }
  const disablePush = async () => {
    await unsubscribePush()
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
          : 'Wenn ein Bot fertig ist oder eine Freigabe braucht, während du woanders bist.'

  return (
    <div className="connection">
      <span className={`dot ${pushOn || permission === 'granted' ? 'ok' : ''}`} />
      <div className="conv-text">
        <strong>Benachrichtigungen</strong>
        <span className="muted">{body}</span>
        {!needsInstall && pushSupported && permission !== 'denied' && (
          <button className="pill-btn" style={{ alignSelf: 'flex-start', marginTop: 6 }} onClick={pushOn ? disablePush : enablePush}>
            {pushOn ? 'Ausschalten' : 'Aktivieren'}
          </button>
        )}
        {!needsInstall && !pushSupported && supported && permission === 'default' && (
          <button className="pill-btn" style={{ alignSelf: 'flex-start', marginTop: 6 }} onClick={() => Notification.requestPermission().then(setPermission)}>
            Aktivieren
          </button>
        )}
        {error && <span className="muted">{error}</span>}
      </div>
    </div>
  )
}

/** Status der KI-Abos (Claude, ChatGPT, Google) im Arbeitsrechner, mit dem Anmeldebefehl, falls einer fehlt. */
function ProvidersSection(props: { providers: ProviderInfo[]; status: ProviderStatus | null }) {
  const inComputer = props.status?.mode === 'computer'
  const loginHint: Record<string, string> = inComputer ? LOGIN_COMMANDS : { claude: 'claude auth login', codex: 'codex login' }
  return (
    <>
      <h3 className="dialog-section">KI-Programme</h3>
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
