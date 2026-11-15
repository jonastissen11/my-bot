import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { DATA_DIR } from './db.js'

// Die Bots laufen in einem Container, der den Server über host.docker.internal erreichen kann. Damit sie die API nicht
// benutzen können, verlangt der Server einen geheimen Schlüssel (data/token), den nur dein Browser per Cookie kennt.

const TOKEN_FILE = join(DATA_DIR, 'token')
export const TOKEN = existsSync(TOKEN_FILE) ? readFileSync(TOKEN_FILE, 'utf8').trim() : randomBytes(32).toString('hex')
if (!existsSync(TOKEN_FILE)) writeFileSync(TOKEN_FILE, TOKEN, { mode: 0o600 })

export const tokenOk = (value: string | undefined): boolean =>
  !!value && value.length === TOKEN.length && timingSafeEqual(Buffer.from(value), Buffer.from(TOKEN))

/** Liest den Schlüssel aus dem Cookie-Header einer Anfrage. */
export const cookieToken = (cookieHeader: string | undefined): string | undefined =>
  /(?:^|;\s*)mybot=([0-9a-f]+)/.exec(cookieHeader ?? '')?.[1]

/** Schlüssel im Link einer Routine „per Link (Webhook)“; nur wer den Link hat, kann sie starten. */
export const webhookKey = (routineId: string): string => createHmac('sha256', TOKEN).update(`hook:${routineId}`).digest('hex').slice(0, 32)

export const webhookKeyOk = (routineId: string, key: string | undefined): boolean => {
  const expected = webhookKey(routineId)
  return !!key && key.length === expected.length && timingSafeEqual(Buffer.from(key), Buffer.from(expected))
}

/** Schlüssel im Link „An My Bot senden“ (iPhone-Kurzbefehl im Teilen-Menü). */
export const shareKey = (): string => createHmac('sha256', TOKEN).update('share').digest('hex').slice(0, 32)
export const shareKeyOk = (key: string | undefined): boolean => {
  const expected = shareKey()
  return !!key && key.length === expected.length && timingSafeEqual(Buffer.from(key), Buffer.from(expected))
}

/** VNC-Passwort für den Bildschirm eines Bots (8 Zeichen, vom Schlüssel abgeleitet, ändert sich nie). */
export const vncPassword = (botId: string): string => createHmac('sha256', TOKEN).update(`screen:${botId}`).digest('hex').slice(0, 8)
