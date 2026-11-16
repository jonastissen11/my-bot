import { db } from '../db.js'
import type { McpServers } from '../providers/mcp.js'
import { googleClient, googleConfigured, googleServer, revokeGoogle } from './google.js'
import { appTools, disabledTools, gatedServer, type AppTool } from './tools.js'
import { APP_SKILLS } from './skills.js'
import { authorizationUrl, exchangeCode, needsRefresh, refreshTokens, registerClient, supportsSelfRegistration, type OAuthClient, type OAuthTokens } from './oauth.js'

// Apps, die My Bot selbst verbindet und den Bots aller Anbieter (Claude, ChatGPT, Google) als MCP-Server mitgibt.
// Die Anmeldung hält My Bot (Tabelle apps); welche Bots eine App benutzen dürfen, steht in bot_apps.

export type AppCategory = 'produktivitaet' | 'projekte' | 'entwicklung' | 'design' | 'finanzen' | 'google'

export interface AppDef {
  id: string
  label: string
  /** Was Bots damit tun können (für den Marketplace). */
  description: string
  /** Adresse des entfernten MCP-Servers; Anmeldung nach MCP-Standard (siehe oauth.ts). Fehlt bei Apps, die noch nicht gehen. */
  url?: string
  /** Internetadresse des Anbieters, für das Symbol. */
  domain: string
  category: AppCategory
  /** Erscheint unter „Empfohlen“. */
  featured?: boolean
  /** Noch nicht verfügbar. */
  soon?: string
  /** Google-App: Anmeldung über Jonas' Google-Cloud-Projekt, Werkzeuge aus google-mcp.cjs (siehe google.ts). */
  google?: boolean
}

const GOOGLE_SETUP = 'Braucht einmalig ein eigenes Google-Cloud-Projekt (Anleitung: docs/google.md)'

