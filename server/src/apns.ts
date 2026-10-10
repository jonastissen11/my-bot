import { createPrivateKey, sign, type KeyObject } from 'node:crypto'
import { existsSync, readFileSync } from 'node:fs'
import { connect, type ClientHttp2Session } from 'node:http2'
import { join } from 'node:path'
import { DATA_DIR } from './db.js'
import { getSetting, setSetting } from './settings.js'
import type { Notice } from './events.js'

// Apple Push (APNs) für die native iPhone-App (Ordner ios/). Die App meldet beim Start ihr Geräte-Kennzeichen („Token“), der
// Server schickt Hinweise damit über Apples Push-Dienst. Dafür braucht es einen Schlüssel aus dem bezahlten Apple-Entwicklerkonto
// (Certificates, Identifiers & Profiles → Keys → „Apple Push Notifications service“), abgelegt als data/apns.p8 oder APNS_KEY_FILE,
// dazu APNS_KEY_ID und APNS_TEAM_ID. Ohne diese Angaben ist Apple Push einfach aus; die Web-Push-Hinweise laufen davon unabhängig.

export const APNS_BUNDLE_ID = process.env.APNS_BUNDLE_ID || 'de.jonastissen.mybot'

export type ApnsEnvironment = 'production' | 'sandbox'

export interface ApnsDevice {
  token: string
  /** TestFlight und App Store schicken über „production“, aus Xcode gestartete Apps über „sandbox“. */
  environment: ApnsEnvironment
}

interface ApnsConfig {
  key: KeyObject
  keyId: string
  teamId: string
}

let config: ApnsConfig | null | undefined

function loadConfig(): ApnsConfig | null {
  if (config !== undefined) return config
  const file = process.env.APNS_KEY_FILE || join(DATA_DIR, 'apns.p8')
  const keyId = process.env.APNS_KEY_ID
  const teamId = process.env.APNS_TEAM_ID
  config = null
  if (keyId && teamId && existsSync(file)) {
    try {
      config = { key: createPrivateKey(readFileSync(file, 'utf8')), keyId, teamId }
    } catch (e) {
      console.warn(`Apple Push: Schlüssel ${file} ließ sich nicht lesen (${(e as Error).message})`)
    }
  }
  return config
}

export const apnsConfigured = (): boolean => !!loadConfig()

// ---------- Geräte ----------

const read = (): ApnsDevice[] => {
  try {
    return JSON.parse(getSetting('apnsDevices') || '[]')
  } catch {
    return []
  }
}
const write = (devices: ApnsDevice[]) => setSetting('apnsDevices', JSON.stringify(devices))

/** Prüft ein gemeldetes Gerät: Apple-Tokens sind Hex (heute 64 Zeichen, Apple behält sich längere vor). */
export function parseDevice(value: unknown): ApnsDevice | null {
  const v = value as Partial<ApnsDevice> | undefined
  if (!v || typeof v.token !== 'string' || !/^[0-9a-f]{64,200}$/i.test(v.token)) return null
  return { token: v.token.toLowerCase(), environment: v.environment === 'sandbox' ? 'sandbox' : 'production' }
}

export function addDevice(device: ApnsDevice): void {
  write([...read().filter((d) => d.token !== device.token), device])
}

export function removeDevice(token: string): void {
  write(read().filter((d) => d.token !== token.toLowerCase()))
}

export const hasDevice = (token: string): boolean => read().some((d) => d.token === token.toLowerCase())

// ---------- Senden ----------

const b64url = (data: string | Buffer) => Buffer.from(data).toString('base64url')

/** Anmelde-Kennung für Apple (JWT mit ES256). Apple will sie höchstens alle 20 Minuten neu, gültig ist sie eine Stunde. */
export function apnsJwt(key: KeyObject, keyId: string, teamId: string, now = Date.now()): string {
  const head = b64url(JSON.stringify({ alg: 'ES256', kid: keyId }))
  const claims = b64url(JSON.stringify({ iss: teamId, iat: Math.floor(now / 1000) }))
  const signature = sign('sha256', Buffer.from(`${head}.${claims}`), { key, dsaEncoding: 'ieee-p1363' })
  return `${head}.${claims}.${b64url(signature)}`
}

