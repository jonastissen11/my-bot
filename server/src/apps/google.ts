import { describeDeviceJob, runOnDevice, type DeviceJob } from '../device.js'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import type { McpServer } from '../providers/mcp.js'
import type { OAuthClient } from './oauth.js'

// Gmail, Google Kalender und Google Drive. Google bietet keine MCP-Server für private Konten an, deshalb:
// - Anmeldung über ein eigenes Google-Cloud-Projekt von Jonas (GOOGLE_CLIENT_ID/GOOGLE_CLIENT_SECRET, dasselbe wie für
//   „Mit Google anmelden“), Anleitung in docs/google.md.
// - Die Werkzeuge stecken in google-mcp.cjs, das im Arbeitsrechner als kleiner MCP-Server läuft und Google direkt anspricht.
// - Mails senden und Termine löschen macht My Bot selbst, erst nach Jonas' Freigabe (siehe tools.ts und runApprovalActions).

const SCRIPT_PATH = new URL('./google-mcp.cjs', import.meta.url)
const script = readFileSync(SCRIPT_PATH, 'utf8')
const lib = createRequire(import.meta.url)('./google-mcp.cjs') as {
  buildMime: (mail: Mail) => string
  sendMail: (token: string, mail: Mail, base?: string) => Promise<string>
  forwardMail: (token: string, mail: Mail, base?: string) => Promise<string>
  buildForward: (raw: Buffer, mail: Mail) => Buffer
  googleApi: (token: string, base?: string) => (method: string, url: string, opts?: { query?: Record<string, unknown> }) => Promise<any>
}

export const GOOGLE_AUTH_URL = 'https://accounts.google.com/o/oauth2/v2/auth'
export const GOOGLE_TOKEN_URL = 'https://oauth2.googleapis.com/token'
/** Für Tests umstellbar. */
const apiBase = () => process.env.GOOGLE_API_BASE || undefined

/** Berechtigungen je App, so knapp wie möglich (Gmail: lesen, Entwürfe, senden, markieren; kein endgültiges Löschen). */
export const GOOGLE_SCOPES: Record<string, string[]> = {
  gmail: ['https://www.googleapis.com/auth/gmail.modify'],
  gcal: ['https://www.googleapis.com/auth/calendar.events', 'https://www.googleapis.com/auth/calendar.calendarlist.readonly'],
  gdrive: ['https://www.googleapis.com/auth/drive.readonly', 'https://www.googleapis.com/auth/drive.file'],
}

/** Ist ein Google-Cloud-Projekt eingetragen? */
export const googleConfigured = (env: NodeJS.ProcessEnv = process.env) => !!(env.GOOGLE_CLIENT_ID?.trim() && env.GOOGLE_CLIENT_SECRET?.trim())

/** Anmeldedaten für eine Google-App; offline + consent, damit Google ein Erneuerungstoken mitschickt. */
export function googleClient(appId: string, redirectUri: string, env: NodeJS.ProcessEnv = process.env): OAuthClient {
  if (!googleConfigured(env)) throw new Error('Für Google-Apps fehlt noch das Google-Cloud-Projekt (siehe Anleitung docs/google.md)')
  return {
    clientId: env.GOOGLE_CLIENT_ID!.trim(),
    clientSecret: env.GOOGLE_CLIENT_SECRET!.trim(),
    redirectUri,
    authorizationEndpoint: env.GOOGLE_AUTH_URL || GOOGLE_AUTH_URL,
    tokenEndpoint: env.GOOGLE_TOKEN_URL || GOOGLE_TOKEN_URL,
    resource: '',
    scope: GOOGLE_SCOPES[appId].join(' '),
    authParams: { access_type: 'offline', prompt: 'consent' },
  }
}

/** Ein MCP-Server für alle Google-Apps eines Bots (das Skript steht nur einmal in der Konfiguration). */
export function googleServer(tokens: Record<string, string>, blocked: string[] = []): McpServer {
  const env: Record<string, string> = { MYBOT_GOOGLE_TOKENS: JSON.stringify(tokens), MYBOT_BLOCKED: JSON.stringify(blocked) }
  if (apiBase()) env.GOOGLE_API_BASE = apiBase()!
  return { type: 'stdio', command: 'node', args: ['-e', script], env }
}