// Ob eine App die automatische Anmeldung erlaubt, prüft der Server selbst (siehe availability unten): steht hier eine App,
// die es nicht erlaubt, erscheint sie im Marketplace als „Nicht möglich“ statt mit einem Knopf, der nur einen Fehler bringt.
export const CATALOG: AppDef[] = [
  { id: 'gmail', label: 'Gmail', description: 'E-Mails suchen, lesen, Entwürfe schreiben, sortieren und nach deiner Freigabe senden', domain: 'mail.google.com', category: 'google', featured: true, google: true },
  { id: 'gcal', label: 'Google Kalender', description: 'Termine ansehen, eintragen und verschieben; löschen nach deiner Freigabe', domain: 'calendar.google.com', category: 'google', featured: true, google: true },
  { id: 'gdrive', label: 'Google Drive', description: 'Dateien suchen, lesen und hochladen', domain: 'drive.google.com', category: 'google', featured: true, google: true },
  { id: 'notion', label: 'Notion', description: 'Seiten und Datenbanken suchen, lesen, anlegen und ändern', url: 'https://mcp.notion.com/mcp', domain: 'notion.so', category: 'produktivitaet', featured: true },
  { id: 'todoist', label: 'Todoist', description: 'Aufgaben und Projekte anlegen, erledigen und planen', url: 'https://ai.todoist.net/mcp', domain: 'todoist.com', category: 'produktivitaet' },
  { id: 'granola', label: 'Granola', description: 'Deine Meeting-Notizen durchsuchen und zusammenfassen', url: 'https://mcp.granola.ai/mcp', domain: 'granola.ai', category: 'produktivitaet' },
  { id: 'miro', label: 'Miro', description: 'Boards lesen und Diagramme, Notizen und Karten anlegen', url: 'https://mcp.miro.com/', domain: 'miro.com', category: 'produktivitaet' },
  { id: 'composio', label: 'Composio', description: 'Über 1000 Apps (z. B. HubSpot, Strava, Reddit) mit einer Anmeldung steuern', url: 'https://connect.composio.dev/mcp', domain: 'composio.dev', category: 'produktivitaet', featured: true },
  { id: 'zapier', label: 'Zapier', description: 'Tausende Apps über deine Zapier-Aktionen steuern', url: 'https://mcp.zapier.com/api/mcp/mcp', domain: 'zapier.com', category: 'produktivitaet' },
  { id: 'airtable', label: 'Airtable', description: 'Tabellen und Einträge suchen, anlegen und ändern', url: 'https://mcp.airtable.com/mcp', domain: 'airtable.com', category: 'produktivitaet' },
  { id: 'box', label: 'Box', description: 'Dateien und Ordner suchen und lesen', url: 'https://mcp.box.com', domain: 'box.com', category: 'produktivitaet' },
  { id: 'slack', label: 'Slack', description: 'Nachrichten und Kanäle suchen, lesen und schreiben', url: 'https://mcp.slack.com/mcp', domain: 'slack.com', category: 'produktivitaet' },
  { id: 'linear', label: 'Linear', description: 'Tickets, Projekte und Zyklen suchen, anlegen und ändern', url: 'https://mcp.linear.app/mcp', domain: 'linear.app', category: 'projekte', featured: true },
  { id: 'trello', label: 'Trello', description: 'Boards, Listen und Karten ansehen, anlegen und verschieben', url: 'https://mcp.trello.com/v1', domain: 'trello.com', category: 'projekte', featured: true },
  { id: 'asana', label: 'Asana', description: 'Aufgaben und Projekte suchen, anlegen und aktualisieren', url: 'https://mcp.asana.com/v2/mcp', domain: 'asana.com', category: 'projekte' },
  { id: 'atlassian', label: 'Jira & Confluence', description: 'Tickets und Wiki-Seiten suchen, lesen und anlegen', url: 'https://mcp.atlassian.com/v1/mcp', domain: 'atlassian.com', category: 'projekte' },
  { id: 'monday', label: 'monday.com', description: 'Boards, Einträge und Updates lesen und ändern', url: 'https://mcp.monday.com/mcp', domain: 'monday.com', category: 'projekte' },
  { id: 'github', label: 'GitHub', description: 'Repositories, Issues und Pull Requests', url: 'https://api.githubcopilot.com/mcp/', domain: 'github.com', category: 'entwicklung' },
  { id: 'sentry', label: 'Sentry', description: 'Fehler und Abstürze deiner Programme untersuchen', url: 'https://mcp.sentry.dev/mcp', domain: 'sentry.io', category: 'entwicklung' },
  { id: 'supabase', label: 'Supabase', description: 'Datenbanken und Projekte verwalten', url: 'https://mcp.supabase.com/mcp', domain: 'supabase.com', category: 'entwicklung' },
  { id: 'vercel', label: 'Vercel', description: 'Projekte, Deployments und Logs ansehen', url: 'https://mcp.vercel.com', domain: 'vercel.com', category: 'entwicklung' },
  { id: 'huggingface', label: 'Hugging Face', description: 'KI-Modelle, Datensätze und Spaces durchsuchen', url: 'https://huggingface.co/mcp', domain: 'huggingface.co', category: 'entwicklung' },
  { id: 'canva', label: 'Canva', description: 'Designs suchen, anlegen und exportieren', url: 'https://mcp.canva.com/mcp', domain: 'canva.com', category: 'design', featured: true },
  { id: 'figma', label: 'Figma', description: 'Designs und Komponenten lesen', url: 'https://mcp.figma.com/mcp', domain: 'figma.com', category: 'design' },
  { id: 'webflow', label: 'Webflow', description: 'Websites, Seiten und CMS-Inhalte bearbeiten', url: 'https://mcp.webflow.com/mcp', domain: 'webflow.com', category: 'design' },
  { id: 'paypal', label: 'PayPal', description: 'Rechnungen, Zahlungen und Transaktionen ansehen', url: 'https://mcp.paypal.com/mcp', domain: 'paypal.com', category: 'finanzen' },
  { id: 'stripe', label: 'Stripe', description: 'Kunden, Zahlungen und Abos verwalten', url: 'https://mcp.stripe.com', domain: 'stripe.com', category: 'finanzen' },
]

