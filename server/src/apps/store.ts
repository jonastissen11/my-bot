import { db } from '../db.js'
import type { McpServers } from '../providers/mcp.js'
import { authorizationUrl, exchangeCode, needsRefresh, refreshTokens, registerClient, type OAuthClient, type OAuthTokens } from './oauth.js'

// Apps, die My Bot selbst verbindet und den Bots aller Anbieter (Claude, ChatGPT, Google) als MCP-Server mitgibt.
// Die Anmeldung hält My Bot (Tabelle apps); welche Bots eine App benutzen dürfen, steht in bot_apps.

export interface AppDef {
  id: string
  label: string
  /** Was Bots damit tun können (für den Dialog „Apps verbinden“). */
  description: string
  /** Adresse des entfernten MCP-Servers; Anmeldung nach MCP-Standard (siehe oauth.ts). */
  url: string
}

export const CATALOG: AppDef[] = [
  { id: 'notion', label: 'Notion', description: 'Seiten und Datenbanken suchen, lesen, anlegen und ändern', url: 'https://mcp.notion.com/mcp' },
]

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

export interface AppView extends AppDef {
  connected: boolean
  connectedAt: number | null
  error: string
  botIds: string[]
}

export function listApps(): AppView[] {
  return CATALOG.map((def) => {
    const r = row(def.id)
    return { ...def, connected: !!r?.tokens, connectedAt: r?.connected_at ?? null, error: r?.error ?? '', botIds: botIdsOf(def.id) }
  })
}

const PENDING_TTL_MS = 10 * 60_000
const pending = new Map<string, { appId: string; verifier: string; expires: number }>()

/** Beginnt die Anmeldung: registriert My Bot bei Bedarf bei der App und liefert die Adresse der Anmeldeseite. */
export async function startConnect(appId: string, redirectUri: string): Promise<string> {
  const def = CATALOG.find((a) => a.id === appId)
  if (!def) throw new Error('Unbekannte App')
  let client = parse<OAuthClient>(row(appId)?.client ?? null)
  // Neu registrieren, wenn sich die Rücksprungadresse geändert hat (z. B. andere PUBLIC_URL)
  if (!client || client.redirectUri !== redirectUri || client.resource.replace(/\/+$/, '') !== def.url.replace(/\/+$/, '')) {
    client = await registerClient(def.url, redirectUri)
    save(appId, { client: JSON.stringify(client) })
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
  return CATALOG.find((a) => a.id === p.appId)!
}

export function disconnect(appId: string): void {
  db.prepare('UPDATE apps SET tokens = NULL, connected_at = NULL, error = ? WHERE id = ?').run('', appId)
}

/** Legt fest, welche Bots eine App benutzen dürfen. */
export function setAppBots(appId: string, botIds: string[]): void {
  if (!CATALOG.some((a) => a.id === appId)) throw new Error('Unbekannte App')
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

/** Die Apps, die ein Bot benutzen darf und die verbunden sind, als MCP-Server mit frischem Token. */
export async function appServersFor(botId: string): Promise<{ servers: McpServers; labels: string[] }> {
  const ids = (db.prepare('SELECT app_id FROM bot_apps WHERE bot_id = ?').all(botId) as { app_id: string }[]).map((r) => r.app_id)
  const servers: McpServers = {}
  const labels: string[] = []
  for (const def of CATALOG.filter((a) => ids.includes(a.id))) {
    const tokens = await freshTokens(def.id)
    if (!tokens) continue
    servers[def.id] = { type: 'http', url: def.url, headers: { Authorization: `Bearer ${tokens.accessToken}` } }
    labels.push(def.label)
  }
  return { servers, labels }
}
