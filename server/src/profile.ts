import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { DATA_DIR, db, type Bot } from './db.js'

const run = (sql: string, ...params: any[]) => db.prepare(sql).run(...params)

// Profil eines Bots: Profilbild (eigenes Bild statt der Figur) und die Angaben, die der Bot beim Kennenlernen selbst festhält
// (Name, Label, Anweisungen). Das Bild liegt unter data/avatars/<Bot-ID>; bots.avatar merkt sich nur den Stand (für den Browser-Zwischenspeicher).

const AVATAR_DIR = join(DATA_DIR, 'avatars')
export const MAX_AVATAR_BYTES = 2 * 1024 * 1024

/** Erkennt PNG, JPEG und WebP an den ersten Bytes (SVG und alles andere bleibt draußen, weil es Skripte enthalten könnte). */
export function avatarMime(data: Buffer): string | null {
  if (data.length > 12 && data.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'image/png'
  if (data.length > 4 && data[0] === 0xff && data[1] === 0xd8 && data[2] === 0xff) return 'image/jpeg'
  if (data.length > 12 && data.subarray(0, 4).toString() === 'RIFF' && data.subarray(8, 12).toString() === 'WEBP') return 'image/webp'
  return null
}

const avatarFile = (botId: string) => join(AVATAR_DIR, botId.replace(/[^\w-]/g, ''))

export function saveAvatar(botId: string, data: Buffer): void {
  if (!avatarMime(data)) throw new Error('Nur Bilder (PNG, JPEG oder WebP) sind erlaubt')
  if (data.length > MAX_AVATAR_BYTES) throw new Error('Das Bild ist zu groß (höchstens 2 MB)')
  mkdirSync(AVATAR_DIR, { recursive: true })
  writeFileSync(avatarFile(botId), data)
  run('UPDATE bots SET avatar = ? WHERE id = ?', String(Date.now()), botId)
}

export function readAvatar(botId: string): { data: Buffer; mime: string } | null {
  if (!existsSync(avatarFile(botId))) return null
  const data = readFileSync(avatarFile(botId))
  const mime = avatarMime(data)
  return mime ? { data, mime } : null
}

/** Löscht das Bild (auch beim Löschen des Bots). */
export function removeAvatar(botId: string): void {
  rmSync(avatarFile(botId), { force: true })
  run("UPDATE bots SET avatar = '' WHERE id = ?", botId)
}

/** Angaben, die ein Bot über sich selbst festhält (leer = unverändert). */
export interface ProfileEdit {
  name?: string
  role?: string
  instructions?: string
}

export const MAX_NAME = 40
export const MAX_ROLE = 40
const MAX_INSTRUCTIONS = 4000

/** Übernimmt Name, Label und Anweisungen eines Bots; liefert eine Zeile für die Arbeitsschritte im Chat. */
export function applyProfile(botId: string, edit: ProfileEdit): string {
  const bot = db.prepare('SELECT * FROM bots WHERE id = ?').get(botId) as Bot | undefined
  if (!bot) throw new Error('Bot nicht gefunden')
  const name = edit.name?.trim()
  const role = edit.role?.trim()
  const instructions = edit.instructions?.trim()
  if (name) {
    if (name.length > MAX_NAME) throw new Error(`Der Name ist zu lang (höchstens ${MAX_NAME} Zeichen)`)
    if ((db.prepare('SELECT * FROM bots WHERE id != ?').all(botId) as unknown as Bot[]).some((b) => b.name.toLowerCase() === name.toLowerCase())) throw new Error(`Es gibt schon einen Teammate „${name}“`)
  }
  if (role && role.length > MAX_ROLE) throw new Error(`Das Label ist zu lang (höchstens ${MAX_ROLE} Zeichen)`)
  if (instructions && instructions.length > MAX_INSTRUCTIONS) throw new Error('Die Anweisungen sind zu lang')
  const parts: string[] = []
  if (name && name !== bot.name) {
    run('UPDATE bots SET name = ? WHERE id = ?', name, botId)
    run("UPDATE chats SET title = ? WHERE kind = 'dm' AND id IN (SELECT chat_id FROM chat_bots WHERE bot_id = ?)", name, botId)
    parts.push(`Name „${name}“`)
  }
  if (role && role !== bot.role) {
    run('UPDATE bots SET role = ? WHERE id = ?', role, botId)
    parts.push(`Label „${role}“`)
  }
  if (instructions && instructions !== bot.instructions) {
    run('UPDATE bots SET instructions = ? WHERE id = ?', instructions, botId)
    parts.push('Anweisungen')
  }
  return parts.length ? `Profil gespeichert: ${parts.join(', ')}` : 'Profil unverändert'
}

/** Auftrag für das Kennenlernen direkt nach dem Anlegen (wird nicht im Chat gespeichert, nur dem Bot gegeben). */
export function onboardingInstruction(userName: string): string {
  return [
    `Du wurdest gerade neu angelegt und ${userName} öffnet zum ersten Mal den Chat mit dir. Noch hast du keinen eigenen Namen, kein Label und keine Aufgabe. Lerne ${userName} jetzt kennen:`,
    `1. Begrüße ${userName} in ein, zwei lockeren Sätzen und sag, dass du ein neuer Teammate mit eigenem Computer bist.`,
    `2. Stell mit frage_stellen genau eine Frage: Wofür möchte ${userName} dich einsetzen? Biete 4 bis 6 typische Einsatzbereiche an (z. B. E-Mails und Nachrichten, Kalender und Termine, Recherche, Dokumente und Tabellen, Aufgaben im Web erledigen), mehrfach=true. Die Begrüßung steht schon im Text, wiederhole sie nicht in der Karte (keine erklaerung) und schreib im Text nicht „oben“ oder „unten“. Danach beende deine Antwort und warte auf die Antwort.`,
    `3. Wenn die Antwort da ist: schlag mit frage_stellen drei passende Namen für dich vor (ein Wort, kein Name eines bestehenden Teammates), eine eigene Eingabe ist immer möglich. Danach wieder beenden und warten.`,
    `4. Dann halte dein Profil mit profil_speichern fest: gewählter Name, ein kurzes Label (ein, zwei Wörter, z. B. „Recherche“) und Anweisungen in ein paar Sätzen, die zu dem passen, was ${userName} sich wünscht. Bestätige in einem Satz und biete den ersten konkreten Schritt an.`,
    `Stell nicht mehr Fragen als nötig.`,
  ].join('\n')
}
