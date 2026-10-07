// Tests für verbundene Apps: Anmeldung nach MCP-Standard gegen einen nachgebauten App-Server,
// Speichern der Anmeldung, Freigabe pro Bot und Übergabe an die drei CLIs.
import { mkdtempSync } from 'node:fs'
import { createServer, type Server } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
process.env.MYBOT_DATA_DIR = mkdtempSync(join(tmpdir(), 'mybot-apps-test-'))

import { strict as assert } from 'node:assert'
import { after, before, describe, it } from 'node:test'

const { db } = await import('../src/db.js')
const { authorizationUrl, needsRefresh, registerClient, supportsSelfRegistration } = await import('../src/apps/oauth.js')
const store = await import('../src/apps/store.js')
const { agyMcpConfig, claudeMcpArgs, codexMcpArgs } = await import('../src/providers/mcp.js')

/** Nachgebauter App-Server: MCP-Endpunkt mit 401, Metadaten, Registrierung und Token-Ausgabe. */
let server: Server
let base = ''
const seen: { registered?: any; tokenBodies: URLSearchParams[] } = { tokenBodies: [] }

before(async () => {
  server = createServer(async (req, res) => {
    const chunks: Buffer[] = []
    for await (const c of req) chunks.push(c as Buffer)
    const body = Buffer.concat(chunks).toString()
    const json = (status: number, data: unknown) => {
      res.writeHead(status, { 'Content-Type': 'application/json' })
      res.end(JSON.stringify(data))
    }
    if (req.url === '/mcp') {
      res.writeHead(401, { 'WWW-Authenticate': `Bearer resource_metadata="${base}/.well-known/oauth-protected-resource/mcp", scope="default"` })
      return res.end()
    }
    if (req.url === '/.well-known/oauth-protected-resource/mcp') return json(200, { resource: `${base}/mcp`, authorization_servers: [base] })
    // Eine zweite App, deren Anmeldedienst keine automatische Registrierung erlaubt (wie Slack oder GitHub)
    if (req.url === '/noreg-mcp') {
      res.writeHead(401, { 'WWW-Authenticate': `Bearer resource_metadata="${base}/.well-known/oauth-protected-resource/noreg-mcp"` })
      return res.end()
    }
    if (req.url === '/.well-known/oauth-protected-resource/noreg-mcp') return json(200, { resource: `${base}/noreg-mcp`, authorization_servers: [`${base}/noreg`] })
    if (req.url === '/.well-known/oauth-authorization-server/noreg') return json(200, { issuer: `${base}/noreg`, authorization_endpoint: `${base}/authorize`, token_endpoint: `${base}/token` })
    if (req.url === '/.well-known/oauth-authorization-server')
      return json(200, { issuer: base, authorization_endpoint: `${base}/authorize`, token_endpoint: `${base}/token`, registration_endpoint: `${base}/register` })
    if (req.url === '/register') {
      seen.registered = JSON.parse(body)
      return json(201, { client_id: 'client-42' })
    }
    if (req.url === '/token') {
      const params = new URLSearchParams(body)
      seen.tokenBodies.push(params)
      if (params.get('grant_type') === 'authorization_code') return json(200, { access_token: 'access-1', refresh_token: 'refresh-1', expires_in: 3600 })
      if (params.get('grant_type') === 'refresh_token') return json(200, { access_token: 'access-2', expires_in: 3600 })
    }
    json(404, {})
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const address = server.address()
  base = `http://127.0.0.1:${typeof address === 'object' && address ? address.port : 0}`
  // Der Katalog zeigt im Test auf den nachgebauten Server
  store.CATALOG.splice(
    0,
    store.CATALOG.length,
    { id: 'testapp', label: 'Testapp', description: 'Test', url: `${base}/mcp`, domain: 'testapp.example', category: 'produktivitaet' },
    { id: 'noreg', label: 'Ohne Registrierung', description: 'Test', url: `${base}/noreg-mcp`, domain: 'noreg.example', category: 'entwicklung' },
    { id: 'kommt', label: 'Kommt bald', description: 'Test', domain: 'kommt.example', category: 'google', soon: 'Kommt bald' },
  )
})

after(() => server.close())

describe('Anmeldung bei Apps (MCP-OAuth)', () => {
  it('findet die Anmeldeadressen und registriert My Bot selbst', async () => {
    const client = await registerClient(`${base}/mcp`, 'https://box.example/api/apps/callback')
    assert.equal(client.clientId, 'client-42')
    assert.equal(client.tokenEndpoint, `${base}/token`)
    assert.equal(client.scope, 'default')
    assert.deepEqual(seen.registered.redirect_uris, ['https://box.example/api/apps/callback'])
    assert.equal(seen.registered.token_endpoint_auth_method, 'none')
  })

  it('baut die Anmeldeadresse mit PKCE und resource', async () => {
    const client = await registerClient(`${base}/mcp`, 'https://box.example/api/apps/callback')
    const login = authorizationUrl(client)
    const url = new URL(login.url)
    assert.equal(url.searchParams.get('code_challenge_method'), 'S256')
    assert.equal(url.searchParams.get('state'), login.state)
    assert.equal(url.searchParams.get('resource'), `${base}/mcp`)
    assert.ok(login.verifier.length >= 43)
  })

  it('erkennt, ob eine App die automatische Registrierung erlaubt, ohne sich zu registrieren', async () => {
    seen.registered = undefined
    assert.equal(await supportsSelfRegistration(`${base}/mcp`), true)
    assert.equal(await supportsSelfRegistration(`${base}/noreg-mcp`), false)
    assert.equal(seen.registered, undefined)
    await assert.rejects(registerClient(`${base}/noreg-mcp`, 'https://box.example/api/apps/callback'), /keine automatische Registrierung/)
  })

  it('erneuert erst kurz vor Ablauf', () => {
    const now = Date.now()
    assert.equal(needsRefresh({ accessToken: 'a', expiresAt: now + 60 * 60_000 }, now), false)
    assert.equal(needsRefresh({ accessToken: 'a', expiresAt: now + 10 * 60_000 }, now), true)
    assert.equal(needsRefresh({ accessToken: 'a', expiresAt: 0 }, now), false)
  })
})

describe('Apps verbinden und freigeben', () => {
  const botId = 'bot-1'
  before(() => {
    db.prepare("INSERT INTO bots (id, name, provider, created_at) VALUES (?, 'Sofia', 'claude', 0)").run(botId)
    db.prepare("INSERT INTO bots (id, name, provider, created_at) VALUES ('bot-2', 'Peter', 'codex', 0)").run()
  })

  it('kompletter Ablauf: verbinden, Bot freigeben, Token an den Bot geben', async () => {
    const url = new URL(await store.startConnect('testapp', 'https://box.example/api/apps/callback'))
    await assert.rejects(store.finishConnect('falscher-state', 'code'), /abgelaufen/)
    const def = await store.finishConnect(url.searchParams.get('state')!, 'code-1')
    assert.equal(def.id, 'testapp')
    assert.equal(seen.tokenBodies.at(-1)?.get('code'), 'code-1')
    assert.ok(seen.tokenBodies.at(-1)?.get('code_verifier'))

    // Ohne Freigabe bekommt kein Bot die App
    assert.deepEqual((await store.appServersFor(botId)).labels, [])
    store.setAppBots('testapp', [botId, 'gibt-es-nicht'])
    assert.deepEqual(store.listApps()[0].botIds, [botId])
    const { servers, labels } = await store.appServersFor(botId)
    assert.deepEqual(labels, ['Testapp'])
    assert.deepEqual(servers.testapp, { type: 'http', url: `${base}/mcp`, headers: { Authorization: 'Bearer access-1' } })
    assert.deepEqual((await store.appServersFor('bot-2')).labels, [])
  })

  it('erneuert ein bald ablaufendes Token und behält das Erneuerungstoken', async () => {
    db.prepare('UPDATE apps SET tokens = ? WHERE id = ?').run(JSON.stringify({ accessToken: 'alt', refreshToken: 'refresh-1', expiresAt: Date.now() + 60_000 }), 'testapp')
    const { servers } = await store.appServersFor(botId)
    assert.deepEqual(servers.testapp, { type: 'http', url: `${base}/mcp`, headers: { Authorization: 'Bearer access-2' } })
    const saved = JSON.parse((db.prepare('SELECT tokens FROM apps WHERE id = ?').get('testapp') as { tokens: string }).tokens)
    assert.equal(saved.refreshToken, 'refresh-1')
  })

  it('nach dem Trennen bekommt kein Bot mehr die App, die Freigabe bleibt für später', async () => {
    store.disconnect('testapp')
    assert.equal(store.listApps()[0].connected, false)
    assert.deepEqual((await store.appServersFor(botId)).labels, [])
    assert.deepEqual(store.listApps()[0].botIds, [botId])
  })

  it('beim Löschen eines Bots verschwindet seine Freigabe', () => {
    db.prepare('DELETE FROM bots WHERE id = ?').run(botId)
    assert.deepEqual(store.listApps()[0].botIds, [])
  })
})

describe('Marketplace', () => {
  const byId = () => Object.fromEntries(store.listApps().map((a) => [a.id, a]))

  it('prüft, welche Apps sich verbinden lassen; „bald“ und Netzfehler werden nicht als verfügbar gezeigt', async () => {
    store.resetAvailability()
    assert.equal(byId().noreg.available, 'unknown')
    assert.equal(byId().kommt.available, 'no')
    await store.checkAvailability()
    assert.equal(byId().testapp.available, 'yes')
    assert.equal(byId().noreg.available, 'no')
    assert.equal(byId().kommt.available, 'no')
    // Die Adresse des MCP-Servers bleibt auf dem Server
    assert.equal('url' in byId().testapp, false)

    store.resetAvailability()
    await store.checkAvailability(async () => {
      throw new Error('offline')
    })
    assert.equal(byId().testapp.available, 'unknown')
  })

  it('prüft höchstens einmal am Tag, nach einem Netzfehler aber nach einer Stunde wieder', async () => {
    store.resetAvailability()
    let calls = 0
    const counting = async () => {
      calls++
      return true
    }
    await store.checkAvailability(counting, 0)
    assert.equal(calls, 2) // testapp und noreg, nicht die App ohne Adresse
    await store.checkAvailability(counting, 23 * 60 * 60_000)
    assert.equal(calls, 2)
    await store.checkAvailability(counting, 25 * 60 * 60_000)
    assert.equal(calls, 4)

    store.resetAvailability()
    await store.checkAvailability(async () => Promise.reject(new Error('offline')), 0)
    calls = 0
    await store.checkAvailability(counting, 30 * 60_000)
    assert.equal(calls, 0)
    await store.checkAvailability(counting, 61 * 60_000)
    assert.equal(calls, 2)
  })

  it('Apps, die noch nicht gehen, lassen sich nicht verbinden', async () => {
    await assert.rejects(store.startConnect('kommt', 'https://box.example/api/apps/callback'), /Kommt bald/)
    await assert.rejects(store.startConnect('gibt-es-nicht', 'https://box.example/api/apps/callback'), /Unbekannte App/)
  })

  it('Symbole: speichert nur echte PNG-Dateien und versucht es nicht dauernd neu', async () => {
    const { appIcon } = await import('../src/apps/icons.js')
    const png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(20)])
    let calls = 0
    const fake = (body: Buffer, status = 200) =>
      (async (url: string) => {
        calls++
        assert.match(url, /domain=testapp\.example/)
        return new Response(new Uint8Array(body), { status })
      }) as unknown as typeof fetch

    assert.equal(await appIcon('gibt-es-nicht', fake(png)), null)
    assert.equal(await appIcon('testapp', fake(Buffer.from('<html>'), 200), 1000), null)
    assert.equal(await appIcon('testapp', fake(png), 2000), null) // kurz nach einem Fehlschlag: nicht gleich wieder fragen
    assert.equal(calls, 1)
    assert.deepEqual(await appIcon('testapp', fake(png), 1000 + 7 * 60 * 60_000), png)
    assert.deepEqual(await appIcon('testapp', fake(Buffer.from('x')), 0), png) // danach aus der Datei
    assert.equal(calls, 2)
  })
})

