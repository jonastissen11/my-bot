import { createHash, randomBytes } from 'node:crypto'

// Anmeldung bei Apps, die als entfernter MCP-Server laufen (z. B. Notion), nach dem MCP-Standard:
// 1. Der Server antwortet ohne Token mit 401 und verweist auf seine Metadaten (RFC 9728).
// 2. Dort steht der Anmeldedienst; dessen Metadaten (RFC 8414) nennen Anmelde-, Token- und Registrierungsadresse.
// 3. My Bot registriert sich dort selbst als App (RFC 7591), es braucht also keine eigene Einrichtung beim Anbieter.
// 4. Anmeldung im Browser mit PKCE; danach hält My Bot Zugangs- und Erneuerungstoken und erneuert sie selbst.

export interface OAuthClient {
  clientId: string
  clientSecret?: string
  redirectUri: string
  authorizationEndpoint: string
  tokenEndpoint: string
  /** Adresse des MCP-Servers, für die das Token gilt (RFC 8707). Leer bei Diensten ohne MCP-Anmeldung (Google). */
  resource: string
  scope?: string
  /** Zusätzliche Angaben für die Anmeldeseite (Google: access_type=offline, damit es ein Erneuerungstoken gibt). */
  authParams?: Record<string, string>
}

export interface OAuthTokens {
  accessToken: string
  refreshToken?: string
  /** Zeitpunkt in ms, ab dem das Zugangstoken abgelaufen ist (0 = unbekannt). */
  expiresAt: number
}

const getJson = async (url: string): Promise<any> => {
  const res = await fetch(url, { headers: { Accept: 'application/json' }, signal: AbortSignal.timeout(15_000) })
  if (!res.ok) throw new Error(`${url} antwortet mit ${res.status}`)
  return res.json()
}

interface Discovery {
  /** Metadaten des MCP-Servers (RFC 9728) */
  prm: any
  /** Metadaten des Anmeldedienstes (RFC 8414) */
  as: any
  /** Berechtigungen aus der 401-Antwort, falls genannt */
  scope?: string
}

/** Schritte 1 und 2: findet heraus, wo man sich für einen MCP-Server anmeldet. Registriert noch nichts. */
async function discover(resource: string): Promise<Discovery> {
  // Schritt 1: Metadaten des Servers (Verweis aus der 401-Antwort, sonst der übliche Ort)
  const probe = await fetch(resource, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'My Bot', version: '1' } } }),
    signal: AbortSignal.timeout(15_000),
  })
  await probe.body?.cancel().catch(() => {})
  const header = probe.headers.get('www-authenticate') ?? ''
  const url = new URL(resource)
  const metadataUrl = /resource_metadata="([^"]+)"/.exec(header)?.[1] ?? `${url.origin}/.well-known/oauth-protected-resource${url.pathname}`
  const scope = /scope="([^"]+)"/.exec(header)?.[1]
  const prm = await getJson(metadataUrl).catch(() => ({ authorization_servers: [url.origin] }))
  const issuer = String(prm.authorization_servers?.[0] ?? url.origin).replace(/\/+$/, '')

  // Schritt 2: Metadaten des Anmeldedienstes
  const issuerUrl = new URL(issuer)
  const path = issuerUrl.pathname === '/' ? '' : issuerUrl.pathname
  const as =
    (await getJson(`${issuerUrl.origin}/.well-known/oauth-authorization-server${path}`).catch(() => null)) ??
    (await getJson(`${issuerUrl.origin}/.well-known/openid-configuration${path}`))
  return { prm, as, scope }
}

/**
 * Lässt sich My Bot bei dieser App selbst anmelden? Prüft nur die öffentlichen Metadaten (Schritte 1 und 2),
 * registriert nichts. Nicht jede App erlaubt die automatische Registrierung (z. B. Slack, GitHub).
 */
export async function supportsSelfRegistration(resource: string): Promise<boolean> {
  const { as } = await discover(resource)
  return !!(as?.authorization_endpoint && as?.token_endpoint && as?.registration_endpoint)
}

