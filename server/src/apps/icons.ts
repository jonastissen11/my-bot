import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { DATA_DIR } from '../db.js'
import { CATALOG } from './store.js'

// Symbole der Apps im Marketplace: einmal vom Favicon-Dienst von Google holen und in data/app-icons speichern.
// Klappt das nicht (offline, unbekannte Seite), zeigt die Oberfläche stattdessen den Anfangsbuchstaben.

const DIR = join(DATA_DIR, 'app-icons')
const MAX_BYTES = 200_000
const RETRY_MS = 6 * 60 * 60_000
const failedAt = new Map<string, number>()

const isPng = (buf: Buffer) => buf.length > 8 && buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))

/** Liefert das Symbol einer App als PNG oder null. */
export async function appIcon(appId: string, fetchImpl: typeof fetch = fetch, now = Date.now()): Promise<Buffer | null> {
  const app = CATALOG.find((a) => a.id === appId)
  if (!app) return null
  const file = join(DIR, `${app.id}.png`)
  if (existsSync(file)) return readFileSync(file)
  const failed = failedAt.get(app.id)
  if (failed !== undefined && now - failed < RETRY_MS) return null
  try {
    const res = await fetchImpl(`https://www.google.com/s2/favicons?domain=${encodeURIComponent(app.domain)}&sz=128`, { signal: AbortSignal.timeout(10_000) })
    const buf = Buffer.from(await res.arrayBuffer())
    // Nur echte, kleine PNG-Dateien speichern (der Dienst liefert für unbekannte Seiten eine Weltkugel als 404)
    if (!res.ok || buf.length > MAX_BYTES || !isPng(buf)) throw new Error(`kein Symbol (${res.status})`)
    mkdirSync(DIR, { recursive: true })
    writeFileSync(file, buf)
    return buf
  } catch {
    failedAt.set(app.id, now)
    return null
  }
}
