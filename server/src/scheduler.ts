import { db, type Bot, type Routine } from './db.js'
import { dmChatOf } from './chats.js'
import { isRunning, startRound } from './runs.js'
import { nextRun } from './schedule.js'
import { deleteFinishedOnce, lateness, parseSchedule } from './routines.js'
import { changed } from './events.js'

const TICK_MS = 15_000
/** Ereignisse für einen beschäftigten Bot warten so lange, dann verfallen sie. */
const PENDING_MAX_MS = 30 * 60_000

/** Ereignis-Routinen (neue Mail, Termin, Link), deren Bot gerade arbeitete: laufen an, sobald er frei ist. */
/** Fällige Routinen, die schon einmal wegen eines beschäftigten Bots warten mussten (für den Grund der Verspätung). */
const waited = new Set<string>()

const pending: { routineId: string; extra: string; since: number }[] = []

/**
 * Startet eine Routine: Ihre Aufgabe (bei Ereignissen mit den Angaben dazu, `extra`) wird als Nachricht in den Chat des Bots
 * gesendet, und der Bot arbeitet im Hintergrund. Gibt false zurück, wenn der Bot gerade beschäftigt ist.
 */
export function runRoutine(routine: Routine, userName: () => string, extra = '', dueAt?: number): { started: boolean; reason?: string } {
  const bot = db.prepare('SELECT * FROM bots WHERE id = ?').get(routine.bot_id) as unknown as Bot | undefined
  const chat = bot && dmChatOf(bot.id)
  if (!bot || !chat) return { started: false, reason: 'Bot nicht gefunden' }
  if (isRunning(chat.id)) {
    if (dueAt !== undefined) waited.add(routine.id)
    return { started: false, reason: 'Der Bot ist gerade beschäftigt' }
  }

  const now = Date.now()
  // Nur Zeitpläne kommen mit Fälligkeit (dueAt); „Jetzt ausführen“ und Ereignisse sind nie verspätet
  const late = dueAt !== undefined ? lateness(dueAt, now, waited.has(routine.id)) : null
  waited.delete(routine.id)
  const schedule = parseSchedule(routine)
  // Einmalige Routinen sind erledigt, sobald ihr Zeitpunkt da ist: Sie schalten sich ab und werden nach einem
  // erfolgreichen Lauf gelöscht. „Jetzt ausführen“ vor dem Termin lässt sie stehen.
  const next = nextRun(schedule)
  const onceDone = schedule.type === 'once' && next === null
  db.prepare("UPDATE routines SET last_run_at = ?, next_run_at = ?, last_status = 'läuft', last_late = ?, enabled = ? WHERE id = ?").run(
    now,
    next,
    late ? JSON.stringify(late) : '',
    onceDone ? 0 : routine.enabled,
    routine.id,
  )
  changed()

  startRound({
    chat,
    bots: [bot],
    content: extra ? `${routine.prompt}\n\n${extra}` : routine.prompt,
    userName: userName(),
    source: `routine:${routine.name}`,
    to: bot.id,
    label: routine.name,
    late: late ? JSON.stringify(late) : undefined,
    onFinish: ({ ok, error }) => {
      db.prepare('UPDATE routines SET last_status = ? WHERE id = ?').run(ok ? 'ok' : `Fehler: ${error}`.slice(0, 200), routine.id)
      // Bei einem Fehler bleibt sie (pausiert) stehen, damit man sieht, was schiefging
      if (ok && onceDone) deleteFinishedOnce(routine.id)
      changed()
    },
  })
  return { started: true }
}

/** Startet eine Ereignis-Routine jetzt oder, wenn ihr Bot beschäftigt ist, sobald er frei ist. */
export function triggerRoutine(routine: Routine, userName: () => string, extra: string): void {
  if (!routine.enabled) return
  if (!runRoutine(routine, userName, extra).started) pending.push({ routineId: routine.id, extra, since: Date.now() })
}

/** Prüft regelmäßig, ob Routinen fällig sind. Überfällige Routinen (z. B. weil der PC aus war) laufen einmal nach. */
export function startScheduler(userName: () => string): void {
  const tick = () => {
    const due = db
      .prepare('SELECT * FROM routines WHERE enabled = 1 AND next_run_at IS NOT NULL AND next_run_at <= ? ORDER BY next_run_at')
      .all(Date.now()) as unknown as Routine[]
    for (const routine of due) runRoutine(routine, userName, '', routine.next_run_at!)
    // Wartende Ereignisse nachholen
    for (const p of pending.splice(0)) {
      const routine = db.prepare('SELECT * FROM routines WHERE id = ?').get(p.routineId) as unknown as Routine | undefined
      if (!routine?.enabled || Date.now() - p.since > PENDING_MAX_MS) continue
      if (!runRoutine(routine, userName, p.extra).started) pending.push(p)
    }
  }
  setInterval(tick, TICK_MS).unref()
  setTimeout(tick, 3000).unref()
}
