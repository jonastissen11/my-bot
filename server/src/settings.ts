import { db } from './db.js'

db.exec('CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL)')

export function getSetting(key: string): string | undefined {
  return (db.prepare('SELECT value FROM settings WHERE key = ?').get(key) as { value: string } | undefined)?.value
}

export function setSetting(key: string, value: string): void {
  db.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(key, value)
}

/** Wie die Bots dich ansprechen. Einstellbar in der App, sonst USER_NAME aus der Umgebung, sonst "Jonas". */
export const userName = (): string => getSetting('userName') || process.env.USER_NAME || 'Jonas'
