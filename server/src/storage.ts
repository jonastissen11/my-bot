import { existsSync, statfsSync } from 'node:fs'
import { lstat, readdir } from 'node:fs/promises'
import { join } from 'node:path'
import { DATA_DIR, db } from './db.js'
import { UPLOAD_DIR } from './uploads.js'
import { SHARED_DIR, WORKSPACES_DIR, botDir } from './memory.js'

// Speicher: wie viel Platz die Dateien der Bots, Uploads und die Datenbank belegen und wie voll die Platte ist.
// Das Zählen läuft im Hintergrund (Stück für Stück, ohne den Server anzuhalten) und wird 10 Minuten zwischengespeichert.
// Browser-Profile und Logins liegen in Docker-Volumes; die zählt My Bot hier nicht mit.

export interface StorageInfo {
  bots: { id: string; name: string; bytes: number }[]
  uploads: number
  shared: number
  database: number
  disk: { total: number; free: number } | null
  at: number
}

/** Ab so viel belegter Platte (Anteil) erscheint unter „Heute“ eine Warnung. */
export const DISK_WARN = 0.85
const CACHE_MS = 10 * 60_000

/** Größe eines Ordners in Bytes; folgt keinen Verknüpfungen, gibt zwischendurch den Server frei. */
export async function folderSize(dir: string): Promise<number> {
  let total = 0
  let count = 0
  const walk = async (d: string) => {
    let entries
    try {
      entries = await readdir(d, { withFileTypes: true })
    } catch {
      return
    }
    for (const e of entries) {
      const full = join(d, e.name)
      if (e.isDirectory()) await walk(full)
      else if (e.isFile()) {
        try {
          total += (await lstat(full)).size
        } catch {
          // gelöscht oder nicht lesbar
        }
        if (++count % 500 === 0) await new Promise((r) => setImmediate(r))
      }
    }
  }
  if (existsSync(dir)) await walk(dir)
  return total
}

export function diskInfo(dir = DATA_DIR): StorageInfo['disk'] {
  try {
    const s = statfsSync(dir)
    return { total: s.blocks * s.bsize, free: s.bavail * s.bsize }
  } catch {
    return null
  }
}

let cache: StorageInfo | null = null
let running: Promise<StorageInfo> | null = null

export function storageInfo(force = false): Promise<StorageInfo> {
  if (!force && cache && Date.now() - cache.at < CACHE_MS) return Promise.resolve(cache)
  running ??= (async () => {
    const bots = db.prepare('SELECT id, name FROM bots ORDER BY name').all() as { id: string; name: string }[]
    const sizes = []
    for (const b of bots) sizes.push({ ...b, bytes: (await folderSize(join(WORKSPACES_DIR, b.id))) + (await folderSize(botDir(b.id))) })
    let database = 0
    for (const f of ['mybot.db', 'mybot.db-wal']) database += await folderSizeOfFile(join(DATA_DIR, f))
    cache = { bots: sizes.sort((a, b) => b.bytes - a.bytes), uploads: await folderSize(UPLOAD_DIR), shared: await folderSize(SHARED_DIR), database, disk: diskInfo(), at: Date.now() }
    return cache
  })().finally(() => (running = null))
  return running
}

async function folderSizeOfFile(file: string): Promise<number> {
  try {
    return (await lstat(file)).size
  } catch {
    return 0
  }
}

/** Warnung für „Heute“, wenn die Platte fast voll ist (schnell, ohne zu zählen). */
export function diskNotice(disk = diskInfo()): string | null {
  if (!disk || !disk.total) return null
  const used = 1 - disk.free / disk.total
  if (used < DISK_WARN) return null
  return `Die Platte ist zu ${Math.round(used * 100)} % voll (noch ${formatBytes(disk.free)} frei). Unter Einstellungen → Speicher siehst du, was Platz braucht.`
}

export function formatBytes(n: number): string {
  if (n < 1024) return `${n} B`
  if (n < 1024 ** 2) return `${Math.round(n / 1024)} KB`
  if (n < 1024 ** 3) return `${(n / 1024 ** 2).toFixed(n < 10 * 1024 ** 2 ? 1 : 0)} MB`
  return `${(n / 1024 ** 3).toFixed(1)} GB`
}
