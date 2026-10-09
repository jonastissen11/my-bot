import { randomUUID } from 'node:crypto'
import { db, type Routine } from './db.js'
import { describeSchedule, isEventSchedule, nextRun, scheduleFromAttrs, validateSchedule, type Schedule } from './schedule.js'
import { changed } from './events.js'
import { webhookKey } from './auth.js'

/** Öffentliche Adresse des Servers (für Links, die von außen aufgerufen werden). */
export const publicUrl = () => (process.env.PUBLIC_URL?.trim() || `http://127.0.0.1:${process.env.PORT || 3001}`).replace(/\/+$/, '')

export const parseSchedule = (r: Pick<Routine, 'schedule'>): Schedule => JSON.parse(r.schedule) as Schedule

/** API-Form einer Routine mit lesbarem Zeitplan. */
export function routineView(r: Routine) {
  const schedule = parseSchedule(r)
  return {
    id: r.id,
    botId: r.bot_id,
    name: r.name,
    prompt: r.prompt,
    schedule,
    scheduleText: describeSchedule(schedule),
    /** Läuft bei Ereignissen (Mail, Termin, Link) statt nach Uhr. */
    event: isEventSchedule(schedule),
    /** Nur bei „per Link“: diesen Link aufrufen (GET oder POST, Text im Inhalt geht an den Bot). */
    webhookUrl: schedule.type === 'webhook' ? `${publicUrl()}/api/hooks/${r.id}?key=${webhookKey(r.id)}` : null,
    enabled: !!r.enabled,
    nextRunAt: r.enabled ? r.next_run_at : null,
    lastRunAt: r.last_run_at,
    lastStatus: r.last_status,
  }
}

export function createRoutine(botId: string, name: string, prompt: string, scheduleInput: unknown): Routine {
  const schedule = validateSchedule(scheduleInput)
  if (!name.trim()) throw new Error('Name fehlt')
  if (!prompt.trim()) throw new Error('Aufgabe fehlt')
  const id = randomUUID()
  db.prepare(
    'INSERT INTO routines (id, bot_id, name, prompt, schedule, enabled, next_run_at, created_at) VALUES (?,?,?,?,?,1,?,?)',
  ).run(id, botId, name.trim().slice(0, 80), prompt.trim(), JSON.stringify(schedule), nextRun(schedule), Date.now())
  changed()
  return db.prepare('SELECT * FROM routines WHERE id = ?').get(id) as unknown as Routine
}

export function updateRoutine(
  id: string,
  patch: { name?: string; prompt?: string; schedule?: unknown; enabled?: boolean },
): Routine | undefined {
  const current = db.prepare('SELECT * FROM routines WHERE id = ?').get(id) as unknown as Routine | undefined
  if (!current) return undefined
  const schedule = patch.schedule !== undefined ? validateSchedule(patch.schedule) : parseSchedule(current)
  const enabled = patch.enabled ?? !!current.enabled
  const name = (patch.name ?? current.name).trim()
  const prompt = (patch.prompt ?? current.prompt).trim()
  if (!name || !prompt) throw new Error('Name und Aufgabe dürfen nicht leer sein')
  // Neuer Zeitplan oder wieder eingeschaltet: nächsten Termin neu berechnen.
  const reschedule = patch.schedule !== undefined || (patch.enabled === true && !current.enabled)
  db.prepare('UPDATE routines SET name = ?, prompt = ?, schedule = ?, enabled = ?, next_run_at = ? WHERE id = ?').run(
    name, prompt, JSON.stringify(schedule), enabled ? 1 : 0, reschedule ? nextRun(schedule) : current.next_run_at, id,
  )
  changed()
  return db.prepare('SELECT * FROM routines WHERE id = ?').get(id) as unknown as Routine
}

/** Was ein Bot mit einer seiner Routinen tun will (Werkzeug routine_aendern). */
export interface RoutineEdit {
  name: string
  action: 'pausieren' | 'fortsetzen' | 'loeschen' | 'aendern'
  /** Neuer Zeitplan wie bei routine_anlegen (at, days, every, once, on, query, before); leer = Zeitplan bleibt. */
  attrs: Record<string, string>
  prompt?: string
  newName?: string
}

export const routinesOf = (botId: string): Routine[] =>
  db.prepare('SELECT * FROM routines WHERE bot_id = ? ORDER BY created_at').all(botId) as unknown as Routine[]

/** Führt die Änderung aus, nur an Routinen dieses Bots. Gibt eine kurze Beschreibung zurück oder wirft einen verständlichen Fehler. */
export function applyRoutineEdit(botId: string, edit: RoutineEdit): string {
  const wanted = edit.name.trim().toLowerCase()
  const routine = routinesOf(botId).find((r) => r.name.trim().toLowerCase() === wanted)
  if (!routine) throw new Error(`Du hast keine Routine „${edit.name}“`)
  switch (edit.action) {
    case 'pausieren':
      updateRoutine(routine.id, { enabled: false })
      return `Routine pausiert: ${routine.name}`
    case 'fortsetzen':
      updateRoutine(routine.id, { enabled: true })
      return `Routine läuft wieder: ${routine.name}`
    case 'loeschen':
      db.prepare('DELETE FROM routines WHERE id = ?').run(routine.id)
      changed()
      return `Routine gelöscht: ${routine.name}`
    case 'aendern': {
      const schedule = Object.keys(edit.attrs).length ? scheduleFromAttrs(edit.attrs) : undefined
      if (!schedule && !edit.prompt && !edit.newName) throw new Error('Es fehlt, was sich ändern soll (Zeit, Aufgabe oder Name)')
      const updated = updateRoutine(routine.id, { schedule, prompt: edit.prompt, name: edit.newName })!
      return `Routine geändert: ${updated.name} (${describeSchedule(parseSchedule(updated))})`
    }
  }
}
