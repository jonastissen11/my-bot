import { db, type Routine } from './db.js'
import { appToken } from './apps/store.js'
import { googleApiFor } from './apps/google.js'
import { parseSchedule } from './routines.js'
import { getSetting, setSetting, userName } from './settings.js'
import { triggerRoutine } from './scheduler.js'

// Wächter für Ereignis-Routinen und den Rundgang des Hauptbots (proactive.ts):
// - Gmail: neue Mails im Posteingang (über die Änderungsliste von Gmail, ohne alles neu zu lesen)
// - Kalender: Termine, die bald beginnen
// Beide laufen nur, wenn die App verbunden ist. Sie merken sich, was neu war, damit der Hauptbot es beim Rundgang sieht.

const WATCH_MS = 2 * 60_000

export interface NewMail {
  id: string
  from: string
  subject: string
  snippet: string
  at: number
}

/** Neue Mails seit dem letzten Rundgang des Hauptbots (höchstens 40). */
const unseenMails: NewMail[] = []
export const takeNewMails = (): NewMail[] => unseenMails.splice(0)

const routinesOfType = (type: string): Routine[] =>
  (db.prepare('SELECT * FROM routines WHERE enabled = 1').all() as unknown as Routine[]).filter((r) => parseSchedule(r).type === type)

const header = (msg: any, name: string): string =>
  (msg.payload?.headers ?? []).find((h: { name: string }) => h.name.toLowerCase() === name.toLowerCase())?.value ?? ''

const describeMails = (mails: NewMail[]) =>
  mails.map((m) => `- Von ${m.from} · Betreff: ${m.subject || '(ohne Betreff)'} · ${m.snippet.slice(0, 160)} (Mail-id ${m.id})`).join('\n')

/** Prüft Gmail auf neue Mails im Posteingang und startet passende Routinen. */
/** Läuft der Wächter schon (Takt und Rundgang gleichzeitig), bekommt der zweite Aufruf dasselbe Ergebnis, sonst feuern Mail-Routinen doppelt. */
let gmailCheck: Promise<NewMail[]> | null = null

export function checkGmail(): Promise<NewMail[]> {
  gmailCheck ??= checkGmailNow().finally(() => (gmailCheck = null))
  return gmailCheck
}

async function checkGmailNow(): Promise<NewMail[]> {
  const token = await appToken('gmail')
  if (!token) return []
  const api = googleApiFor(token)
  const last = getSetting('gmail:historyId')
  if (!last) {
    // Erster Lauf: nur den Stand merken, alte Mails sind nicht „neu“
    setSetting('gmail:historyId', String((await api('GET', '/gmail/v1/users/me/profile')).historyId))
    return []
  }
  let history: any
  try {
    history = await api('GET', '/gmail/v1/users/me/history', { query: { startHistoryId: last, historyTypes: 'messageAdded', labelId: 'INBOX', maxResults: 100 } })
  } catch (e) {
    // Zu alter Stand (Gmail hält die Liste nur eine Weile): neu anfangen
    if (/404/.test(String(e))) setSetting('gmail:historyId', String((await api('GET', '/gmail/v1/users/me/profile')).historyId))
    return []
  }
  setSetting('gmail:historyId', String(history.historyId ?? last))
  const ids = [
    ...new Set(
      (history.history ?? [])
        .flatMap((h: any) => h.messagesAdded ?? [])
        .map((a: any) => a.message)
        .filter((m: any) => (m.labelIds ?? []).includes('INBOX') && !(m.labelIds ?? []).some((l: string) => l === 'SENT' || l === 'DRAFT'))
        .map((m: any) => m.id as string),
    ),
  ].slice(0, 20) as string[]
  if (!ids.length) return []
  const mails: NewMail[] = []
  for (const id of ids) {
    const msg = await api('GET', `/gmail/v1/users/me/messages/${id}`, { query: { format: 'metadata', metadataHeaders: ['From', 'Subject'] } }).catch(() => null)
    if (msg) mails.push({ id, from: header(msg, 'From'), subject: header(msg, 'Subject'), snippet: msg.snippet ?? '', at: Date.now() })
  }
  unseenMails.push(...mails)
  unseenMails.splice(0, Math.max(0, unseenMails.length - 40))

  for (const routine of routinesOfType('mail')) {
    const schedule = parseSchedule(routine)
    let matching = mails
    if (schedule.type === 'mail' && schedule.query) {
      // Passt die Mail zur Gmail-Suche der Routine? Gmail selbst fragen, damit die Suche genau wie im Gmail-Suchfeld wirkt.
      const found = await api('GET', '/gmail/v1/users/me/messages', { query: { q: `(${schedule.query}) newer_than:2d`, maxResults: 100 } }).catch(() => ({}))
      const hit = new Set(((found as any).messages ?? []).map((m: any) => m.id))
      matching = mails.filter((m) => hit.has(m.id))
    }
    if (matching.length) triggerRoutine(routine, userName, `Auslöser: ${matching.length === 1 ? 'neue Mail' : `${matching.length} neue Mails`}\n${describeMails(matching)}`)
  }
  return mails
}