describe('Übergabe an die CLIs', () => {
  const servers = {
    browser: { type: 'stdio' as const, command: 'playwright-mcp', args: ['--cdp-endpoint', 'http://127.0.0.1:9223'], env: { DISPLAY: ':11' } },
    notion: { type: 'http' as const, url: 'https://mcp.notion.com/mcp', headers: { Authorization: 'Bearer abc' } },
  }

  it('Claude: nur diese Server, ohne die Connectors des Kontos', () => {
    const args = claudeMcpArgs(servers)
    assert.equal(args[0], '--strict-mcp-config')
    const config = JSON.parse(args[2]).mcpServers
    assert.deepEqual(config.notion, { type: 'http', url: 'https://mcp.notion.com/mcp', headers: { Authorization: 'Bearer abc' } })
    assert.equal(config.browser.command, 'playwright-mcp')
  })

  it('Codex: Konfiguration als TOML-Überschreibungen', () => {
    const args = codexMcpArgs(servers)
    assert.ok(args.includes('mcp_servers.notion.url="https://mcp.notion.com/mcp"'))
    assert.ok(args.includes('mcp_servers.notion.http_headers={ "Authorization" = "Bearer abc" }'))
    assert.ok(args.includes('mcp_servers.browser.env={ "DISPLAY" = ":11" }'))
  })

  it('Antigravity: Datei im Arbeitsordner mit serverUrl', () => {
    const config = JSON.parse(agyMcpConfig(servers)).mcpServers
    assert.deepEqual(config.notion, { serverUrl: 'https://mcp.notion.com/mcp', headers: { Authorization: 'Bearer abc' } })
    assert.deepEqual(config.browser.args, ['--cdp-endpoint', 'http://127.0.0.1:9223'])
  })
})