const def = (appId: string) => CATALOG.find((a) => a.id === appId)

// ---------- Verfügbarkeit ----------
// Einmal am Tag (und beim ersten Öffnen des Marketplace) prüft der Server, welche Apps die automatische Registrierung
// erlauben. Dabei werden nur öffentliche Metadaten gelesen; registriert wird erst beim Klick auf „Hinzufügen“.

export type Availability = 'yes' | 'no' | 'unknown'
const AVAILABILITY_TTL_MS = 24 * 60 * 60_000
const availability = new Map<string, { value: Availability; checkedAt: number }>()
let checking: Promise<void> | null = null

export function checkAvailability(check: (url: string) => Promise<boolean> = supportsSelfRegistration, now = Date.now()): Promise<void> {
  if (checking) return checking
  const due = CATALOG.filter((a) => {
    const last = availability.get(a.id)
    return a.url && (!last || now - last.checkedAt >= AVAILABILITY_TTL_MS)
  })
  if (!due.length) return Promise.resolve()
  checking = Promise.all(
    due.map(async (a) => {
      // Netzfehler: „unbekannt“ und in einer Stunde noch einmal, statt eine App einen Tag lang zu verstecken
      const value: Availability = await check(a.url!).then((ok) => (ok ? 'yes' : 'no'), () => 'unknown' as const)
      availability.set(a.id, { value, checkedAt: value === 'unknown' ? now - AVAILABILITY_TTL_MS + 60 * 60_000 : now })
    }),
  )
    .then(() => {})
    .finally(() => (checking = null))
  return checking
}

/** Nur für Tests. */
export const resetAvailability = () => availability.clear()

db.exec(`
CREATE TABLE IF NOT EXISTS apps (
  id TEXT PRIMARY KEY,
  client TEXT,                     -- JSON OAuthClient (Registrierung von My Bot bei der App)
  tokens TEXT,                     -- JSON OAuthTokens, NULL = nicht verbunden
  connected_at INTEGER,
  error TEXT NOT NULL DEFAULT ''   -- z. B. „Anmeldung abgelaufen“
);
CREATE TABLE IF NOT EXISTS bot_apps (
  bot_id TEXT NOT NULL REFERENCES bots(id) ON DELETE CASCADE,
  app_id TEXT NOT NULL,
  PRIMARY KEY (bot_id, app_id)
);
`)
// Gesperrte Werkzeuge pro App (JSON-Liste der Namen, siehe tools.ts)
if (!(db.prepare('PRAGMA table_info(apps)').all() as { name: string }[]).some((c) => c.name === 'disabled_tools')) {
  db.exec("ALTER TABLE apps ADD COLUMN disabled_tools TEXT NOT NULL DEFAULT '[]'")
}

interface AppRow {
  id: string
  client: string | null
  tokens: string | null
  connected_at: number | null
  error: string
}

const row = (id: string) => db.prepare('SELECT * FROM apps WHERE id = ?').get(id) as AppRow | undefined
const parse = <T>(json: string | null): T | null => {
  try {
    return json ? (JSON.parse(json) as T) : null
  } catch {
    return null
  }
}
const save = (id: string, fields: Partial<Omit<AppRow, 'id'>>) => {
  db.prepare('INSERT INTO apps (id) VALUES (?) ON CONFLICT(id) DO NOTHING').run(id)
  for (const [key, value] of Object.entries(fields)) db.prepare(`UPDATE apps SET ${key} = ? WHERE id = ?`).run(value as any, id)
}
const botIdsOf = (appId: string) =>
  (db.prepare('SELECT bot_id FROM bot_apps WHERE app_id = ? ORDER BY bot_id').all(appId) as { bot_id: string }[]).map((r) => r.bot_id)

