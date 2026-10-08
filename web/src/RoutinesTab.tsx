import { useEffect, useState } from 'react'
import { api, type Routine, type Schedule } from './api'
import { Modal } from './Dialogs'

const DAYS = [
  { id: 1, label: 'Mo' }, { id: 2, label: 'Di' }, { id: 3, label: 'Mi' }, { id: 4, label: 'Do' },
  { id: 5, label: 'Fr' }, { id: 6, label: 'Sa' }, { id: 0, label: 'So' },
]

const pad = (n: number) => String(n).padStart(2, '0')

function formatWhen(ts: number | null): string {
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

/** Routinen eines Bots: Aufgaben, die er nach Zeitplan selbstständig im Hintergrund erledigt. */
export function RoutinesTab({ botId, revision }: { botId: string; revision: number }) {
  const [routines, setRoutines] = useState<Routine[] | null>(null)
  const [editing, setEditing] = useState<Routine | 'new' | null>(null)
  const [error, setError] = useState('')

  useEffect(() => {
    api.routines(botId).then(setRoutines).catch((e) => setError(e.message))
  }, [botId, revision])

  const act = async (fn: () => Promise<unknown>) => {
    setError('')
    try {
      await fn()
      setRoutines(await api.routines(botId))
    } catch (e) {
      setError((e as Error).message)
    }
  }

  if (!routines) return <p className="muted">{error || 'Lade …'}</p>

  return (
    <div className="routines">
      {routines.length === 0 && (
        <p className="muted">
          Noch keine Routinen. Du kannst dem Teammate auch einfach schreiben, z. B. „Schick mir jeden Morgen um 8 eine Zusammenfassung“.
        </p>
      )}

      {routines.map((r) => (
        <div key={r.id} className={`routine ${r.enabled ? '' : 'off'}`}>
          <div className="routine-head">
            <strong>{r.name}</strong>
            <label className="switch" title={r.enabled ? 'Ausschalten' : 'Einschalten'}>
              <input type="checkbox" checked={r.enabled} onChange={(e) => act(() => api.updateRoutine(r.id, { enabled: e.target.checked }))} />
              <span />
            </label>
          </div>
          <div className="muted routine-meta">
            {r.scheduleText}
            {r.enabled && r.nextRunAt ? ` · nächster Lauf ${formatWhen(r.nextRunAt)}` : ' · pausiert'}
          </div>
          <div className="routine-prompt">{r.prompt}</div>
          {r.lastRunAt && (
            <div className={`routine-last ${r.lastStatus.startsWith('Fehler') ? 'bad' : ''}`}>
              Zuletzt {formatWhen(r.lastRunAt)} · {r.lastStatus === 'ok' ? 'erledigt' : r.lastStatus}
            </div>
          )}
          <div className="routine-actions">
            <button className="pill-btn" onClick={() => act(() => api.runRoutine(r.id))}>▶ Jetzt ausführen</button>
            <button className="pill-btn" onClick={() => setEditing(r)}>Bearbeiten</button>
            <button
              className="pill-btn danger"
              onClick={() => confirm(`Routine „${r.name}“ löschen?`) && act(() => api.deleteRoutine(r.id))}
            >
              Löschen
            </button>
          </div>
        </div>
      ))}

      {error && <div className="banner">{error}</div>}
      <button className="pill-btn on add-routine" onClick={() => setEditing('new')}>＋ Neue Routine</button>

      {editing && (
        <RoutineDialog
          routine={editing === 'new' ? null : editing}
          onClose={() => setEditing(null)}
          onSave={(data) =>
            act(async () => {
              if (editing === 'new') await api.createRoutine(botId, data)
              else await api.updateRoutine(editing.id, data)
              setEditing(null)
            })
          }
        />
      )}
    </div>
  )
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
  const [mode, setMode] = useState<'daily' | 'interval'>(initial?.type ?? 'daily')
  const [time, setTime] = useState(initial?.type === 'daily' ? initial.time : '08:00')
  const [days, setDays] = useState<number[]>(initial?.type === 'daily' ? initial.days : [])
  const initialMinutes = initial?.type === 'interval' ? initial.minutes : 60
  const [every, setEvery] = useState(initialMinutes % 60 === 0 ? initialMinutes / 60 : initialMinutes)
  const [unit, setUnit] = useState<'min' | 'h'>(initialMinutes % 60 === 0 ? 'h' : 'min')

  const schedule: Schedule =
    mode === 'daily' ? { type: 'daily', time, days } : { type: 'interval', minutes: Math.max(1, Math.round(every)) * (unit === 'h' ? 60 : 1) }
  const toggleDay = (d: number) => setDays((cur) => (cur.includes(d) ? cur.filter((x) => x !== d) : [...cur, d]))

  return (
    <Modal title={routine ? 'Routine bearbeiten' : 'Neue Routine'} onClose={props.onClose}>
      <label className="field">Name<input value={name} onChange={(e) => setName(e.target.value)} placeholder="z. B. Morgenbriefing" autoFocus /></label>
      <label className="field">
        Aufgabe
        <textarea value={prompt} onChange={(e) => setPrompt(e.target.value)} rows={4} placeholder="Was soll der Teammate tun? Schreibe es so, dass es für sich allein verständlich ist." />
      </label>

      <div className="mode-switch">
        <button className={mode === 'daily' ? 'on' : ''} onClick={() => setMode('daily')}>Zu einer Uhrzeit</button>
        <button className={mode === 'interval' ? 'on' : ''} onClick={() => setMode('interval')}>In festem Abstand</button>
      </div>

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
      ) : (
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