let jwt: { value: string; at: number } | null = null
function currentJwt(c: ApnsConfig): string {
  if (!jwt || Date.now() - jwt.at > 40 * 60_000) jwt = { value: apnsJwt(c.key, c.keyId, c.teamId), at: Date.now() }
  return jwt.value
}

/** Inhalt eines Hinweises; thread-id gruppiert die Hinweise eines Chats in der Mitteilungszentrale. */
export function apnsPayload(notice: Notice): string {
  return JSON.stringify({
    aps: { alert: { title: notice.title, body: notice.body }, sound: 'default', 'thread-id': notice.chatId },
    chatId: notice.chatId,
    approvalMessageId: notice.approvalMessageId,
  })
}

/** Diese Antworten heißen: Das Gerät gibt es nicht mehr (App gelöscht, Token falsch) und es kann vergessen werden. */
export const isDeadDevice = (status: number, reason: string | undefined): boolean =>
  status === 410 || (status === 400 && (reason === 'BadDeviceToken' || reason === 'DeviceTokenNotForTopic'))

const sessions = new Map<ApnsEnvironment, ClientHttp2Session>()

function session(environment: ApnsEnvironment): ClientHttp2Session {
  const open = sessions.get(environment)
  if (open && !open.closed && !open.destroyed) return open
  const s = connect(environment === 'sandbox' ? 'https://api.sandbox.push.apple.com' : 'https://api.push.apple.com')
  s.on('error', () => s.destroy())
  s.on('close', () => sessions.get(environment) === s && sessions.delete(environment))
  // Verbindung offen halten spart den Aufbau, aber nicht ewig ohne Nutzung
  s.setTimeout(10 * 60_000, () => s.close())
  sessions.set(environment, s)
  return s
}

function send(c: ApnsConfig, device: ApnsDevice, payload: string): Promise<{ status: number; reason?: string }> {
  return new Promise((resolve) => {
    let req
    try {
      req = session(device.environment).request({
        ':method': 'POST',
        ':path': `/3/device/${device.token}`,
        authorization: `bearer ${currentJwt(c)}`,
        'apns-topic': APNS_BUNDLE_ID,
        'apns-push-type': 'alert',
        'apns-priority': '10',
        'apns-expiration': String(Math.floor(Date.now() / 1000) + 3600),
        'content-type': 'application/json',
      })
    } catch {
      return resolve({ status: 0 })
    }
    let status = 0
    let body = ''
    req.setTimeout(15_000, () => req.close())
    req.on('response', (headers) => (status = Number(headers[':status'])))
    req.on('data', (chunk) => (body += chunk))
    req.on('error', () => resolve({ status: 0 }))
    req.on('close', () => {
      let reason: string | undefined
      try {
        reason = body ? JSON.parse(body).reason : undefined
      } catch {}
      resolve({ status, reason })
    })
    req.end(payload)
  })
}

/** Schickt einen Hinweis an alle iPhones mit der App; abgemeldete Geräte werden vergessen. */
export async function apnsNotice(notice: Notice): Promise<void> {
  const c = loadConfig()
  const devices = read()
  if (!c || devices.length === 0) return
  const payload = apnsPayload(notice)
  const dead: string[] = []
  await Promise.all(
    devices.map(async (d) => {
      const { status, reason } = await send(c, d, payload)
      if (isDeadDevice(status, reason)) dead.push(d.token)
      else if (status !== 200) console.warn(`Apple Push: ${status || 'keine Verbindung'}${reason ? ` (${reason})` : ''}`)
    }),
  )
  if (dead.length) write(read().filter((d) => !dead.includes(d.token)))
}