export interface AppView extends Omit<AppDef, 'url'> {
  /** Kann man sie hinzufügen? Verbundene Apps gelten immer als verfügbar. */
  available: Availability
  connected: boolean
  connectedAt: number | null
  error: string
  botIds: string[]
  /** Skills, die die App mitbringt (siehe apps/skills.ts). */
  skills: { slug: string; name: string; description: string }[]
}

export function listApps(): AppView[] {
  return CATALOG.map(({ url, ...d }) => {
    const r = row(d.id)
    const connected = !!r?.tokens
    const soon = d.google && !googleConfigured() ? GOOGLE_SETUP : d.soon
    const available: Availability = connected
      ? 'yes'
      : d.google
        ? soon ? 'no' : 'yes'
        : !url || soon ? 'no' : (availability.get(d.id)?.value ?? 'unknown')
    const skills = (APP_SKILLS[d.id] ?? []).map(({ slug, name, description }) => ({ slug, name, description }))
    return { ...d, soon, available, connected, connectedAt: r?.connected_at ?? null, error: r?.error ?? '', botIds: botIdsOf(d.id), skills }
  })
}

const PENDING_TTL_MS = 10 * 60_000
const pending = new Map<string, { appId: string; verifier: string; expires: number }>()

/** Beginnt die Anmeldung: registriert My Bot bei Bedarf bei der App und liefert die Adresse der Anmeldeseite. */
export async function startConnect(appId: string, redirectUri: string): Promise<string> {
  const app = def(appId)
  if (!app) throw new Error('Unbekannte App')
  let client = parse<OAuthClient>(row(appId)?.client ?? null)
  if (app.google) {
    // Google: kein automatisches Registrieren, sondern Jonas' eigenes Google-Cloud-Projekt
    client = googleClient(appId, redirectUri)
    save(appId, { client: JSON.stringify(client) })
  } else {
    if (!app.url || app.soon) throw new Error(app.soon ?? `${app.label} lässt sich noch nicht verbinden`)
    // Neu registrieren, wenn sich die Rücksprungadresse geändert hat (z. B. andere PUBLIC_URL)
    if (!client || client.redirectUri !== redirectUri || client.resource.replace(/\/+$/, '') !== app.url.replace(/\/+$/, '')) {
      client = await registerClient(app.url, redirectUri)
      save(appId, { client: JSON.stringify(client) })
    }
  }
  const login = authorizationUrl(client)
  const now = Date.now()
  for (const [key, p] of pending) if (p.expires < now) pending.delete(key)
  pending.set(login.state, { appId, verifier: login.verifier, expires: now + PENDING_TTL_MS })
  return login.url
}

/** Schließt die Anmeldung ab (Rückleitung von der App) und gibt die App zurück. */
export async function finishConnect(state: string, code: string): Promise<AppDef> {
  const p = pending.get(state)
  pending.delete(state)
  if (!p || p.expires < Date.now()) throw new Error('Die Anmeldung ist abgelaufen. Bitte noch einmal auf „Verbinden“ klicken.')
  const client = parse<OAuthClient>(row(p.appId)?.client ?? null)
  if (!client) throw new Error('App ist nicht registriert')
  const tokens = await exchangeCode(client, code, p.verifier)
  save(p.appId, { tokens: JSON.stringify(tokens), connected_at: Date.now(), error: '' })
  return def(p.appId)!
}

export function disconnect(appId: string): void {
  // Bei Google auch dort abmelden, damit My Bot nicht mehr in der Liste der Apps mit Zugriff steht
  const tokens = parse<OAuthTokens>(row(appId)?.tokens ?? null)
  if (def(appId)?.google && tokens) void revokeGoogle(tokens.refreshToken ?? tokens.accessToken)
  db.prepare('UPDATE apps SET tokens = NULL, connected_at = NULL, error = ? WHERE id = ?').run('', appId)
}

