// Tests für Gmail, Google Kalender und Google Drive gegen ein nachgebautes Google:
// Werkzeuge im Arbeitsrechner (google-mcp.cjs), Anmeldung, Freigabe von Mails und das Ausführen nach dem Genehmigen.
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { createServer, type Server } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { spawn } from 'node:child_process'
import { createRequire } from 'node:module'
process.env.MYBOT_DATA_DIR = mkdtempSync(join(tmpdir(), 'mybot-google-test-'))
process.env.TZ = 'Europe/Berlin'
process.env.GOOGLE_CLIENT_ID = 'google-client'
process.env.GOOGLE_CLIENT_SECRET = 'google-secret'

import { strict as assert } from 'node:assert'
import { after, before, describe, it } from 'node:test'

const { db } = await import('../src/db.js')
const store = await import('../src/apps/store.js')
const google = await import('../src/apps/google.js')
const { applyToolCalls, toolSpecs } = await import('../src/tools.js')
const lib = createRequire(import.meta.url)('../src/apps/google-mcp.cjs')

const b64 = (s: string) => Buffer.from(s, 'utf8').toString('base64url')
let server: Server
let base = ''
const seen: { method: string; url: string; body: string }[] = []
const last = (path: string) => [...seen].reverse().find((r) => r.url.startsWith(path))