/** Meldet My Bot bei Google ab (beim Entfernen der App); Fehler sind egal, das Token ist dann ohnehin vergessen. */
export async function revokeGoogle(token: string): Promise<void> {
  await fetch('https://oauth2.googleapis.com/revoke', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ token }),
    signal: AbortSignal.timeout(10_000),
  }).catch(() => {})
}

// ---------- Aktionen nach Freigabe ----------

export interface Mail {
  an: string
  betreff?: string
  text: string
  cc?: string
  /** id der Mail, auf die geantwortet wird (gleicher Verlauf) */
  antwort_auf?: string
  /** id der Mail, die weitergeleitet wird (mit Formatierung, Bildern und Anhängen) */
  weiterleiten?: string
  /** Für die Karte: von wem und wann die weitergeleitete Mail ist (holt My Bot selbst) */
  original?: string
}

/** Ein Kauf, den der Bot im Shop vorbereitet hat und der nur nach deinem „Genehmigen“ abgeschlossen wird. */
export interface Purchase {
  shop: string
  artikel: string
  summe: string
  lieferadresse?: string
  zahlung?: string
}

export type ApprovalAction = (
  | { type: 'mail'; mail: Mail }
  | { type: 'termin_loeschen'; id: string; kalender?: string; titel: string }
  | { type: 'rechner'; job: DeviceJob; geraet?: string }
  | { type: 'kauf'; kauf: Purchase }
) & {
  /** Freigabe-Regel, auf die sich der Bot beruft (wörtlich); passt sie, läuft die Aktion ohne Nachfrage. */
  regel?: string
  /** Dein Satz, mit dem du genau diese Mail verlangt hast (wörtlich); passt er, geht sie ohne Karte raus. */
  ausdruecklich?: string
}

/** So erscheint eine Aktion auf der Freigabe-Karte: genau das, was passieren wird. */
export function describeAction(a: ApprovalAction): string {
  if (a.type === 'mail' && a.mail.weiterleiten) {
    const m = a.mail
    return [
      `Mail weiterleiten an ${m.an}`,
      ...(m.cc ? [`Cc: ${m.cc}`] : []),
      `Betreff: ${m.betreff || 'Fwd: (Originalmail)'}`,
      `Weitergeleitet: ${m.original || `Mail ${m.weiterleiten}`}, mit Formatierung und Anhängen`,
      ...(m.text ? ['', m.text] : []),
    ].join('\n')
  }
  if (a.type === 'mail') {
    const m = a.mail
    return [
      `Mail an ${m.an}`,
      ...(m.cc ? [`Cc: ${m.cc}`] : []),
      `Betreff: ${m.betreff || (m.antwort_auf ? '(Antwort im selben Verlauf)' : '(ohne Betreff)')}`,
      '',
      m.text,
    ].join('\n')
  }
  if (a.type === 'rechner') return describeDeviceJob(a.job, a.geraet)
  if (a.type === 'kauf') return describePurchase(a.kauf)
  return `Termin löschen: ${a.titel}`
}

/** Kauf-Karte: genau das, was bezahlt wird. */
export function describePurchase(k: Purchase): string {
  return [
    `Kauf bei ${k.shop} abschließen`,
    `Summe: ${k.summe}`,
    ...(k.lieferadresse ? [`Lieferung an: ${k.lieferadresse}`] : []),
    ...(k.zahlung ? [`Bezahlt mit: ${k.zahlung}`] : []),
    '',
    k.artikel,
  ].join('\n')
}

/** Der echte Titel eines Termins für die Freigabe-Karte (statt dem, was der Bot behauptet). */
export async function eventTitle(token: string, id: string, kalender?: string): Promise<string | null> {
  try {
    const api = lib.googleApi(token, apiBase())
    const ev = await api('GET', `/calendar/v3/calendars/${encodeURIComponent(kalender || 'primary')}/events/${encodeURIComponent(id)}`)
    const when = ev.start?.dateTime ?? ev.start?.date ?? ''
    return `${ev.summary || '(ohne Titel)'}${when ? ` (${new Date(when).toLocaleString('de-DE', { dateStyle: 'medium', ...(ev.start?.dateTime ? { timeStyle: 'short' } : {}) })})` : ''}`
  } catch {
    return null
  }
}