/** Findet heraus, wo man sich für einen MCP-Server anmeldet, und registriert My Bot dort als App. */
export async function registerClient(resource: string, redirectUri: string): Promise<OAuthClient> {
  const { prm, as, scope } = await discover(resource)
  if (!as.authorization_endpoint || !as.token_endpoint) throw new Error('Der Anmeldedienst nennt keine Anmeldeadressen')
  if (!as.registration_endpoint) throw new Error('Diese App erlaubt keine automatische Registrierung')

  // Schritt 3: My Bot als App registrieren
  const reg = await fetch(as.registration_endpoint, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify({
      client_name: 'My Bot',
      redirect_uris: [redirectUri],
      grant_types: ['authorization_code', 'refresh_token'],
      response_types: ['code'],
      token_endpoint_auth_method: 'none',
    }),
    signal: AbortSignal.timeout(15_000),
  })
  if (!reg.ok) throw new Error(`Registrierung abgelehnt (${reg.status}): ${(await reg.text()).slice(0, 200)}`)
  const client = await reg.json()
  return {
    clientId: String(client.client_id),
    clientSecret: client.client_secret ? String(client.client_secret) : undefined,
    redirectUri,
    authorizationEndpoint: as.authorization_endpoint,
    tokenEndpoint: as.token_endpoint,
    resource: String(prm.resource ?? resource),
    scope: scope ?? (Array.isArray(prm.scopes_supported) ? prm.scopes_supported.join(' ') : undefined),
  }
}

export interface PendingLogin {
  verifier: string
  state: string
  url: string
}

/** Baut die Adresse der Anmeldeseite (PKCE mit S256). */
export function authorizationUrl(client: OAuthClient): PendingLogin {
  const verifier = randomBytes(32).toString('base64url')
  const state = randomBytes(16).toString('base64url')
  const url = new URL(client.authorizationEndpoint)
  url.searchParams.set('response_type', 'code')
  url.searchParams.set('client_id', client.clientId)
  url.searchParams.set('redirect_uri', client.redirectUri)
  url.searchParams.set('code_challenge', createHash('sha256').update(verifier).digest('base64url'))
  url.searchParams.set('code_challenge_method', 'S256')
  url.searchParams.set('state', state)
  if (client.resource) url.searchParams.set('resource', client.resource)
  if (client.scope) url.searchParams.set('scope', client.scope)
  for (const [k, v] of Object.entries(client.authParams ?? {})) url.searchParams.set(k, v)
  return { verifier, state, url: url.toString() }
}

async function tokenRequest(client: OAuthClient, params: Record<string, string>): Promise<OAuthTokens & { refreshToken?: string }> {
  const body = new URLSearchParams({ ...params, client_id: client.clientId })
  if (client.resource) body.set('resource', client.resource)
  if (client.clientSecret) body.set('client_secret', client.clientSecret)
  const res = await fetch(client.tokenEndpoint, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' },
    body,
    signal: AbortSignal.timeout(15_000),
  })
  const data: any = await res.json().catch(() => ({}))
  if (!res.ok || !data.access_token) throw new Error(`Token abgelehnt (${res.status}): ${data.error_description ?? data.error ?? ''}`.trim())
  return {
    accessToken: String(data.access_token),
    refreshToken: data.refresh_token ? String(data.refresh_token) : undefined,
    expiresAt: data.expires_in ? Date.now() + Number(data.expires_in) * 1000 : 0,
  }
}

/** Tauscht den Code aus der Rückleitung gegen Tokens. */
export const exchangeCode = (client: OAuthClient, code: string, verifier: string) =>
  tokenRequest(client, { grant_type: 'authorization_code', code, redirect_uri: client.redirectUri, code_verifier: verifier })

/** Holt ein neues Zugangstoken; behält das alte Erneuerungstoken, wenn der Dienst kein neues schickt. */
export async function refreshTokens(client: OAuthClient, tokens: OAuthTokens): Promise<OAuthTokens> {
  if (!tokens.refreshToken) throw new Error('Kein Erneuerungstoken, bitte neu verbinden')
  const fresh = await tokenRequest(client, { grant_type: 'refresh_token', refresh_token: tokens.refreshToken })
  return { ...fresh, refreshToken: fresh.refreshToken ?? tokens.refreshToken }
}

/** Muss das Token vor einem Bot-Lauf erneuert werden? (Ein Lauf darf bis zu 20 Minuten dauern.) */
export const needsRefresh = (tokens: OAuthTokens, now = Date.now(), marginMs = 25 * 60_000) =>
  tokens.expiresAt > 0 && tokens.expiresAt - now < marginMs
