// Tests: Suche im alten Verlauf, Chat-Export, Mail-Adresse pro Bot, Weiterleitung mit Anhängen, Handy-Hinweis später.
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
process.env.MYBOT_DATA_DIR = mkdtempSync(join(tmpdir(), 'mybot-paket7-test-'))

import { strict as assert } from 'node:assert'
import { describe, it } from 'node:test'

const { db } = await import('../src/db.js')
const { historyReport, searchHistory, searchWords } = await import('../src/history.js')
const { exportChat, exportFileName } = await import('../src/chatExport.js')
const { botTag, plusAddress, plusQuery } = await import('../src/mailAddress.js')
const { buildForward, describeAction } = await import('../src/apps/google.js')
const { applyToolCalls, toolSpecs, TOOL_SERVER } = await import('../src/tools.js')
const { desktopActive, noteDesktopActivity, DESKTOP_ACTIVE_MS } = await import('../src/events.js')

const day = (m: number, d: number) => new Date(2026, m - 1, d, 10).getTime()

db.prepare("INSERT INTO bots (id, name, provider, created_at) VALUES ('p', 'Peter', 'claude', 0), ('s', 'Sofia', 'claude', 1)").run()
db.prepare("INSERT INTO chats (id, title, kind, created_at) VALUES ('cp', 'Peter', 'dm', 0), ('cs', 'Sofia', 'dm', 0), ('g', 'Urlaubsgruppe', 'group', 0)").run()
db.prepare("INSERT INTO chat_bots (chat_id, bot_id) VALUES ('cp', 'p'), ('cs', 's'), ('g', 'p'), ('g', 's')").run()
const add = db.prepare('INSERT INTO messages (id, chat_id, author, bot_id, content, source, approval, attachments, created_at) VALUES (?,?,?,?,?,?,?,?,?)')
add.run('m1', 'cp', 'user', null, 'Wir wollen im Sommer nach Italien in den Urlaub, Hotel am Gardasee', null, null, null, day(6, 10))
add.run('m2', 'cp', 'bot', 'p', 'Das **Hotel Lido** am Gardasee hat noch Zimmer frei.', null, null, null, day(6, 11))
add.run('m3', 'cs', 'user', null, 'Urlaub in Italien? Das weiß nur Sofia', null, null, null, day(6, 12))
add.run('m4', 'g', 'bot', 's', 'Für den Urlaub in Italien habe ich die Zugtickets gebucht.', null, null, null, day(7, 1))
add.run('m5', 'cp', 'user', null, 'Urlaub Italien geheime Suche', 'lookup:x', null, null, day(7, 2))
add.run('m6', 'cp', 'bot', 'p', 'Urlaub Italien Fehler', 'error', null, null, day(7, 3))
add.run('m7', 'cp', 'bot', 'p', 'Hier die Liste', null, JSON.stringify({ text: 'Mail an Lisa\nHallo', status: 'approved' }), JSON.stringify([{ id: 'u1', name: 'liste.pdf', saved: 'liste.pdf', size: 1, mime: 'application/pdf' }]), day(8, 1))

describe('Suche im alten Verlauf', () => {
  it('findet nur Gespräche, in denen der Bot dabei ist, neueste zuerst', () => {
    const { hits } = searchHistory('p', { suche: 'Urlaub Italien' })
    assert.deepEqual(hits.map((h) => h.id), ['m4', 'm1'])
  })
  it('nimmt die mit den meisten Wörtern, wenn nicht alle passen', () => {
    const { hits } = searchHistory('p', { suche: 'Gardasee Lido Zugtickets' })
    assert.equal(hits[0].id, 'm2')
    assert.ok(hits.some((h) => h.id === 'm4'))
  })
  it('grenzt nach Zeitraum ein und lässt Füllwörter weg', () => {
    assert.deepEqual(searchHistory('p', { suche: 'Urlaub', von: '2026-06-30' }).hits.map((h) => h.id), ['m4'])
    assert.deepEqual(searchWords('Was hatten wir zum Urlaub?'), ['urlaub'])
  })
  it('meldet Treffer mit Datum und Namen, ehrlich wenn nichts da ist', () => {
    const report = historyReport('p', { suche: 'Gardasee' }, 'Jonas')
    assert.match(report, /2 Treffer/)
    assert.match(report, /Jonas: Wir wollen im Sommer/)
    assert.match(report, /Peter: Das Hotel Lido/)
    assert.match(historyReport('p', { suche: 'Mallorca' }, 'Jonas'), /nichts gefunden/)
  })
  it('kommt als Werkzeug verlauf_durchsuchen an', () => {
    assert.ok(toolSpecs([]).some((t) => t.name === 'verlauf_durchsuchen'))
    const actions = applyToolCalls([{ id: '1', server: TOOL_SERVER, tool: 'verlauf_durchsuchen', args: { suche: 'Urlaub', von: '2026-06-01' } }], { notes: [], sharedNotes: [], sends: [], routines: [], approvals: [], text: '' } as never)
    assert.deepEqual(actions.lookups, [{ suche: 'Urlaub', von: '2026-06-01', bis: undefined }])
  })
})

