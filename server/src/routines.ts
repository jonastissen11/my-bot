import { randomUUID } from 'node:crypto'
import { db, type Routine } from './db.js'
import { describeSchedule, isEventSchedule, nextRun, parseOnce, scheduleFromAttrs, validateSchedule, type Schedule } from './schedule.js'
import { changed } from './events.js'
import { webhookKey } from './auth.js'

/** Öffentliche Adresse des Servers (für Links, die von außen aufgerufen werden). */
export const publicUrl = () => (process.env.PUBLIC_URL?.trim() || `http://127.0.0.1:${process.env.PORT || 3001}`).replace(/\/+$/, '')

export const parseSchedule = (r: Pick<Routine, 'schedule'>): Schedule => JSON.parse(r.schedule) as Schedule

/** Ab so viel Verspätung gilt eine Routine als verspätet (der Zeitgeber prüft alle 15 Sekunden). */
export const LATE_AFTER_MS = 90_000
/** Eine fällige Routine, die so lange nicht läuft, wartet sichtbar auf ihren Bot. */
export const WAITING_AFTER_MS = 45_000

/** Warum eine Routine zu spät kam: der Bot war beschäftigt, oder My Bot war nicht erreichbar (Server oder PC aus). */
export interface Late {
  scheduledAt: number
  reason: 'busy' | 'offline'
}

/** Verspätung einer Routine, die für `scheduledAt` geplant war und jetzt startet; null, wenn sie pünktlich ist. */
export function lateness(scheduledAt: number, startedAt: number, wasBusy: boolean): Late | null {
  if (startedAt - scheduledAt <= LATE_AFTER_MS) return null
  return { scheduledAt, reason: wasBusy ? 'busy' : 'offline' }
}

export function parseLate(text: string | null | undefined): Late | null {
  try {
    const v = JSON.parse(text || 'null')
    return v && typeof v.scheduledAt === 'number' && (v.reason === 'busy' || v.reason === 'offline') ? v : null
  } catch {
    return null
  }
}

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
    /** Der letzte Lauf kam später als geplant: {scheduledAt, reason} */
    lastLate: parseLate(r.last_late),
    /** Fällig, aber der Bot war beschäftigt: wartet auf ihn. */
    waiting: !!r.enabled && r.next_run_at !== null && r.next_run_at < Date.now() - WAITING_AFTER_MS && !isEventSchedule(schedule),
  }
}

/**
 * Nächster Lauf beim Anlegen oder Ändern. Einmalig mit einem Zeitpunkt, der gerade erst vorbei ist („erinnere mich um 9“
 * um 9:00:40), läuft sofort; liegt er weiter zurück, ist das ein Fehler statt einer Routine, die nie läuft.
 */
function firstRun(schedule: Schedule): number | null {
  const next = nextRun(schedule)
  if (schedule.type !== 'once' || next !== null) return next
  if (Date.now() - parseOnce(schedule.at) <= ONCE_GRACE_MS) return Date.now()
  throw new Error('Der Zeitpunkt liegt in der Vergangenheit')
}
const ONCE_GRACE_MS = 10 * 60_000

export function createRoutine(botId: string, name: string, prompt: string, scheduleInput: unknown): Routine {
  const schedule = validateSchedule(scheduleInput)
  if (!name.trim()) throw new Error('Name fehlt')
  if (!prompt.trim()) throw new Error('Aufgabe fehlt')
  const first = firstRun(schedule)
  const id = randomUUID()
  db.prepare(
    'INSERT INTO routines (id, bot_id, name, prompt, schedule, enabled, next_run_at, created_at) VALUES (?,?,?,?,?,1,?,?)',
  ).run(id, botId, name.trim().slice(0, 80), prompt.trim(), JSON.stringify(schedule), first, Date.now())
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
  const next = reschedule && enabled ? firstRun(schedule) : reschedule ? nextRun(schedule) : current.next_run_at
  db.prepare('UPDATE routines SET name = ?, prompt = ?, schedule = ?, enabled = ?, next_run_at = ? WHERE id = ?').run(
    name, prompt, JSON.stringify(schedule), enabled ? 1 : 0, next, id,
  )
  changed()
  return db.prepare('SELECT * FROM routines WHERE id = ?').get(id) as unknown as Routine
}

/** Nach einem Wechsel der Zeitzone: Routinen mit Uhrzeit laufen wieder zur eingestellten Ortszeit. */
export function rescheduleClockRoutines(): void {
  for (const r of db.prepare('SELECT * FROM routines WHERE enabled = 1').all() as unknown as Routine[]) {
    const schedule = parseSchedule(r)
    if (schedule.type !== 'daily' && schedule.type !== 'once') continue
    // Schon fällig (z. B. wartet auf den beschäftigten Bot): nicht verschieben, sonst fiele der Lauf aus
    if (r.next_run_at !== null && r.next_run_at <= Date.now()) continue
    db.prepare('UPDATE routines SET next_run_at = ? WHERE id = ?').run(nextRun(schedule), r.id)
  }
  changed()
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

/**
 * Löscht eine einmalige Routine nach ihrem Lauf, aber nur, wenn sie noch einmalig, abgeschaltet und ohne neuen Termin ist
 * (wurde sie währenddessen auf eine neue Zeit gestellt, bleibt sie). Gibt zurück, ob gelöscht wurde.
 */
export function deleteFinishedOnce(id: string): boolean {
  const routine = db.prepare('SELECT * FROM routines WHERE id = ?').get(id) as unknown as Routine | undefined
  if (!routine || routine.enabled) return false
  const schedule = parseSchedule(routine)
  if (schedule.type !== 'once' || nextRun(schedule) !== null) return false
  db.prepare('DELETE FROM routines WHERE id = ?').run(id)
  return true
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
      // Nur die Uhrzeit verschoben: Die bisherigen Tage bleiben („werktags 7:30“ → „werktags 8:00“, nicht „täglich“)
      const before = parseSchedule(routine)
      if (schedule?.type === 'daily' && !edit.attrs.days && before.type === 'daily') schedule.days = before.days
      if (!schedule && !edit.prompt && !edit.newName) throw new Error('Es fehlt, was sich ändern soll (Zeit, Aufgabe oder Name)')
      const updated = updateRoutine(routine.id, { schedule, prompt: edit.prompt, name: edit.newName })!
      return `Routine geändert: ${updated.name} (${describeSchedule(parseSchedule(updated))})`
    }
  }
}
