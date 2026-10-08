import { randomUUID } from 'node:crypto'
import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { basename, extname, isAbsolute, join, sep } from 'node:path'
import { DATA_DIR, db } from './db.js'
import { SHARED_DIR, workspaceDir } from './memory.js'

/** Hochgeladene Dateien liegen unter data/uploads/<id>/. Beim Senden werden sie in den Ordner „Eingang“ der Bots kopiert. */
export const UPLOAD_DIR = join(DATA_DIR, 'uploads')
export const MAX_UPLOAD_BYTES = Number(process.env.MAX_UPLOAD_MB || 50) * 1024 * 1024
export const MAX_FILES_PER_MESSAGE = 10
export const INBOX = 'Eingang'

export interface Attachment {
  id: string
  /** Name der Datei, wie du sie hochgeladen hast. */
  name: string
  /** Name im Ordner „Eingang“ der Bots (weicht ab, wenn schon eine gleichnamige Datei dort liegt). */
  saved: string
  size: number
  mime: string
}

const MIME_BY_EXT: Record<string, string> = {
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.webp': 'image/webp',
  '.pdf': 'application/pdf', '.txt': 'text/plain', '.md': 'text/markdown', '.csv': 'text/csv', '.json': 'application/json',
  '.zip': 'application/zip', '.doc': 'application/msword', '.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  '.xls': 'application/vnd.ms-excel', '.xlsx': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  '.ppt': 'application/vnd.ms-powerpoint', '.pptx': 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  '.mp3': 'audio/mpeg', '.wav': 'audio/wav', '.mp4': 'video/mp4', '.html': 'text/html', '.svg': 'image/svg+xml',
}

/** Typen, die der Browser direkt anzeigen darf. Alles andere (HTML, SVG, Skripte …) wird nur als Download ausgeliefert. */
const INLINE_TYPES = new Set(['image/png', 'image/jpeg', 'image/gif', 'image/webp', 'application/pdf', 'text/plain'])
export const isInline = (mime: string) => INLINE_TYPES.has(mime)
export const isImage = (mime: string) => mime.startsWith('image/') && mime !== 'image/svg+xml'

