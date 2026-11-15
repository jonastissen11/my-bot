import webpush from 'web-push'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { DATA_DIR, db } from './db.js'
import { getSetting, setSetting } from './settings.js'
import type { Notice } from './events.js'

// Web Push: Handy und installierte Web-Apps bekommen Hinweise auch bei geschlossener App (iPhone ab iOS 16.4, nur für zum
// Home-Bildschirm hinzugefügte Apps über HTTPS). Der VAPID-Schlüssel identifiziert diesen Server gegenüber Apple/Google.

const VAPID_FILE = join(DATA_DIR, 'vapid.json')

function loadKeys(): { publicKey: string; privateKey: string } {
  if (existsSync(VAPID_FILE)) return JSON.parse(readFileSync(VAPID_FILE, 'utf8'))
  const keys = webpush.generateVAPIDKeys()
  writeFileSync(VAPID_FILE, JSON.stringify(keys), { mode: 0o600 })
  return keys
}

const keys = loadKeys()
webpush.setVapidDetails(process.env.VAPID_SUBJECT || 'mailto:mybot@example.com', keys.publicKey, keys.privateKey)

export const vapidPublicKey = keys.publicKey

export interface PushSubscription {
  endpoint: string
  keys: { p256dh: string; auth: string }
}

const read = (): PushSubscription[] => {
  try {
    return JSON.parse(getSetting('pushSubscriptions') || '[]')
  } catch {
    return []
  }
}
const write = (subs: PushSubscription[]) => setSetting('pushSubscriptions', JSON.stringify(subs))

/** Prüft Form und Adresse einer Anmeldung; nur https-Adressen, damit der Server nichts Beliebiges aufruft. */
export function parseSubscription(value: unknown): PushSubscription | null {
  const v = value as Partial<PushSubscription> | undefined
  if (!v || typeof v.endpoint !== 'string' || !v.keys || typeof v.keys.p256dh !== 'string' || typeof v.keys.auth !== 'string') return null
  try {
    if (new URL(v.endpoint).protocol !== 'https:') return null
  } catch {
    return null
  }
  return { endpoint: v.endpoint, keys: { p256dh: v.keys.p256dh, auth: v.keys.auth } }
}

export function addSubscription(sub: PushSubscription): void {
  write([...read().filter((s) => s.endpoint !== sub.endpoint), sub])
}

export function removeSubscription(endpoint: string): void {
  write(read().filter((s) => s.endpoint !== endpoint))
}

export const hasSubscription = (endpoint: string): boolean => read().some((s) => s.endpoint === endpoint)

/** Anzahl ungelesener (nicht ausgeblendeter) Chats für die Zahl am App-Symbol. */
export const unreadChats = (): number => (db.prepare('SELECT COUNT(*) AS n FROM chats WHERE unread = 1 AND hidden = 0').get() as { n: number }).n

/** Schickt einen Hinweis an alle gekoppelten Geräte außer `skip` (dort ist die App offen); abgemeldete (410/404) werden vergessen. */
export async function pushNotice(notice: Notice, skip: Set<string> = new Set()): Promise<void> {
  const subs = read().filter((s) => !skip.has(s.endpoint))
  if (subs.length === 0) return
  const payload = JSON.stringify({
    title: notice.title,
    body: notice.body,
    chatId: notice.chatId,
    approvalMessageId: notice.approvalMessageId,
    // Zahl am App-Symbol: ungelesene Chats (das Handy setzt sie auch, wenn die App zu ist)
    badge: unreadChats(),
  })
  const dead: string[] = []
  await Promise.all(
    subs.map((s) =>
      // urgency „high“: Apple/Google stellen sonst im Stromsparmodus verzögert oder gar nicht zu; TTL 1 Tag, damit ein
      // Handy ohne Netz den Hinweis später noch bekommt.
      webpush.sendNotification(s, payload, { TTL: 24 * 60 * 60, urgency: 'high' }).catch((e: { statusCode?: number; body?: string }) => {
        if (e.statusCode === 404 || e.statusCode === 410) dead.push(s.endpoint)
        else console.warn(`Push an ${new URL(s.endpoint).host} fehlgeschlagen: ${e.statusCode ?? ''} ${e.body ?? e}`)
      }),
    ),
  )
  if (dead.length) write(read().filter((s) => !dead.includes(s.endpoint)))
}
