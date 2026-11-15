import { useEffect, useMemo, useState } from 'react'
import { api, type Bot, type Routine } from './api'
import { Avatar } from './Avatar'
import { Icon } from './icons'
import { RoutineDetails, RoutineDialog } from './RoutinesTab'

// Alle Routinen aller Bots als Wochenplan: was wann läuft, auf einen Blick statt pro Bot einzeln.
// Feste Uhrzeiten und einmalige Termine stehen am Tag, Abstände („alle 30 Minuten“) und Ereignisse (Mail, Termin, Link) darunter.

const DAY_LABELS = ['Montag', 'Dienstag', 'Mittwoch', 'Donnerstag', 'Freitag', 'Samstag', 'Sonntag']

/** Montag 0:00 der Woche, in der `d` liegt (plus `offset` Wochen). */
export function weekStart(d = new Date(), offset = 0): Date {
  const start = new Date(d.getFullYear(), d.getMonth(), d.getDate())
  start.setDate(start.getDate() - ((start.getDay() + 6) % 7) + offset * 7)
  return start
}

export interface PlanEntry {
  routine: Routine
  time: string
}

/** Was an jedem der sieben Tage ab `start` (Montag) läuft, nach Uhrzeit sortiert. */
export function weekPlan(routines: Routine[], start: Date): PlanEntry[][] {
  const days: PlanEntry[][] = Array.from({ length: 7 }, () => [])
  for (const r of routines) {
    const s = r.schedule
    if (s.type === 'daily') {
      for (let i = 0; i < 7; i++) {
        const weekday = (i + 1) % 7 // 0 = Montag → getDay() 1
        if (s.days.length === 0 || s.days.includes(weekday)) days[i].push({ routine: r, time: s.time })
      }
    } else if (s.type === 'once') {
      const [date, time] = s.at.split('T')
      const [y, m, d] = date.split('-').map(Number)
      const i = Math.round((new Date(y, m - 1, d).getTime() - start.getTime()) / 86_400_000)
      if (i >= 0 && i < 7) days[i].push({ routine: r, time })
    }
  }
  for (const day of days) day.sort((a, b) => a.time.localeCompare(b.time) || a.routine.name.localeCompare(b.routine.name))
  return days
}

export function RoutinePlan(props: { bots: Bot[]; revision: number; onOpenChat: (chatId: string) => void; chatOf: (botId: string) => string | undefined; onBack?: () => void }) {
  const [routines, setRoutines] = useState<Routine[] | null>(null)
  const [error, setError] = useState('')
  const [offset, setOffset] = useState(0)
  const [open, setOpen] = useState<string | null>(null)
  const [editing, setEditing] = useState<Routine | null>(null)

  const load = () => api.allRoutines().then(setRoutines).catch((e: Error) => setError(e.message))
  useEffect(() => {
    load()
  }, [props.revision])

  const act = async (fn: () => Promise<unknown>) => {
    setError('')
    try {
      await fn()
      await load()
    } catch (e) {
      setError((e as Error).message)
    }
  }

  const start = weekStart(new Date(), offset)
  const plan = useMemo(() => (routines ? weekPlan(routines, start) : []), [routines, start.getTime()])
  const bot = (id: string) => props.bots.find((b) => b.id === id)
  const todayIndex = offset === 0 ? (new Date().getDay() + 6) % 7 : -1

  if (!routines) return <div className="empty">{error || 'Lade …'}</div>
  const repeating = routines.filter((r) => r.schedule.type === 'interval')
  const events = routines.filter((r) => r.event)
  const shown = routines.find((r) => r.id === open)
  const end = new Date(start)
  end.setDate(end.getDate() + 6)
  const range = `${start.toLocaleDateString('de-DE', { day: 'numeric', month: 'short' })} bis ${end.toLocaleDateString('de-DE', { day: 'numeric', month: 'short' })}`

  const entry = (r: Routine, time?: string, key?: string) => {
    const b = bot(r.botId)
    return (
      <button key={key ?? r.id} className={`plan-item ${r.enabled ? '' : 'off'}`} onClick={() => setOpen(r.id)} title={r.scheduleText}>
        {time && <span className="plan-time">{time}</span>}
        {b && <Avatar bot={b} size={20} />}
        <span className="plan-name">{r.name}</span>
        {!r.enabled && <span className="plan-off">pausiert</span>}
      </button>
    )
  }

  return (
    <div className="today plan">
      <header className="today-head">
        {props.onBack && (
          <button className="icon" onClick={props.onBack} aria-label="Zurück" title="Zurück"><Icon name="back" /></button>
        )}
        <div className="grow">
          <h1>Routinen</h1>
          <p className="muted">{routines.length === 0 ? 'Noch keine Routinen' : `${routines.length} Routine${routines.length === 1 ? '' : 'n'} aller Bots`}</p>
        </div>
        <div className="plan-nav">
          <button className="icon" aria-label="Woche davor" title="Woche davor" onClick={() => setOffset(offset - 1)}><Icon name="back" size={16} /></button>
          <button className="pill-btn small" onClick={() => setOffset(0)} disabled={offset === 0}>{offset === 0 ? 'Diese Woche' : range}</button>
          <button className="icon" aria-label="Woche danach" title="Woche danach" onClick={() => setOffset(offset + 1)}><Icon name="next" size={16} /></button>
        </div>
      </header>

      {error && <div className="banner">{error}</div>}
      {routines.length === 0 && (
        <p className="muted">Schreib einem Bot zum Beispiel „Schick mir jeden Morgen um 8 eine Zusammenfassung“. Seine Routinen erscheinen dann hier.</p>
      )}

      {routines.length > 0 && (
        <div className="plan-week">
          {plan.map((day, i) => {
            const date = new Date(start)
            date.setDate(date.getDate() + i)
            return (
              <section key={i} className={`plan-day ${i === todayIndex ? 'today-col' : ''}`}>
                <h3>
                  {DAY_LABELS[i].slice(0, 2)} <span className="muted">{date.getDate()}.{date.getMonth() + 1}.</span>
                </h3>
                <div className="plan-items">
                  {day.length ? day.map((e, j) => entry(e.routine, e.time, `${e.routine.id}-${j}`)) : <span className="plan-empty">–</span>}
                </div>
              </section>
            )
          })}
        </div>
      )}

      {repeating.length > 0 && (
        <section>
          <h3>Regelmäßig</h3>
          {repeating.map((r) => (
            <div key={r.id} className="plan-row">
              {entry(r)}
              <span className="muted">{r.scheduleText}</span>
            </div>
          ))}
        </section>
      )}

      {events.length > 0 && (
        <section>
          <h3>Bei Ereignis</h3>
          {events.map((r) => (
            <div key={r.id} className="plan-row">
              {entry(r)}
              <span className="muted">{r.scheduleText}</span>
            </div>
          ))}
        </section>
      )}

      {shown && !editing && (
        <RoutineDetails
          routine={shown}
          onClose={() => setOpen(null)}
          onRun={() => {
            act(() => api.runRoutine(shown.id))
            const chat = props.chatOf(shown.botId)
            if (chat) props.onOpenChat(chat)
          }}
          onEdit={() => setEditing(shown)}
          onDelete={() => confirm(`Routine „${shown.name}“ löschen?`) && act(async () => {
            await api.deleteRoutine(shown.id)
            setOpen(null)
          })}
        />
      )}
      {editing && (
        <RoutineDialog
          routine={editing}
          onClose={() => setEditing(null)}
          onSave={(data) =>
            act(async () => {
              await api.updateRoutine(editing.id, data)
              setEditing(null)
            })
          }
        />
      )}
    </div>
  )
}
