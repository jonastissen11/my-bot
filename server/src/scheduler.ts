import { db, type Bot, type Routine } from './db.js'
import { dmChatOf } from './chats.js'
import { isRunning, startRound } from './runs.js'
import { nextRun } from './schedule.js'
import { parseSchedule } from './routines.js'
import { changed } from './events.js'

const TICK_MS = 15_000

/**
 * Startet eine Routine: Ihre Aufgabe wird als Nachricht in den Chat des Bots gesendet, und der Bot arbeitet im Hintergrund.
 * Gibt false zurück, wenn der Bot gerade beschäftigt ist.
 */
export function runRoutine(routine: Routine, userName: () => string): { started: boolean; reason?: string } {
  const bot = db.prepare('SELECT * FROM bots WHERE id = ?').get(routine.bot_id) as unknown as Bot | undefined
  const chat = bot && dmChatOf(bot.id)
  if (!bot || !chat) return { started: false, reason: 'Bot nicht gefunden' }
  if (isRunning(chat.id)) return { started: false, reason: 'Der Bot ist gerade beschäftigt' }

  const now = Date.now()
  const schedule = parseSchedule(routine)
  db.prepare("UPDATE routines SET last_run_at = ?, next_run_at = ?, last_status = 'läuft' WHERE id = ?").run(now, nextRun(schedule), routine.id)
  changed()

  startRound({
    chat,
    bots: [bot],
    content: routine.prompt,
    userName: userName(),
    source: `routine:${routine.name}`,
    to: bot.id,
    label: routine.name,
    onFinish: ({ ok, error }) => {
      db.prepare('UPDATE routines SET last_status = ? WHERE id = ?').run(ok ? 'ok' : `Fehler: ${error}`.slice(0, 200), routine.id)
      changed()
    },
  })
  return { started: true }
}

/** Prüft regelmäßig, ob Routinen fällig sind. Überfällige Routinen (z. B. weil der PC aus war) laufen einmal nach. */
export function startScheduler(userName: () => string): void {
  const tick = () => {
    const due = db
      .prepare('SELECT * FROM routines WHERE enabled = 1 AND next_run_at IS NOT NULL AND next_run_at <= ? ORDER BY next_run_at')
      .all(Date.now()) as unknown as Routine[]
    for (const routine of due) runRoutine(routine, userName)
  }
  setInterval(tick, TICK_MS).unref()
  setTimeout(tick, 3000).unref()
}