describe('Chat exportieren', () => {
  it('schreibt den Verlauf als Markdown ohne versteckte Nachrichten', () => {
    const out = exportChat('cp', 'Jonas')!
    assert.match(out.markdown, /^# Peter/)
    assert.match(out.markdown, /\*\*Jonas\*\* · 10\.06\.2026/)
    assert.match(out.markdown, /Hotel Lido/)
    assert.match(out.markdown, /> Freigabe \(genehmigt\): Mail an Lisa\n> Hallo/)
    assert.match(out.markdown, /Dateien: liste\.pdf/)
    assert.doesNotMatch(out.markdown, /geheime Suche|Fehler/)
    assert.equal(exportChat('fehlt', 'Jonas'), null)
    assert.equal(exportFileName('Peter: Plan/2026'), 'Peter Plan 2026.md')
  })
})

describe('Mail-Adresse pro Bot', () => {
  it('baut die Gmail-Zusatzadresse aus dem Namen', () => {
    assert.equal(botTag('Sören 2'), 'soeren2')
    assert.equal(plusAddress('Jonas.Tester@gmail.com', 'Peter'), 'jonas.tester+peter@gmail.com')
    assert.equal(plusAddress('jonas+alt@gmail.com', 'Peter'), 'jonas+peter@gmail.com')
    assert.equal(plusAddress('kaputt', 'Peter'), null)
    assert.equal(plusQuery('a+peter@gmail.com'), 'to:a+peter@gmail.com')
  })
})

describe('Mails weiterleiten', () => {
  it('legt die Originalmail unverändert in die neue Mail', () => {
    const original = Buffer.from(
      'From: =?UTF-8?B?TMOkcmE=?= <lara@example.com>\r\nTo: jonas@example.com\r\nSubject: Rechnung\r\nDate: Mon, 9 Nov 2026 10:00:00 +0100\r\n' +
        'Content-Type: multipart/mixed;\r\n boundary="abc"\r\n\r\n--abc\r\nContent-Type: text/html\r\n\r\n<b>Hallo</b>\r\n--abc\r\nContent-Type: application/pdf; name="r.pdf"\r\nContent-Transfer-Encoding: base64\r\n\r\nJVBERi0x\r\n--abc--\r\n',
      'utf8',
    )
    const raw = buildForward(original, { an: 'steuer@example.com', text: 'Bitte ansehen.', weiterleiten: 'id1' }).toString('utf8')
    assert.match(raw, /^To: steuer@example.com\r\nSubject: Fwd: Rechnung\r\n/)
    assert.match(raw, /Content-Type: multipart\/mixed; boundary="mybot-fwd-/)
    assert.match(raw, /Content-Type: multipart\/mixed; boundary="abc"\r\n\r\n--abc\r\nContent-Type: text\/html/)
    assert.match(raw, /JVBERi0x/)
    const intro = Buffer.from(/base64\r\n\r\n([A-Za-z0-9+/=\r\n]+?)\r\n--mybot/.exec(raw)![1].replace(/\r\n/g, ''), 'base64').toString('utf8')
    assert.match(intro, /^Bitte ansehen\./)
    assert.match(intro, /Von: Lära <lara@example.com>/)
  })
  it('zeigt auf der Karte, was weitergeleitet wird', () => {
    const actions = applyToolCalls([{ id: '1', server: TOOL_SERVER, tool: 'mail_weiterleiten', args: { id: 'id1', an: 'x@example.com' } }], { notes: [], sharedNotes: [], sends: [], routines: [], approvals: [], text: '' } as never)
    assert.equal(actions.approvals.length, 1)
    const a = actions.approvals[0]
    assert.ok(a.type === 'mail' && a.mail.weiterleiten === 'id1')
    if (a.type === 'mail') a.mail.original = 'Mail von Lara vom 9.11.2026 („Rechnung“)'
    assert.match(describeAction(a), /^Mail weiterleiten an x@example.com\n.*\nWeitergeleitet: Mail von Lara/)
    assert.ok(toolSpecs([], { gmail: true }).some((t) => t.name === 'mail_weiterleiten'))
  })
})

describe('Handy-Hinweis erst später', () => {
  it('merkt sich, dass du gerade am Computer arbeitest', () => {
    const now = 1_000_000
    assert.equal(desktopActive(now), false)
    noteDesktopActivity(now)
    assert.equal(desktopActive(now + 1000), true)
    assert.equal(desktopActive(now + DESKTOP_ACTIVE_MS + 1), false)
  })
})

describe('An My Bot senden (iPhone-Kurzbefehl)', () => {
  it('nimmt nur den richtigen Schlüssel an', async () => {
    const { shareKey, shareKeyOk } = await import('../src/auth.js')
    assert.equal(shareKeyOk(shareKey()), true)
    assert.equal(shareKeyOk('falsch'), false)
    assert.equal(shareKeyOk(undefined), false)
  })
})
