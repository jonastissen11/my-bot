// Unit-Tests für die Anmeldung mit Google: Konfiguration, state/PKCE, Prüfung des ID-Tokens. Google selbst wird durch ein Fake ersetzt.
import { strict as assert } from 'node:assert'
import { beforeEach, describe, it } from 'node:test'
import { checkClaims, finishGoogleLogin, googleConfig, parseAllowed, redirectUri, resetGoogleLogins, startGoogleLogin } from '../src/google.js'

const env = { GOOGLE_CLIENT_ID: 'client-1', GOOGLE_CLIENT_SECRET: 'secret', PUBLIC_URL: 'https://box.example.ts.net/', GOOGLE_ALLOWED_EMAILS: 'Jonas@Example.com, zweite@example.com' }
const config = googleConfig(env)!

const idToken = (claims: object) => `x.${Buffer.from(JSON.stringify(claims)).toString('base64url')}.y`
const goodClaims = { iss: 'https://accounts.google.com', aud: 'client-1', exp: Math.floor(Date.now() / 1000) + 600, email: 'jonas@example.com', email_verified: true }
const fakeGoogle = (body: unknown, status = 200) => (async () => new Response(JSON.stringify(body), { status })) as unknown as typeof fetch

describe('Google-Konfiguration', () => {
  it('ist nur mit allen vier Angaben aktiv', () => {
    assert.ok(config)
    for (const key of Object.keys(env)) assert.equal(googleConfig({ ...env, [key]: '' }), null, `ohne ${key}`)
  })

  it('ohne Erlaubnisliste bleibt die Anmeldung aus (sonst käme jedes Google-Konto herein)', () => {
    assert.equal(googleConfig({ ...env, GOOGLE_ALLOWED_EMAILS: ' , ' }), null)
  })

  it('normalisiert Adressen und die öffentliche URL', () => {
    assert.deepEqual(parseAllowed('A@x.de; b@x.de\nC@x.de'), ['a@x.de', 'b@x.de', 'c@x.de'])
    assert.equal(redirectUri(config), 'https://box.example.ts.net/api/login/google/callback')
  })

  it('verlangt eine http(s)-Adresse', () => {
    assert.equal(googleConfig({ ...env, PUBLIC_URL: 'box.example.ts.net' }), null)
  })
})

describe('Google-ID-Token prüfen', () => {
  it('akzeptiert ein gültiges Token (Groß/Kleinschreibung egal)', () => {
    assert.equal(checkClaims({ ...goodClaims, email: 'JONAS@example.com' }, config), 'jonas@example.com')
  })

  it('lehnt falschen Aussteller, falsche Client-ID und abgelaufene Token ab', () => {
    assert.equal(checkClaims({ ...goodClaims, iss: 'https://evil.example' }, config), null)
    assert.equal(checkClaims({ ...goodClaims, aud: 'anderer-client' }, config), null)
    assert.equal(checkClaims({ ...goodClaims, exp: Math.floor(Date.now() / 1000) - 1 }, config), null)
    assert.equal(checkClaims(null, config), null)
  })

  it('lehnt unbestätigte und nicht erlaubte Adressen ab', () => {
    assert.equal(checkClaims({ ...goodClaims, email_verified: false }, config), null)
    assert.equal(checkClaims({ ...goodClaims, email: 'fremd@example.com' }, config), null)
    assert.equal(checkClaims({ ...goodClaims, email: undefined }, config), null)
  })
})