export interface UpcomingEvent {
  id: string
  title: string
  start: number
  end: number
  location: string
}

/** Termine der nächsten `hours` Stunden aus allen ausgewählten Kalendern (ohne ganztägige). */
export async function upcomingEvents(hours: number): Promise<UpcomingEvent[]> {
  const token = await appToken('gcal')
  if (!token) return []
  const api = googleApiFor(token)
  const now = Date.now()
  const cals = ((await api('GET', '/calendar/v3/users/me/calendarList')).items ?? []).filter((c: any) => c.primary || c.selected)
  const out: UpcomingEvent[] = []
  for (const c of cals) {
    const res = await api('GET', `/calendar/v3/calendars/${encodeURIComponent(c.id)}/events`, {
      query: { timeMin: new Date(now - 60_000).toISOString(), timeMax: new Date(now + hours * 3_600_000).toISOString(), singleEvents: 'true', orderBy: 'startTime', maxResults: 50 },
    }).catch(() => ({ items: [] }))
    for (const ev of res.items ?? []) {
      if (!ev.start?.dateTime || ev.status === 'cancelled') continue
      out.push({ id: ev.id, title: ev.summary || '(ohne Titel)', start: Date.parse(ev.start.dateTime), end: Date.parse(ev.end?.dateTime ?? ev.start.dateTime), location: ev.location ?? '' })
    }
  }
  return out.sort((a, b) => a.start - b.start)
}

const time = (ms: number) => new Date(ms).toLocaleString('de-DE', { weekday: 'short', day: 'numeric', month: 'numeric', hour: '2-digit', minute: '2-digit' })
export const describeEvents = (events: UpcomingEvent[]) =>
  events.map((e) => `- ${time(e.start)}–${new Date(e.end).toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' })} · ${e.title}${e.location ? ` · ${e.location}` : ''}`).join('\n')

/** Startet „vor Terminen“-Routinen, sobald ein Termin in ihren Vorlauf rückt (jeder Termin nur einmal je Routine). */
async function checkCalendar(): Promise<void> {
  const routines = routinesOfType('calendar')
  if (!routines.length) return
  const longest = Math.max(...routines.map((r) => { const s = parseSchedule(r); return s.type === 'calendar' ? s.minutesBefore : 0 }))
  const events = await upcomingEvents(longest / 60 + 0.1)
  const fired = new Set<string>(JSON.parse(getSetting('calendar:fired') ?? '[]'))
  const now = Date.now()
  for (const routine of routines) {
    const s = parseSchedule(routine)
    if (s.type !== 'calendar') continue
    for (const ev of events) {
      const key = `${routine.id}|${ev.id}|${ev.start}`
      if (fired.has(key) || ev.start - s.minutesBefore * 60_000 > now || ev.start < now - 5 * 60_000) continue
      fired.add(key)
      triggerRoutine(routine, userName, `Auslöser: Termin ${s.minutesBefore ? `in ${Math.max(0, Math.round((ev.start - now) / 60_000))} Minuten` : 'beginnt jetzt'}\n${describeEvents([ev])}`)
    }
  }
  // Nur die letzten Tage merken
  setSetting('calendar:fired', JSON.stringify([...fired].filter((k) => Number(k.split('|')[2]) > now - 2 * 86_400_000)))
}

/** Startet beide Wächter. Fehler (z. B. kein Netz) werden beim nächsten Durchlauf erneut versucht. */
export function startTriggers(): void {
  const tick = async () => {
    await checkGmail().catch((e) => console.warn('Gmail-Wächter:', e instanceof Error ? e.message : e))
    await checkCalendar().catch((e) => console.warn('Kalender-Wächter:', e instanceof Error ? e.message : e))
  }
  setInterval(() => void tick(), WATCH_MS).unref()
  setTimeout(() => void tick(), 20_000).unref()
}
