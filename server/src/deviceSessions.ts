import { createHash, randomBytes, randomUUID } from 'node:crypto'
import { db } from './db.js'

// Angemeldete Geräte: Jedes Gerät bekommt bei der Anmeldung einen eigenen Sitzungs-Schlüssel statt des einen Hauptschlüssels.
// So lässt sich ein verlorenes Handy in den Einstellungen einzeln abmelden, ohne alle anderen Geräte und die Routine-Links
// zu verlieren. Gespeichert wird nur ein Fingerabdruck (SHA-256), nie der Schlüssel selbst.
// Geräte, die noch mit dem Hauptschlüssel angemeldet sind, bekommen beim nächsten Aufruf automatisch eine eigene Sitzung.

db.exec(`
CREATE TABLE IF NOT EXISTS device_sessions (
  id TEXT PRIMARY KEY,
  hash TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  last_seen INTEGER NOT NULL
)`)

export interface DeviceSession {
  id: string
  name: string
  created_at: number
  last_seen: number
}

/** Seltener speichern, wann ein Gerät zuletzt da war (nicht bei jeder Anfrage). */
const SEEN_EVERY_MS = 5 * 60_000

const fingerprint = (token: string) => createHash('sha256').update(token).digest('hex')

/** Ein lesbarer Name aus der Browser-Kennung, z. B. „iPhone“, „Windows-App“, „Mac (Safari)“. */
export function deviceName(userAgent = ''): string {
  const ua = userAgent
  const app = /Electron|MyBot/i.test(ua)
  if (/iPhone/.test(ua)) return 'iPhone'
  if (/iPad/.test(ua)) return 'iPad'
  if (/Android/.test(ua)) return 'Android'
  const system = /Windows/.test(ua) ? 'Windows' : /Macintosh|Mac OS/.test(ua) ? 'Mac' : /Linux/.test(ua) ? 'Linux' : 'Gerät'
  if (app) return `${system}-App`
  const browser = /Edg\//.test(ua) ? 'Edge' : /Firefox\//.test(ua) ? 'Firefox' : /Chrome\//.test(ua) ? 'Chrome' : /Safari\//.test(ua) ? 'Safari' : 'Browser'
  return `${system} (${browser})`
}

/** Neue Sitzung für ein Gerät; liefert den Schlüssel fürs Cookie (nur dieses eine Mal im Klartext). */
export function createSession(userAgent?: string, now = Date.now()): string {
  const token = randomBytes(32).toString('hex')
  db.prepare('INSERT INTO device_sessions (id, hash, name, created_at, last_seen) VALUES (?, ?, ?, ?, ?)').run(randomUUID(), fingerprint(token), deviceName(userAgent), now, now)
  return token
}

/** Gehört der Schlüssel zu einer gültigen Sitzung? Merkt sich dabei, wann das Gerät zuletzt da war. Liefert die Sitzungs-id. */
export function sessionOf(token: string | undefined, now = Date.now()): string | null {
  if (!token || !/^[0-9a-f]{64}$/.test(token)) return null
  const row = db.prepare('SELECT id, last_seen FROM device_sessions WHERE hash = ?').get(fingerprint(token)) as { id: string; last_seen: number } | undefined
  if (!row) return null
  if (now - row.last_seen > SEEN_EVERY_MS) db.prepare('UPDATE device_sessions SET last_seen = ? WHERE id = ?').run(now, row.id)
  return row.id
}

export const listSessions = (): DeviceSession[] =>
  db.prepare('SELECT id, name, created_at, last_seen FROM device_sessions ORDER BY last_seen DESC').all() as unknown as DeviceSession[]

export const removeSession = (id: string): boolean => db.prepare('DELETE FROM device_sessions WHERE id = ?').run(id).changes > 0

export const renameSession = (id: string, name: string): boolean =>
  db.prepare('UPDATE device_sessions SET name = ? WHERE id = ?').run(name.trim().slice(0, 40) || 'Gerät', id).changes > 0

/** Alle anderen Geräte abmelden (z. B. nach einem verlorenen Handy). */
export const removeOtherSessions = (keepId: string | null): number =>
  Number(db.prepare('DELETE FROM device_sessions WHERE id != ?').run(keepId ?? '').changes)
