import { useEffect, useState } from 'react'
import { api, type Late, type Routine, type Schedule } from './api'
import { Modal } from './Modals'
import { Icon } from './icons'

/** Schlichte Uhr wie bei Grok Bot, statt Wecker-Emoji. */
export const RoutineIcon = ({ size = 14 }: { size?: number }) => (
  <svg viewBox="0 0 24 24" width={size} height={size} fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
    <circle cx="12" cy="12" r="9" />
    <path d="M12 7v5l-3 2" />
  </svg>
)

const DAYS = [
  { id: 1, label: 'Mo' }, { id: 2, label: 'Di' }, { id: 3, label: 'Mi' }, { id: 4, label: 'Do' },
  { id: 5, label: 'Fr' }, { id: 6, label: 'Sa' }, { id: 0, label: 'So' },
]

const pad = (n: number) => String(n).padStart(2, '0')

/** „4 Min. später als geplant (der Bot war beschäftigt)“ */
export function lateText(late: Late, startedAt: number): string {
  const min = Math.max(1, Math.round((startedAt - late.scheduledAt) / 60_000))
  const span = min < 60 ? `${min} Min.` : min < 24 * 60 ? `${Math.floor(min / 60)} Std.${min % 60 ? ` ${min % 60} Min.` : ''}` : `${Math.round(min / 60 / 24)} Tage`
  return `${span} später als geplant (${late.reason === 'busy' ? 'der Bot war beschäftigt' : 'My Bot war nicht erreichbar'})`
}

export function formatWhen(ts: number | null): string {
  if (!ts) return '–'
  const d = new Date(ts)
  const time = `${pad(d.getHours())}:${pad(d.getMinutes())}`
  const day = (x: Date) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime()
  const diff = Math.round((day(d) - day(new Date())) / 86_400_000)
  if (diff === 0) return `heute ${time}`
  if (diff === 1) return `morgen ${time}`
  if (diff === -1) return `gestern ${time}`
  return `${pad(d.getDate())}.${pad(d.getMonth() + 1)}. ${time}`
}

/**
 * Routinen: Aufgaben, die Bots nach Zeitplan selbstständig im Hintergrund erledigen.
 * Mit `botId` nur die eines Bots (Details des Bots), ohne alle Routinen (Seite „Aufgaben“); neue legt dann `newBotId` an.
 */
export function RoutinesTab({ botId, newBotId, revision }: { botId?: string; newBotId?: string; revision: number }) {
  const load = () => (botId ? api.routines(botId) : api.allRoutines())
  const owner = botId ?? newBotId
  const [routines, setRoutines] = useState<Routine[] | null>(null)
  const [editing, setEditing] = useState<Routine | 'new' | null>(null)
  /** Routine, deren Details gerade offen sind */
  const [open, setOpen] = useState<string | null>(null)
  const [error, setError] = useState('')

  useEffect(() => {
    load().then(setRoutines).catch((e) => setError(e.message))
  }, [botId, revision])

  const act = async (fn: () => Promise<unknown>) => {
    setError('')
    try {
      await fn()
      setRoutines(await load())
    } catch (e) {
      setError((e as Error).message)
    }
  }

  if (!routines) return <p className="muted">{error || 'Lade …'}</p>
  const shown = routines.find((r) => r.id === open)

  return (
    <div className="routines">
      {routines.length === 0 && (
        <p className="muted">
          Noch keine Routinen. Du kannst deinem Bot auch einfach schreiben, z. B. „Schick mir jeden Morgen um 8 eine Zusammenfassung“.
        </p>
      )}

      {routines.map((r) => (
        <div
          key={r.id}
          role="button"
          tabIndex={0}
          className={`routine-row ${r.enabled ? '' : 'off'}`}
          title="Details anzeigen"
          onClick={() => setOpen(r.id)}
          onKeyDown={(e) => (e.key === 'Enter' || e.key === ' ') && e.target === e.currentTarget && (e.preventDefault(), setOpen(r.id))}
        >
          <span className="routine-text">
            <strong>{r.name}</strong>
            <span className="muted">{statusLine(r)}</span>
          </span>
          {/* Schalter fängt den Klick ab, damit nicht zugleich die Details aufgehen */}
          <label className="switch" title={r.enabled ? 'Ausschalten' : 'Einschalten'} onClick={(e) => e.stopPropagation()}>
            <input type="checkbox" checked={r.enabled} onChange={(e) => act(() => api.updateRoutine(r.id, { enabled: e.target.checked }))} />
            <span />
          </label>
        </div>
      ))}

      {error && <div className="banner">{error}</div>}
      {owner && <button className="pill-btn add-routine" onClick={() => setEditing('new')}><Icon name="plus" size={15} /> Neue Routine</button>}

      {shown && !editing && (
        <RoutineDetails
          routine={shown}
          onClose={() => setOpen(null)}
          onRun={() => act(() => api.runRoutine(shown.id))}
          onEdit={() => setEditing(shown)}
          onDelete={() => confirm(`Routine „${shown.name}“ löschen?`) && act(async () => {
            await api.deleteRoutine(shown.id)
            setOpen(null)
          })}
        />
      )}

      {editing && (
        <RoutineDialog
          routine={editing === 'new' ? null : editing}
          onClose={() => setEditing(null)}
          onSave={(data) =>
            act(async () => {
              if (editing === 'new') { if (owner) await api.createRoutine(owner, data) }
              else await api.updateRoutine(editing.id, data)
              setEditing(null)
            })
          }
        />
      )}
    </div>
  )
}