/** Betreff und Absender der Mail, die weitergeleitet werden soll (für die Freigabe-Karte). */
export async function forwardInfo(token: string, id: string): Promise<{ subject: string; original: string } | null> {
  try {
    const msg = await lib.googleApi(token, apiBase())('GET', `/gmail/v1/users/me/messages/${encodeURIComponent(id)}`, { query: { format: 'metadata', metadataHeaders: ['From', 'Subject', 'Date'] } })
    const h = (name: string) => ((msg.payload?.headers ?? []) as { name: string; value: string }[]).find((x) => x.name.toLowerCase() === name.toLowerCase())?.value ?? ''
    const date = h('Date') ? new Date(h('Date')) : null
    const subject = h('Subject')
    return {
      subject: /^(fwd?|wg):/i.test(subject) ? subject : `Fwd: ${subject}`,
      original: `Mail von ${h('From') || 'unbekannt'}${date && !Number.isNaN(date.getTime()) ? ` vom ${date.toLocaleDateString('de-DE')}` : ''} („${subject || 'ohne Betreff'}“)`,
    }
  } catch {
    return null
  }
}

/** Führt eine freigegebene Aktion aus und liefert eine kurze Rückmeldung für den Bot. */
/** Adresse des verbundenen Gmail-Kontos (für Freigabe-Regeln wie „Mails an mich selbst“); null, wenn unbekannt. */
export async function gmailAddress(token: string): Promise<string | null> {
  try {
    const profile = await lib.googleApi(token, apiBase())('GET', '/gmail/v1/users/me/profile')
    return typeof profile?.emailAddress === 'string' ? profile.emailAddress.toLowerCase() : null
  } catch {
    return null
  }
}

export async function runAction(a: ApprovalAction, token: (appId: string) => Promise<string | null>): Promise<{ ok: boolean; text: string }> {
  if (a.type === 'rechner') return runOnDevice(a.job, a.geraet)
  // Einen Kauf schließt der Bot selbst in seinem Browser ab; My Bot gibt ihm nur dein Ja weiter.
  if (a.type === 'kauf') return { ok: true, text: `Jonas hat den Kauf bei ${a.kauf.shop} über ${a.kauf.summe} bestätigt. Schließ die Bestellung jetzt genau so ab (nichts mehr ändern), dann schick ihm die Bestellbestätigung.` }
  const appId = a.type === 'mail' ? 'gmail' : 'gcal'
  const t = await token(appId)
  if (!t) return { ok: false, text: `Nicht möglich: ${appId === 'gmail' ? 'Gmail' : 'Google Kalender'} ist nicht (mehr) verbunden.` }
  try {
    if (a.type === 'mail') {
      if (a.mail.weiterleiten) {
        await lib.forwardMail(t, a.mail, apiBase())
        return { ok: true, text: `Mail ist an ${a.mail.an} weitergeleitet.` }
      }
      await lib.sendMail(t, a.mail, apiBase())
      return { ok: true, text: `Mail an ${a.mail.an} ist gesendet.` }
    }
    const api = lib.googleApi(t, apiBase())
    await api('DELETE', `/calendar/v3/calendars/${encodeURIComponent(a.kalender || 'primary')}/events/${encodeURIComponent(a.id)}`, { query: { sendUpdates: 'none' } })
    return { ok: true, text: `Termin „${a.titel}“ ist gelöscht.` }
  } catch (e) {
    return { ok: false, text: `Fehlgeschlagen (${a.type === 'mail' ? `Mail an ${a.mail.an}` : `Termin ${a.titel}`}): ${e instanceof Error ? e.message : e}` }
  }
}

export const buildMime = (mail: Mail) => lib.buildMime(mail)
export const buildForward = (raw: Buffer, mail: Mail) => lib.buildForward(raw, mail)

/** Google-API mit einem Zugangstoken (für die Wächter in triggers.ts). */
export const googleApiFor = (token: string) => lib.googleApi(token, apiBase())
