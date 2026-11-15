import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { DATA_DIR } from './db.js'

// Zustand des nächtlichen Backups (scripts/backup.sh schreibt data/backup-status.json).
// Ist es fehlgeschlagen oder zu alt, erscheint unter „Heute“ ein Hinweis. Ohne Datei ist kein Backup eingerichtet: kein Hinweis.

export interface BackupStatus {
  status: 'ok' | 'fehler'
  at: number
  message: string
  warnings?: number
  copy?: string
}

const DAY = 24 * 60 * 60 * 1000
/** Ab so alt gilt das letzte Backup als ausgefallen (der Zeitplan läuft jede Nacht). */
export const STALE_DAYS = 3

export function backupStatus(file = join(DATA_DIR, 'backup-status.json')): BackupStatus | null {
  try {
    const s = JSON.parse(readFileSync(file, 'utf8')) as BackupStatus
    return s && (s.status === 'ok' || s.status === 'fehler') && typeof s.at === 'number' ? s : null
  } catch {
    return null
  }
}

/** Hinweis für „Heute“ oder null, wenn alles gut ist. */
export function backupNotice(s: BackupStatus | null, now = Date.now()): string | null {
  if (!s) return null
  const date = new Date(s.at).toLocaleDateString('de-DE', { day: 'numeric', month: 'long' })
  if (s.status === 'fehler') return `Das Backup vom ${date} hat nicht geklappt: ${s.message}`
  const days = Math.floor((now - s.at) / DAY)
  if (days >= STALE_DAYS) return `Das letzte Backup ist ${days} Tage alt (${date}). Läuft der nächtliche Zeitplan noch?`
  return null
}