/** Zweite Zeile in der Liste: wann sie läuft, dazu der Zustand („pausiert“, „nächster Lauf …“). */
function statusLine(r: Routine): string {
  const state = !r.enabled ? ' · pausiert' : r.waiting ? ' · wartet, bis der Bot frei ist' : r.nextRunAt ? ` · nächster Lauf ${formatWhen(r.nextRunAt)}` : r.event ? '' : ' · vorbei'
  return r.scheduleText + state
}

/** Details einer Routine nach dem Antippen in der Liste: Aufgabe, letzter Lauf, Aktionen. */
export function RoutineDetails(props: { routine: Routine; onClose: () => void; onRun: () => void; onEdit: () => void; onDelete: () => void }) {
  const r = props.routine
  const [started, setStarted] = useState(false)
  return (
    <Modal title={r.name} onClose={props.onClose}>
      <p className="muted">{statusLine(r)}</p>
      <div className="routine-detail-block">
        <span className="muted">Aufgabe</span>
        <p className="routine-full-prompt">{r.prompt}</p>
      </div>
      {r.webhookUrl && <WebhookLink url={r.webhookUrl} />}
      {r.lastRunAt && (
        <p className={`routine-last ${r.lastStatus.startsWith('Fehler') ? 'bad' : ''}`}>
          Zuletzt {formatWhen(r.lastRunAt)} · {r.lastStatus === 'ok' ? 'erledigt' : r.lastStatus}
          {r.lastLate && ` · ${lateText(r.lastLate, r.lastRunAt)}`}
        </p>
      )}
      <div className="routine-actions">
        <button className="pill-btn" disabled={started} onClick={() => { setStarted(true); props.onRun() }}>{started ? 'Gestartet ✓' : <><Icon name="play" size={12} /> Jetzt ausführen</>}</button>
        <button className="pill-btn" onClick={props.onEdit}>Bearbeiten</button>
        <button className="pill-btn danger" onClick={props.onDelete}>Löschen</button>
        <span className="grow" />
        <button className="pill-btn" onClick={props.onClose}>Schließen</button>
      </div>
    </Modal>
  )
}

/** Link einer Routine „per Link“ zum Kopieren, z. B. für einen iPhone-Kurzbefehl. */
function WebhookLink({ url }: { url: string }) {
  const [copied, setCopied] = useState(false)
  return (
    <button
      className="webhook-link"
      title="Link kopieren"
      onClick={() => navigator.clipboard?.writeText(url).then(() => {
        setCopied(true)
        setTimeout(() => setCopied(false), 1500)
      })}
    >
      {copied ? 'Kopiert ✓' : <><Icon name="link" size={14} /> Link kopieren</>} <span className="muted">{url.replace(/key=.*/, 'key=…')}</span>
    </button>
  )
}

type Mode = 'daily' | 'interval' | 'once' | 'mail' | 'calendar' | 'webhook'
const MODES: [Mode, string][] = [
  ['daily', 'Zu einer Uhrzeit'],
  ['interval', 'In festem Abstand'],
  ['once', 'Einmalig'],
  ['mail', 'Bei neuer Mail'],
  ['calendar', 'Vor Terminen'],
  ['webhook', 'Per Link'],
]