before(async () => {
  server = createServer(async (req, res) => {
    const chunks: Buffer[] = []
    for await (const c of req) chunks.push(c as Buffer)
    const body = Buffer.concat(chunks).toString()
    seen.push({ method: req.method!, url: req.url!, body })
    const json = (status: number, data: unknown) => {
      res.writeHead(status, { 'Content-Type': 'application/json' })
      res.end(JSON.stringify(data))
    }
    const url = new URL(req.url!, base)
    const p = url.pathname
    if (p === '/token') {
      const params = new URLSearchParams(body)
      return json(200, { access_token: 'tok', refresh_token: params.get('grant_type') === 'authorization_code' ? 'refresh-g' : undefined, expires_in: 3600 })
    }
    if (req.headers.authorization !== 'Bearer tok') return json(401, { error: { message: 'Invalid Credentials' } })
    const head = (name: string, value: string) => ({ name, value })
    const mail = {
      id: 'm1',
      threadId: 't1',
      labelIds: ['INBOX', 'UNREAD'],
      snippet: 'Die Heizung …',
      payload: {
        mimeType: 'multipart/mixed',
        headers: [head('From', 'Vermieter <v@example.de>'), head('To', 'jonas@example.de'), head('Subject', 'Heizung'), head('Date', 'Mon, 5 Oct 2026 10:00:00 +0200'), head('Message-ID', '<abc@example.de>')],
        parts: [
          { mimeType: 'text/plain', body: { data: b64('Hallo Jonas,\nder Monteur kommt Donnerstag.') } },
          { mimeType: 'application/pdf', filename: 'Rechnung.pdf', body: { attachmentId: 'a1', size: 2048 } },
        ],
      },
    }
    if (p === '/gmail/v1/users/me/messages' && req.method === 'GET') return json(200, { messages: [{ id: 'm1' }] })
    if (p === '/gmail/v1/users/me/messages/m1') return json(200, mail)
    if (p === '/gmail/v1/users/me/messages/m1/attachments/a1') return json(200, { data: b64('%PDF-1.4 test') })
    if (p === '/gmail/v1/users/me/drafts') return json(200, { id: 'd1' })
    if (p === '/gmail/v1/users/me/messages/send') return json(200, { id: 's1' })
    if (p === '/gmail/v1/users/me/messages/batchModify') return json(204, {})
    // Wie bei Google: calendars/primary braucht eine Berechtigung, die My Bot nicht anfragt
    if (p === '/calendar/v3/calendars/primary' && req.method === 'GET') return json(403, { error: { message: 'Request had insufficient authentication scopes.' } })
    if (p === '/calendar/v3/users/me/calendarList')
      return json(200, { items: [{ id: 'jonas@example.de', primary: true, summary: 'Jonas', timeZone: 'Europe/Berlin' }, { id: 'familie', selected: true, summary: 'Familie', timeZone: 'Europe/Berlin' }] })
    if (p === '/calendar/v3/calendars/jonas%40example.de/events')
      return json(200, { items: [{ id: 'e2', summary: 'Volleyball', start: { dateTime: '2026-10-12T19:00:00+02:00' }, end: { dateTime: '2026-10-12T21:00:00+02:00' } }] })
    if (p === '/calendar/v3/calendars/familie/events') return json(200, { items: [{ id: 'e1', summary: 'Oma Geburtstag', start: { date: '2026-10-10' }, end: { date: '2026-10-11' } }] })
    if (p === '/calendar/v3/calendars/primary/events' && req.method === 'POST') return json(200, { id: 'neu', ...JSON.parse(body) })
    if (p === '/calendar/v3/calendars/primary/events/e2' && req.method === 'GET')
      return json(200, { id: 'e2', summary: 'Volleyball', start: { dateTime: '2026-10-12T19:00:00+02:00' }, end: { dateTime: '2026-10-12T21:00:00+02:00' } })
    if (p === '/calendar/v3/calendars/primary/events/e2' && req.method === 'PATCH') return json(200, { id: 'e2', summary: 'Volleyball', ...JSON.parse(body) })
    if (p === '/calendar/v3/calendars/primary/events/e2' && req.method === 'DELETE') return json(204, {})
    if (p === '/drive/v3/files' && req.method === 'GET') return json(200, { files: [{ id: 'f1', name: 'Einkaufsliste', mimeType: 'application/vnd.google-apps.document', modifiedTime: '2026-10-06T08:00:00Z', webViewLink: 'https://docs/f1' }] })
    if (p === '/drive/v3/files/f1' && url.searchParams.get('fields')) return json(200, { id: 'f1', name: 'Einkaufsliste', mimeType: 'application/vnd.google-apps.document' })
    if (p === '/drive/v3/files/f1/export') {
      res.writeHead(200, { 'Content-Type': 'text/plain' })
      return res.end('Milch\nBrot')
    }
    if (p === '/drive/v3/files/f2' && url.searchParams.get('fields')) return json(200, { id: 'f2', name: 'Vertrag.pdf', mimeType: 'application/pdf', size: '10' })
    if (p === '/drive/v3/files/f2') {
      res.writeHead(200, { 'Content-Type': 'application/pdf' })
      return res.end('%PDF-1.4 x')
    }
    if (p === '/upload/drive/v3/files') return json(200, { id: 'up1', name: 'liste.txt', webViewLink: 'https://drive/up1' })
    json(404, { error: { message: 'nicht gefunden: ' + p } })
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const address = server.address()
  base = `http://127.0.0.1:${typeof address === 'object' && address ? address.port : 0}`
  process.env.GOOGLE_API_BASE = base
  process.env.GOOGLE_TOKEN_URL = `${base}/token`
  db.prepare("INSERT INTO bots (id, name, provider, created_at) VALUES ('sek', 'Selma', 'codex', 0)").run()
})

after(() => server.close())

const tool = (app: string, name: string, token = 'tok') => lib.toolsFor(app, token, base).find((t: { name: string }) => t.name === name)

describe('Gmail-Werkzeuge', () => {
  it('sucht Mails und zeigt Absender, Betreff und ungelesen', async () => {
    const out = await tool('gmail', 'gmail_suchen').run({ suche: 'is:unread' })
    assert.match(out, /Von: Vermieter <v@example.de>/)
    assert.match(out, /Betreff: Heizung/)
    assert.match(out, /\[ungelesen\]/)
    assert.match(last('/gmail/v1/users/me/messages?')!.url, /q=is%3Aunread/)
  })

  it('liest eine Mail mit Text und Anhängen', async () => {
    const out = await tool('gmail', 'gmail_lesen').run({ id: 'm1' })
    assert.match(out, /der Monteur kommt Donnerstag/)
    assert.match(out, /Anhänge: Rechnung\.pdf \(2 KB\)/)
  })

  it('speichert Anhänge im Ordner des Bots', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'mybot-bot-'))
    const cwd = process.cwd()
    process.chdir(dir)
    try {
      const out = await tool('gmail', 'gmail_anhang_speichern').run({ id: 'm1' })
      assert.match(out, /Gmail-Anhänge\/Rechnung\.pdf/)
      assert.equal(readFileSync(join(dir, 'Gmail-Anhänge', 'Rechnung.pdf'), 'utf8'), '%PDF-1.4 test')
    } finally {
      process.chdir(cwd)
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('Entwurf als Antwort: gleicher Verlauf, Re:-Betreff, Umlaute korrekt kodiert', async () => {
    await tool('gmail', 'gmail_entwurf').run({ an: 'Müller <v@example.de>', text: 'Grüße, danke!', antwort_auf: 'm1' })
    const { message } = JSON.parse(last('/gmail/v1/users/me/drafts')!.body)
    assert.equal(message.threadId, 't1')
    const raw = Buffer.from(message.raw, 'base64url').toString('utf8')
    assert.match(raw, /^To: =\?UTF-8\?B\?TcO8bGxlcg==\?= <v@example\.de>/m)
    assert.match(raw, /^Subject: Re: Heizung/m)
    assert.match(raw, /^In-Reply-To: <abc@example\.de>/m)
    const text = Buffer.from(raw.split('\r\n\r\n')[1].replace(/\r\n/g, ''), 'base64').toString('utf8')
    assert.equal(text, 'Grüße, danke!')
  })

  it('markiert Mails als gelesen und archiviert sie', async () => {
    await tool('gmail', 'gmail_markieren').run({ ids: 'm1, m2', gelesen: true, archivieren: true })
    assert.deepEqual(JSON.parse(last('/gmail/v1/users/me/messages/batchModify')!.body), { ids: ['m1', 'm2'], addLabelIds: [], removeLabelIds: ['UNREAD', 'INBOX'] })
  })

  it('kann selbst keine Mails senden (das macht nur My Bot nach der Freigabe)', () => {
    const names = lib.toolsFor('gmail', 'tok', base).map((t: { name: string }) => t.name)
    assert.ok(!names.some((n: string) => /send/.test(n)))
  })

  it('abgelaufener Zugang gibt eine verständliche Meldung', async () => {
    await assert.rejects(tool('gmail', 'gmail_suchen', 'falsch').run({}), /Zugang zu Google ist abgelaufen/)
  })
})

describe('Kalender-Werkzeuge', () => {
  it('zeigt Termine aus allen Kalendern, sortiert und in Ortszeit', async () => {
    const out = await tool('gcal', 'kalender_termine').run({ von: '2026-10-08', bis: '2026-10-14' })
    assert.ok(out.indexOf('Oma Geburtstag') < out.indexOf('Volleyball'))
    assert.match(out, /Sa\., 10\.10\.2026 \(ganztägig\) · Oma Geburtstag · Kalender: Familie/)
    assert.match(out, /Mo\., 12\.10\.2026 19:00–21:00 · Volleyball/)
    // „bis“ zählt den ganzen Tag mit; 8.10. 00:00 in Berlin = 7.10. 22:00 UTC
    const q = new URL(last('/calendar/v3/calendars/familie/events')!.url, base).searchParams
    assert.equal(q.get('timeMin'), '2026-10-07T22:00:00.000Z')
    assert.equal(q.get('timeMax'), '2026-10-14T22:00:00.000Z')
  })

  it('trägt Termine in Ortszeit ein (Sommer- und Winterzeit), ohne Einladungen', async () => {
    await tool('gcal', 'kalender_eintragen').run({ titel: 'Zahnarzt', start: '2026-10-20T14:00' })
    let sent = JSON.parse(last('/calendar/v3/calendars/primary/events')!.body)
    assert.equal(sent.start.dateTime, '2026-10-20T12:00:00.000Z')
    assert.equal(sent.end.dateTime, '2026-10-20T13:00:00.000Z')
    assert.match(last('/calendar/v3/calendars/primary/events')!.url, /sendUpdates=none/)
    await tool('gcal', 'kalender_eintragen').run({ titel: 'Arzt', start: '2026-11-20T14:00', ende: '2026-11-20T14:30' })
    sent = JSON.parse(last('/calendar/v3/calendars/primary/events')!.body)
    assert.equal(sent.start.dateTime, '2026-11-20T13:00:00.000Z')
    assert.equal(sent.end.dateTime, '2026-11-20T13:30:00.000Z')
    // Ganztägig: „ende“ ist der letzte Tag
    await tool('gcal', 'kalender_eintragen').run({ titel: 'Urlaub', start: '2026-12-21', ende: '2026-12-23' })
    sent = JSON.parse(last('/calendar/v3/calendars/primary/events')!.body)
    assert.deepEqual([sent.start, sent.end], [{ date: '2026-12-21' }, { date: '2026-12-24' }])
  })

  it('verschiebt einen Termin und behält die Dauer', async () => {
    await tool('gcal', 'kalender_aendern').run({ id: 'e2', start: '2026-10-13T18:00' })
    const sent = JSON.parse(last('/calendar/v3/calendars/primary/events/e2')!.body)
    assert.equal(sent.start.dateTime, '2026-10-13T16:00:00.000Z')
    assert.equal(sent.end.dateTime, '2026-10-13T18:00:00.000Z')
  })
})

describe('Drive-Werkzeuge', () => {
  it('sucht und liest Google-Dokumente als Text', async () => {
    assert.match(await tool('gdrive', 'drive_suchen').run({ suche: "Jonas' Liste" }), /Einkaufsliste · Google-Dokument/)
    assert.match(new URL(last('/drive/v3/files?')!.url, base).searchParams.get('q')!, /name contains 'Jonas\\' Liste'/)
    assert.equal(await tool('gdrive', 'drive_lesen').run({ id: 'f1' }), 'Einkaufsliste (Google-Dokument):\n\nMilch\nBrot')
  })

  it('legt andere Dateien im Ordner des Bots ab und lädt Dateien hoch', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'mybot-bot-'))
    const cwd = process.cwd()
    process.chdir(dir)
    try {
      assert.match(await tool('gdrive', 'drive_lesen').run({ id: 'f2' }), /gespeichert unter Drive\/Vertrag\.pdf/)
      assert.equal(readFileSync(join(dir, 'Drive', 'Vertrag.pdf'), 'utf8'), '%PDF-1.4 x')
      assert.match(await tool('gdrive', 'drive_hochladen').run({ pfad: 'Drive/Vertrag.pdf', name: 'liste.txt' }), /https:\/\/drive\/up1/)
      const up = last('/upload/drive/v3/files')!
      assert.match(up.body, /"name":"liste.txt"/)
      assert.match(up.body, /%PDF-1\.4 x/)
      assert.match(await tool('gdrive', 'drive_hochladen').run({ pfad: 'gibts-nicht.txt' }), /nicht gefunden/)
    } finally {
      process.chdir(cwd)
      rmSync(dir, { recursive: true, force: true })
    }
  })
})

