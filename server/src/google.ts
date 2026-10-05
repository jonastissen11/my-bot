import { createHash, randomBytes } from 'node:crypto'

// Anmeldung mit Google (OAuth 2.0, Authorization-Code-Flow mit PKCE). Google bestätigt nur, wer jemand ist; wer hinein darf,
// bestimmt die Erlaubnisliste GOOGLE_ALLOWED_EMAILS. Ohne sie bleibt die Google-Anmeldung aus (sonst käme jedes Google-Konto herein).
// Konfiguration per Umgebung: GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET, PUBLIC_URL (z. B. https://server.tailnet.ts.net), GOOGLE_ALLOWED_EMAILS.

const AUTH_URL = 'https://accounts.google.com/o/oauth2/v2/auth'
const TOKEN_URL = 'https://oauth2.googleapis.com/token'
const ISSUERS = ['https://accounts.google.com', 'accounts.google.com']
const PENDING_TTL_MS = 10 * 60_000
const MAX_PENDING = 200

export type LoginMode = 'cookie' | 'code'

export type GoogleConfig = { clientId: string; clientSecret: string; publicUrl: string; allowed: string[] }

export const parseAllowed = (value: string | undefined): string[] =>
  (value ?? '')
    .split(/[,\s;]+/)
    .map((e) => e.trim().toLowerCase())
    .filter(Boolean)

/** Gibt die Konfiguration zurück oder null, wenn die Google-Anmeldung nicht (vollständig) eingerichtet ist. */
export function googleConfig(env: NodeJS.ProcessEnv = process.env): GoogleConfig | null {
  const clientId = env.GOOGLE_CLIENT_ID?.trim()
  const clientSecret = env.GOOGLE_CLIENT_SECRET?.trim()
  const publicUrl = env.PUBLIC_URL?.trim().replace(/\/+$/, '')
  const allowed = parseAllowed(env.GOOGLE_ALLOWED_EMAILS)
  if (!clientId || !clientSecret || !publicUrl || !allowed.length) return null
  if (!/^https?:\/\//i.test(publicUrl)) return null
  return { clientId, clientSecret, publicUrl, allowed }
}

export const redirectUri = (config: GoogleConfig) => `${config.publicUrl}/api/login/google/callback`

type Pending = { verifier: string; mode: LoginMode; expires: number }
const pending = new Map<string, Pending>()

const b64url = (buf: Buffer) => buf.toString('base64url')

function prune(now: number) {
  for (const [state, p] of pending) if (p.expires <= now) pending.delete(state)
  // Notbremse gegen Fluten von Anmeldeversuchen: die ältesten fallen heraus.
  while (pending.size >= MAX_PENDING) pending.delete(pending.keys().next().value as string)
}

/** Beginnt eine Anmeldung: liefert die Google-Adresse und den `state`, der auch als Cookie im Browser gesetzt wird. */
export function startGoogleLogin(config: GoogleConfig, mode: LoginMode, now = Date.now()): { url: string; state: string } {
  prune(now)
  const state = b64url(randomBytes(24))
  const verifier = b64url(randomBytes(32))
  pending.set(state, { verifier, mode, expires: now + PENDING_TTL_MS })
  const params = new URLSearchParams({
    client_id: config.clientId,
    redirect_uri: redirectUri(config),
    response_type: 'code',
    scope: 'openid email',
    state,
    code_challenge: b64url(createHash('sha256').update(verifier).digest()),
    code_challenge_method: 'S256',
    prompt: 'select_account',
  })
  return { url: `${AUTH_URL}?${params}`, state }
}

export type IdClaims = { iss?: string; aud?: string; exp?: number; email?: string; email_verified?: boolean | string }

export function decodeIdToken(idToken: string): IdClaims | null {
  const part = idToken.split('.')[1]
  if (!part) return null
  try {
    return JSON.parse(Buffer.from(part, 'base64url').toString('utf8')) as IdClaims
  } catch {
    return null
  }
}

/** Prüft die Angaben im ID-Token. Gibt die E-Mail-Adresse zurück, wenn dieses Konto hinein darf. */
export function checkClaims(claims: IdClaims | null, config: GoogleConfig, now = Date.now()): string | null {
  if (!claims) return null
  if (!claims.iss || !ISSUERS.includes(claims.iss)) return null
  if (claims.aud !== config.clientId) return null
  if (typeof claims.exp !== 'number' || claims.exp * 1000 <= now) return null
  if (claims.email_verified !== true && claims.email_verified !== 'true') return null
  const email = claims.email?.trim().toLowerCase()
  return email && config.allowed.includes(email) ? email : null
}

export type GoogleResult = { ok: true; email: string; mode: LoginMode } | { ok: false; reason: 'state' | 'exchange' | 'forbidden'; email?: string }

/**
 * Schließt die Anmeldung ab: prüft `state` (Adresse und Cookie müssen übereinstimmen), tauscht den Code gegen ein ID-Token
 * und prüft es. Das ID-Token kommt direkt von Google über TLS, deshalb ist keine Signaturprüfung nötig (so empfiehlt es Google).
 */
export async function finishGoogleLogin(
  config: GoogleConfig,
  input: { code?: string; state?: string; stateCookie?: string },
  fetchImpl: typeof fetch = fetch,
  now = Date.now(),
): Promise<GoogleResult> {
  const { code, state, stateCookie } = input
  const entry = state ? pending.get(state) : undefined
  if (state) pending.delete(state) // ein state gilt nur einmal
  if (!code || !state || !entry || entry.expires <= now || stateCookie !== state) return { ok: false, reason: 'state' }

  let idToken: string | undefined
  try {
    const res = await fetchImpl(TOKEN_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        code,
        client_id: config.clientId,
        client_secret: config.clientSecret,
        redirect_uri: redirectUri(config),
        grant_type: 'authorization_code',
        code_verifier: entry.verifier,
      }),
      signal: AbortSignal.timeout(10_000),
    })
    if (!res.ok) return { ok: false, reason: 'exchange' }
    idToken = ((await res.json()) as { id_token?: string }).id_token
  } catch {
    return { ok: false, reason: 'exchange' }
  }
  if (!idToken) return { ok: false, reason: 'exchange' }

  const claims = decodeIdToken(idToken)
  const email = checkClaims(claims, config, now)
  if (!email) return { ok: false, reason: 'forbidden', email: claims?.email }
  return { ok: true, email, mode: entry.mode }
}

/** Nur für Tests. */
export const resetGoogleLogins = () => pending.clear()