/** Morgen um 9 als Vorschlag für „Einmalig“, im Format von <input type="datetime-local">. */
const tomorrowNine = () => {
  const d = new Date(Date.now() + 86_400_000)
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T09:00`
}

export function RoutineDialog(props: {
  routine: Routine | null
  onClose: () => void
  onSave: (data: { name: string; prompt: string; schedule: Schedule }) => void
}) {
  const { routine } = props
  const initial = routine?.schedule
  const [name, setName] = useState(routine?.name ?? '')
  const [prompt, setPrompt] = useState(routine?.prompt ?? '')
  const [mode, setMode] = useState<Mode>(initial?.type ?? 'daily')
  const [onceAt, setOnceAt] = useState(initial?.type === 'once' ? initial.at : tomorrowNine())
  const [query, setQuery] = useState(initial?.type === 'mail' ? initial.query : '')
  const [before, setBefore] = useState(initial?.type === 'calendar' ? initial.minutesBefore : 30)
  const [time, setTime] = useState(initial?.type === 'daily' ? initial.time : '08:00')
  const [days, setDays] = useState<number[]>(initial?.type === 'daily' ? initial.days : [])
  const initialMinutes = initial?.type === 'interval' ? initial.minutes : 60
  const [every, setEvery] = useState(initialMinutes % 60 === 0 ? initialMinutes / 60 : initialMinutes)
  const [unit, setUnit] = useState<'min' | 'h'>(initialMinutes % 60 === 0 ? 'h' : 'min')

  const schedule: Schedule =
    mode === 'daily'
      ? { type: 'daily', time, days }
      : mode === 'interval'
        ? { type: 'interval', minutes: Math.max(1, Math.round(every)) * (unit === 'h' ? 60 : 1) }
        : mode === 'once'
          ? { type: 'once', at: onceAt }
          : mode === 'mail'
            ? { type: 'mail', query }
            : mode === 'calendar'
              ? { type: 'calendar', minutesBefore: Math.max(0, Math.round(before)) }
              : { type: 'webhook' }
  const toggleDay = (d: number) => setDays((cur) => (cur.includes(d) ? cur.filter((x) => x !== d) : [...cur, d]))

  return (
    <Modal title={routine ? 'Routine bearbeiten' : 'Neue Routine'} onClose={props.onClose}>
      <label className="field">Name<input value={name} onChange={(e) => setName(e.target.value)} placeholder="z. B. Morgenbriefing" autoFocus /></label>
      <label className="field">
        Aufgabe
        <textarea value={prompt} onChange={(e) => setPrompt(e.target.value)} rows={4} placeholder="Was soll der Teammate tun? Schreibe es so, dass es für sich allein verständlich ist." />
      </label>

      <label className="field">
        Wann
        <select value={mode} onChange={(e) => setMode(e.target.value as Mode)}>
          {MODES.map(([id, label]) => (
            <option key={id} value={id}>{label}</option>
          ))}
        </select>
      </label>

      {mode === 'once' && <label className="field">Datum und Uhrzeit<input type="datetime-local" value={onceAt} onChange={(e) => setOnceAt(e.target.value)} /></label>}
      {mode === 'mail' && (
        <>
          <label className="field">
            Nur Mails, die passen zu (optional)
            <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="z. B. from:vermieter@… oder Rechnung" />
          </label>
          <p className="muted">Wie im Gmail-Suchfeld. Leer = bei jeder neuen Mail im Posteingang. Der Teammate bekommt Absender, Betreff und Vorschau.</p>
        </>
      )}
      {mode === 'calendar' && (
        <>
          <label className="field">Minuten vor Beginn<input type="number" min={0} max={1440} value={before} onChange={(e) => setBefore(Number(e.target.value))} /></label>
          <p className="muted">Läuft vor jedem Termin mit Uhrzeit aus deinem Google Kalender; der Teammate bekommt Titel, Zeit und Ort.</p>
        </>
      )}
      {mode === 'webhook' && <p className="muted">Nach dem Speichern bekommst du einen Link. Wer ihn aufruft (z. B. ein iPhone-Kurzbefehl), startet die Routine; mitgeschickter Text geht an den Teammate. Am sichersten mit Methode POST; die Vorschau in Messengern startet ihn nicht.</p>}

      {mode === 'daily' ? (
        <>
          <label className="field">Uhrzeit<input type="time" value={time} onChange={(e) => setTime(e.target.value)} /></label>
          <div className="day-chips">
            {DAYS.map((d) => (
              <button key={d.id} className={`chip ${days.includes(d.id) ? 'on' : ''}`} onClick={() => toggleDay(d.id)}>{d.label}</button>
            ))}
          </div>
          <p className="muted">{days.length === 0 ? 'Keine Auswahl = jeden Tag.' : ''}</p>
        </>
      ) : mode !== 'interval' ? null : (
        <div className="two">
          <label className="field">Alle<input type="number" min={1} value={every} onChange={(e) => setEvery(Number(e.target.value))} /></label>
          <label className="field">
            Einheit
            <select value={unit} onChange={(e) => setUnit(e.target.value as 'min' | 'h')}>
              <option value="min">Minuten</option>
              <option value="h">Stunden</option>
            </select>
          </label>
        </div>
      )}

      <div className="actions">
        <span className="grow" />
        <button className="secondary" onClick={props.onClose}>Abbrechen</button>
        <button disabled={!name.trim() || !prompt.trim()} onClick={() => props.onSave({ name, prompt, schedule })}>Speichern</button>
      </div>
    </Modal>
  )
}