/** Macht aus einem beliebigen Dateinamen einen sicheren (ohne Pfad, Steuerzeichen, Windows-Sonderzeichen). */
export function safeName(raw: string): string {
  const base = raw.split(/[\\/]/).pop() ?? ''
  const clean = base
    .replace(/[\u0000-\u001f<>:"|?*]/g, '')
    .replace(/^\.+/, '')
    .trim()
    .slice(0, 120)
  return clean || 'datei'
}

export function mimeOf(name: string, hint?: string): string {
  const byExt = MIME_BY_EXT[extname(name).toLowerCase()]
  if (byExt) return byExt
  return hint && /^[\w.+-]+\/[\w.+-]+$/.test(hint) && !isInline(hint) ? hint : 'application/octet-stream'
}

export function saveUpload(rawName: string, data: Buffer, hint?: string): Attachment {
  const id = randomUUID()
  const name = safeName(rawName)
  const dir = join(UPLOAD_DIR, id)
  mkdirSync(dir, { recursive: true })
  const info: Attachment = { id, name, saved: name, size: data.length, mime: mimeOf(name, hint) }
  writeFileSync(join(dir, 'data'), data)
  writeFileSync(join(dir, 'meta.json'), JSON.stringify(info))
  return info
}

const ID_RE = /^[0-9a-f-]{36}$/

export function uploadInfo(id: string): Attachment | null {
  if (!ID_RE.test(id)) return null
  try {
    return JSON.parse(readFileSync(join(UPLOAD_DIR, id, 'meta.json'), 'utf8')) as Attachment
  } catch {
    return null
  }
}

export const uploadFile = (id: string) => join(UPLOAD_DIR, id, 'data')

/** Hängt schon eine Nachricht an diesen Upload? */
export const isAttached = (id: string) => !!db.prepare('SELECT 1 FROM messages WHERE attachments LIKE ? LIMIT 1').get(`%${id}%`)

export function removeUpload(id: string): void {
  if (ID_RE.test(id)) rmSync(join(UPLOAD_DIR, id), { recursive: true, force: true })
}

/** Löscht alle Uploads, die zu Nachrichten eines Chats gehören (beim Löschen des Chats oder Bots). */
export function removeChatUploads(chatId: string): void {
  const rows = db.prepare('SELECT attachments FROM messages WHERE chat_id = ? AND attachments IS NOT NULL').all(chatId) as { attachments: string }[]
  for (const row of rows) {
    try {
      for (const a of JSON.parse(row.attachments) as Attachment[]) removeUpload(a.id)
    } catch {
      // kaputte Einträge ignorieren
    }
  }
}

/** Räumt Uploads auf, die nie an eine Nachricht gehängt wurden (abgebrochene Eingaben). */
export function cleanupOldUploads(maxAgeMs = 24 * 3_600_000): void {
  if (!existsSync(UPLOAD_DIR)) return
  for (const id of readdirSync(UPLOAD_DIR)) {
    try {
      if (Date.now() - statSync(join(UPLOAD_DIR, id)).mtimeMs > maxAgeMs && !isAttached(id)) removeUpload(id)
    } catch {
      // egal
    }
  }
}

/**
 * Findet eine Datei, die ein Bot zeigen will: relativ zu seinem Ordner, mit dem Pfad im Arbeitsrechner (/workspaces/<id>/…, /shared/…)
 * oder mit dem echten Pfad. Nur Dateien aus seinem eigenen Ordner oder /shared; Verknüpfungen nach draußen zählen nicht.
 */
export function resolveBotFile(botId: string, path: string): string | null {
  const own = workspaceDir(botId)
  const p = path.trim().replaceAll('\\', '/')
  if (!p) return null
  const full = p.startsWith(`/workspaces/${botId}/`)
    ? join(own, p.slice(`/workspaces/${botId}/`.length))
    : p.startsWith('/shared/')
      ? join(SHARED_DIR, p.slice('/shared/'.length))
      : isAbsolute(p)
        ? p
        : join(own, p)
  try {
    const real = realpathSync(full)
    const inside = [own, SHARED_DIR].some((root) => existsSync(root) && real.startsWith(realpathSync(root) + sep))
    return inside && statSync(real).isFile() ? real : null
  } catch {
    return null
  }
}

/** Höchstens so viele Dateien zeigt ein Bot pro Antwort. */
export const MAX_SHARED_FILES = 10

/**
 * Dateien, die ein Bot im Chat zeigt (Werkzeug datei_zeigen): Sie werden wie Uploads abgelegt, damit Karte, Vorschau und Bibliothek
 * den Stand von damals zeigen, auch wenn der Bot die Datei später ändert oder löscht.
 */
export function shareBotFiles(botId: string, paths: string[]): { files: Attachment[]; missing: string[] } {
  const files: Attachment[] = []
  const missing: string[] = []
  const seen = new Set<string>()
  for (const path of paths) {
    const real = resolveBotFile(botId, path)
    if (!real || statSync(real).size > MAX_UPLOAD_BYTES) {
      missing.push(path)
      continue
    }
    if (seen.has(real) || files.length >= MAX_SHARED_FILES) continue
    seen.add(real)
    const id = randomUUID()
    const name = safeName(basename(real))
    const dir = join(UPLOAD_DIR, id)
    mkdirSync(dir, { recursive: true })
    copyFileSync(real, join(dir, 'data'))
    const info: Attachment = { id, name, saved: name, size: statSync(real).size, mime: mimeOf(name) }
    writeFileSync(join(dir, 'meta.json'), JSON.stringify(info))
    files.push(info)
  }
  return { files, missing }
}

/**
 * Kopiert die Dateien in den Ordner „Eingang“ der Bots. Der Name wird so gewählt, dass er in keinem der Ordner schon vergeben ist,
 * damit alle Bots dieselbe Datei unter demselben Namen finden.
 */
export function deliver(botIds: string[], attachments: Attachment[]): Attachment[] {
  const dirs = botIds.map((id) => join(workspaceDir(id), INBOX))
  for (const dir of dirs) mkdirSync(dir, { recursive: true })
  return attachments.map((a) => {
    const ext = extname(a.name)
    const stem = a.name.slice(0, a.name.length - ext.length)
    let saved = a.name
    for (let n = 1; dirs.some((d) => existsSync(join(d, saved))); n++) saved = `${stem} (${n})${ext}`
    for (const dir of dirs) copyFileSync(uploadFile(a.id), join(dir, saved))
    return { ...a, saved }
  })
}