describe('Anmeldeablauf', () => {
  beforeEach(resetGoogleLogins)

  it('schickt PKCE und state an Google', () => {
    const { url, state } = startGoogleLogin(config, 'cookie')
    const u = new URL(url)
    assert.equal(u.origin + u.pathname, 'https://accounts.google.com/o/oauth2/v2/auth')
    assert.equal(u.searchParams.get('client_id'), 'client-1')
    assert.equal(u.searchParams.get('state'), state)
    assert.equal(u.searchParams.get('code_challenge_method'), 'S256')
    assert.equal(u.searchParams.get('redirect_uri'), redirectUri(config))
    assert.ok(u.searchParams.get('code_challenge'))
  })

  it('erfolgreiche Anmeldung liefert E-Mail und Modus', async () => {
    const { state } = startGoogleLogin(config, 'code')
    const result = await finishGoogleLogin(config, { code: 'abc', state, stateCookie: state }, fakeGoogle({ id_token: idToken(goodClaims) }))
    assert.deepEqual(result, { ok: true, email: 'jonas@example.com', mode: 'code' })
  })

  it('schickt den passenden code_verifier zu Google', async () => {
    const { url, state } = startGoogleLogin(config, 'cookie')
    let sent: URLSearchParams | undefined
    const spy = (async (_url: string, init: RequestInit) => {
      sent = init.body as URLSearchParams
      return new Response(JSON.stringify({ id_token: idToken(goodClaims) }))
    }) as unknown as typeof fetch
    await finishGoogleLogin(config, { code: 'abc', state, stateCookie: state }, spy)
    const { createHash } = await import('node:crypto')
    const challenge = createHash('sha256').update(sent!.get('code_verifier')!).digest('base64url')
    assert.equal(new URL(url).searchParams.get('code_challenge'), challenge)
    assert.equal(sent!.get('code'), 'abc')
  })

  it('ohne passendes state-Cookie wird abgelehnt (fremder Browser / CSRF)', async () => {
    const { state } = startGoogleLogin(config, 'cookie')
    const result = await finishGoogleLogin(config, { code: 'abc', state, stateCookie: 'anderes' }, fakeGoogle({ id_token: idToken(goodClaims) }))
    assert.deepEqual(result, { ok: false, reason: 'state' })
  })

  it('ein state gilt nur einmal und läuft ab', async () => {
    const { state } = startGoogleLogin(config, 'cookie')
    const ok = await finishGoogleLogin(config, { code: 'abc', state, stateCookie: state }, fakeGoogle({ id_token: idToken(goodClaims) }))
    assert.equal(ok.ok, true)
    const again = await finishGoogleLogin(config, { code: 'abc', state, stateCookie: state }, fakeGoogle({ id_token: idToken(goodClaims) }))
    assert.deepEqual(again, { ok: false, reason: 'state' })

    const old = startGoogleLogin(config, 'cookie', 1000)
    const expired = await finishGoogleLogin(config, { code: 'abc', state: old.state, stateCookie: old.state }, fakeGoogle({}), 1000 + 11 * 60_000)
    assert.deepEqual(expired, { ok: false, reason: 'state' })
  })

  it('unbekanntes state wird abgelehnt', async () => {
    const result = await finishGoogleLogin(config, { code: 'abc', state: 'erfunden', stateCookie: 'erfunden' }, fakeGoogle({ id_token: idToken(goodClaims) }))
    assert.deepEqual(result, { ok: false, reason: 'state' })
  })

  it('Fehler beim Tausch mit Google und fremde Konten werden abgelehnt', async () => {
    let s = startGoogleLogin(config, 'cookie').state
    assert.deepEqual(await finishGoogleLogin(config, { code: 'abc', state: s, stateCookie: s }, fakeGoogle({ error: 'invalid_grant' }, 400)), { ok: false, reason: 'exchange' })

    s = startGoogleLogin(config, 'cookie').state
    const throwing = (async () => {
      throw new Error('offline')
    }) as unknown as typeof fetch
    assert.deepEqual(await finishGoogleLogin(config, { code: 'abc', state: s, stateCookie: s }, throwing), { ok: false, reason: 'exchange' })

    s = startGoogleLogin(config, 'cookie').state
    const stranger = await finishGoogleLogin(config, { code: 'abc', state: s, stateCookie: s }, fakeGoogle({ id_token: idToken({ ...goodClaims, email: 'fremd@example.com' }) }))
    assert.deepEqual(stranger, { ok: false, reason: 'forbidden', email: 'fremd@example.com' })
  })
})