/** Legt fest, welche Bots eine App benutzen dürfen. */
export function setAppBots(appId: string, botIds: string[]): void {
  if (!def(appId)) throw new Error('Unbekannte App')
  db.prepare('DELETE FROM bot_apps WHERE app_id = ?').run(appId)
  const insert = db.prepare('INSERT OR IGNORE INTO bot_apps (bot_id, app_id) SELECT id, ? FROM bots WHERE id = ?')
  for (const botId of new Set(botIds)) insert.run(appId, botId)
}

// Nur eine Erneuerung pro App gleichzeitig: Manche Apps geben bei jeder Erneuerung ein neues Erneuerungstoken aus,
// zwei gleichzeitige Erneuerungen würden sich sonst gegenseitig ungültig machen.
const refreshing = new Map<string, Promise<OAuthTokens>>()

async function freshTokens(appId: string): Promise<OAuthTokens | null> {
  const r = row(appId)
  const tokens = parse<OAuthTokens>(r?.tokens ?? null)
  const client = parse<OAuthClient>(r?.client ?? null)
  if (!tokens || !client) return null
  if (!needsRefresh(tokens)) return tokens
  let job = refreshing.get(appId)
  if (!job) {
    job = refreshTokens(client, tokens)
      .then((fresh) => {
        save(appId, { tokens: JSON.stringify(fresh), error: '' })
        return fresh
      })
      .finally(() => refreshing.delete(appId))
    refreshing.set(appId, job)
  }
  try {
    return await job
  } catch (e) {
    save(appId, { error: `Anmeldung abgelaufen, bitte neu verbinden (${e instanceof Error ? e.message : e})` })
    return null
  }
}

/** Ein gültiges Zugangstoken einer verbundenen App (z. B. für das Senden einer freigegebenen Mail). */
export const appToken = async (appId: string): Promise<string | null> => (await freshTokens(appId))?.accessToken ?? null

/** Die Apps, die ein Bot benutzen darf und die verbunden sind, als MCP-Server mit frischem Token. */
export async function appServersFor(botId: string): Promise<{ servers: McpServers; labels: string[]; ids: string[]; blocked: string[] }> {
  const allowed = (db.prepare('SELECT app_id FROM bot_apps WHERE bot_id = ?').all(botId) as { app_id: string }[]).map((r) => r.app_id)
  const servers: McpServers = {}
  const labels: string[] = []
  const ids: string[] = []
  const google: Record<string, string> = {}
  const blocked: string[] = []
  for (const app of CATALOG.filter((a) => (a.url || a.google) && allowed.includes(a.id))) {
    const tokens = await freshTokens(app.id)
    if (!tokens) continue
    const off = disabledTools(app.id)
    blocked.push(...off)
    if (app.google) google[app.id] = tokens.accessToken
    else {
      const headers = { Authorization: `Bearer ${tokens.accessToken}` }
      // Gesperrte Werkzeuge: über den Vermittler, der sie herausfiltert; sonst direkt
      servers[app.id] = off.length ? gatedServer(app.url!, headers, off) : { type: 'http', url: app.url!, headers }
    }
    labels.push(app.label)
    ids.push(app.id)
  }
  if (Object.keys(google).length) servers.google = googleServer(google, blocked)
  return { servers, labels, ids, blocked }
}

/** Werkzeuge einer App mit ihrem Schalter (für den Marketplace). */
export async function toolsOfApp(appId: string): Promise<(AppTool & { enabled: boolean })[]> {
  const app = def(appId)
  if (!app) throw new Error('Unbekannte App')
  const off = new Set(disabledTools(appId))
  const tools = await appTools(appId, !!app.google, app.url, () => appToken(appId))
  return tools.map((t) => ({ ...t, enabled: !off.has(t.name) }))
}