describe('MCP-Server im Arbeitsrechner', () => {
  it('läuft als node -e mit Token aus der Umgebung und meldet seine Werkzeuge', async () => {
    const s = google.googleServer({ gcal: 'tok' })
    assert.equal(s.type, 'stdio')
    if (s.type !== 'stdio') return
    assert.deepEqual(JSON.parse(s.env.MYBOT_GOOGLE_TOKENS), { gcal: 'tok' })
    const child = spawn(s.command, s.args, { env: { ...process.env, ...s.env } })
    const lines: any[] = []
    let buf = ''
    child.stdout.on('data', (d) => {
      buf += d
      for (let i; (i = buf.indexOf('\n')) >= 0; buf = buf.slice(i + 1)) lines.push(JSON.parse(buf.slice(0, i)))
    })
    const send = (m: unknown) => child.stdin.write(JSON.stringify(m) + '\n')
    send({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18' } })
    send({ jsonrpc: '2.0', id: 2, method: 'tools/list' })
    send({ jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'kalender_eintragen', arguments: { titel: 'Test' } } })
    send({ jsonrpc: '2.0', id: 4, method: 'tools/call', params: { name: 'kalender_termine', arguments: { von: '2026-10-08' } } })
    for (let i = 0; i < 100 && lines.length < 4; i++) await new Promise((r) => setTimeout(r, 50))
    child.kill()
    const byId = Object.fromEntries(lines.map((l) => [l.id, l]))
    assert.deepEqual(
      byId[2].result.tools.map((t: { name: string }) => t.name),
      ['kalender_termine', 'kalender_eintragen', 'kalender_aendern'],
    )
    assert.equal(byId[3].result.isError, true)
    assert.match(byId[3].result.content[0].text, /Es fehlt: start/)
    assert.match(byId[4].result.content[0].text, /Volleyball/)
  })
})

describe('Google-Apps verbinden', () => {
  it('Anmeldung bei Google: eigenes Projekt, offline-Zugang, nur die Berechtigungen der App', async () => {
    const url = new URL(await store.startConnect('gmail', 'https://box.example/api/apps/callback'))
    assert.equal(url.origin + url.pathname, google.GOOGLE_AUTH_URL)
    assert.equal(url.searchParams.get('client_id'), 'google-client')
    assert.equal(url.searchParams.get('scope'), 'https://www.googleapis.com/auth/gmail.modify')
    assert.equal(url.searchParams.get('access_type'), 'offline')
    assert.equal(url.searchParams.get('prompt'), 'consent')
    assert.equal(url.searchParams.get('resource'), null)
    await store.finishConnect(url.searchParams.get('state')!, 'code-g')
    const tokenBody = new URLSearchParams(last('/token')!.body)
    assert.equal(tokenBody.get('client_secret'), 'google-secret')
    assert.equal(tokenBody.get('resource'), null)
    assert.equal(store.listApps().find((a) => a.id === 'gmail')!.connected, true)
  })

  it('der Bot bekommt die Gmail-Werkzeuge und mail_senden erst mit Freigabe für ihn', async () => {
    assert.deepEqual((await store.appServersFor('sek')).ids, [])
    store.setAppBots('gmail', ['sek'])
    const apps = await store.appServersFor('sek')
    assert.deepEqual(apps.labels, ['Gmail'])
    const s = apps.servers.google
    assert.ok(s.type === 'stdio')
    assert.deepEqual(JSON.parse(s.env.MYBOT_GOOGLE_TOKENS), { gmail: 'tok' })
    assert.ok(!toolSpecs([]).some((t) => t.name === 'mail_senden'))
    assert.ok(toolSpecs([], { gmail: true }).some((t) => t.name === 'mail_senden'))
  })

  it('ohne Google-Cloud-Projekt: Hinweis auf die Anleitung statt Knopf', async () => {
    const id = process.env.GOOGLE_CLIENT_ID
    delete process.env.GOOGLE_CLIENT_ID
    try {
      const gcal = store.listApps().find((a) => a.id === 'gcal')!
      assert.equal(gcal.available, 'no')
      assert.match(gcal.soon!, /docs\/google\.md/)
      assert.equal(store.listApps().find((a) => a.id === 'gmail')!.available, 'yes') // schon verbunden
      await assert.rejects(store.startConnect('gcal', 'https://box.example/api/apps/callback'), /Google-Cloud-Projekt/)
    } finally {
      process.env.GOOGLE_CLIENT_ID = id
    }
  })
})

describe('Mails senden nur nach Freigabe', () => {
  it('mail_senden wird zu einer Freigabe, die genau die Mail zeigt', () => {
    const markers = { text: '', notes: [], routines: [], approvals: [], sends: [] }
    const actions = applyToolCalls(
      [{ id: '1', server: 'mybot', tool: 'mail_senden', args: { an: 'v@example.de', betreff: 'Heizung', text: 'Hallo,\ndie Heizung im Bad geht nicht.' } }],
      markers,
    )
    assert.deepEqual(actions.approvals, [{ type: 'mail', mail: { an: 'v@example.de', betreff: 'Heizung', text: 'Hallo,\ndie Heizung im Bad geht nicht.', cc: undefined, antwort_auf: undefined } }])
    assert.equal(google.describeAction(actions.approvals[0]), '✉ Mail an v@example.de\nBetreff: Heizung\n\nHallo,\ndie Heizung im Bad geht nicht.')
  })

  it('nach dem Genehmigen sendet My Bot die Mail selbst, als Antwort im Verlauf', async () => {
    const before = seen.length
    const r = await google.runAction({ type: 'mail', mail: { an: 'v@example.de', text: 'Danke!', antwort_auf: 'm1' } }, store.appToken)
    assert.deepEqual(r, { ok: true, text: 'Mail an v@example.de ist gesendet.' })
    const sent = seen.slice(before).find((x) => x.url.startsWith('/gmail/v1/users/me/messages/send'))!
    const { raw, threadId } = JSON.parse(sent.body)
    assert.equal(threadId, 't1')
    assert.match(Buffer.from(raw, 'base64url').toString(), /Subject: Re: Heizung/)
  })

  it('Termin löschen zeigt den echten Titel und löscht erst beim Ausführen', async () => {
    store.disconnect('gcal')
    const notConnected = await google.runAction({ type: 'termin_loeschen', id: 'e2', titel: 'e2' }, store.appToken)
    assert.equal(notConnected.ok, false)
    assert.match(notConnected.text, /nicht \(mehr\) verbunden/)
    assert.match((await google.eventTitle('tok', 'e2'))!, /^Volleyball \(12\.10\.2026, 19:00\)$/)
    const url = new URL(await store.startConnect('gcal', 'https://box.example/api/apps/callback'))
    await store.finishConnect(url.searchParams.get('state')!, 'code-c')
    const r = await google.runAction({ type: 'termin_loeschen', id: 'e2', titel: 'Volleyball' }, store.appToken)
    assert.equal(r.ok, true)
    assert.equal(last('/calendar/v3/calendars/primary/events/e2')!.method, 'DELETE')
  })
})
