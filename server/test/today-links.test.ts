// Tests: Startseite „Heute“ und Link-Vorschau (Kopf der Seite lesen, keine Adressen im eigenen Netz).
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
process.env.MYBOT_DATA_DIR = mkdtempSync(join(tmpdir(), 'mybot-today-test-'))

import { strict as assert } from 'node:assert'
import { describe, it } from 'node:test'

const { db } = await import('../src/db.js')
const { isTask, markDone, today, trailingQuestion } = await import('../src/today.js')
const { isPrivateAddress, linkPreview, parsePreview } = await import('../src/linkPreview.js')

describe('Heute', () => {
  it('zeigt offene Freigaben und Fragen, Routinen von heute und neue Dateien', () => {
    const day = new Date(2026, 10, 15).getTime()
    const now = day + 12 * 3600_000
    db.prepare("INSERT INTO bots (id, name, provider, created_at) VALUES ('b1', 'Bea', 'claude', 0)").run()
    db.prepare("INSERT INTO chats (id, title, kind, created_at) VALUES ('c1', 'Bea', 'dm', 0)").run()
    const add = db.prepare('INSERT INTO messages (id, chat_id, author, bot_id, content, approval, question, attachments, created_at) VALUES (?,?,?,?,?,?,?,?,?)')
    add.run('a1', 'c1', 'bot', 'b1', '', JSON.stringify({ text: 'Mail an Lisa', status: 'pending' }), null, null, now - 1000)
    add.run('a2', 'c1', 'bot', 'b1', '', JSON.stringify({ text: 'Alt', status: 'approved' }), null, null, now - 2000)
    add.run('q1', 'c1', 'bot', 'b1', '', null, JSON.stringify({ text: 'Welcher Tag?', status: 'open' }), null, now - 3000)
    add.run('f1', 'c1', 'bot', 'b1', 'Hier', null, null, JSON.stringify([{ id: 'u1', name: 'bericht.pdf', saved: 'bericht.pdf', size: 10, mime: 'application/pdf' }]), now - 4000)
    const r = db.prepare('INSERT INTO routines (id, bot_id, name, prompt, schedule, next_run_at, last_run_at, last_status, created_at) VALUES (?,?,?,?,?,?,?,?,0)')
    r.run('r1', 'b1', 'Morgens', 'x', '{}', day + 31 * 3600_000, day + 7 * 3600_000, 'ok')
    r.run('r2', 'b1', 'Abends', 'x', '{}', day + 20 * 3600_000, null, '')
    r.run('r3', 'b1', 'Morgen erst', 'x', '{}', day + 30 * 3600_000, null, '')
    const t = today(day, day + 24 * 3600_000, now)
    assert.deepEqual(t.waiting.map((w) => [w.kind, w.text]), [['approval', 'Mail an Lisa'], ['question', 'Welcher Tag?']])
    assert.deepEqual(t.routines.map((x) => [x.name, !!x.last, !!x.next]), [['Morgens', true, false], ['Abends', false, true]])
    assert.deepEqual(t.files.map((f) => f.file.name), ['bericht.pdf'])
  })
})

describe('Wartet auf dich: Rückfragen im Text', () => {
  it('erkennt eine Frage am Schluss, nicht mitten im Text', () => {
    assert.equal(trailingQuestion('Drei neue Mails.\n\nSoll ich dir eine Antwort als Entwurf schreiben? Gesendet wird nichts ohne dein OK.'), 'Soll ich dir eine Antwort als Entwurf schreiben?')
    assert.equal(trailingQuestion('- **Termin:** Soll ich zusagen?'), 'Soll ich zusagen?')
    assert.equal(trailingQuestion(`Warum? Darum.${'x'.repeat(500)} Fertig.`), null)
    assert.equal(trailingQuestion('Siehe https://example.com/?a=1'), null)
  })

  it('zeigt offene Rückfragen, bis du antwortest oder sie erledigt sind', () => {
    const now = Date.now()
    db.prepare("INSERT INTO chats (id, title, kind, created_at) VALUES ('c2', 'Bea', 'dm', 0)").run()
    const add = db.prepare('INSERT INTO messages (id, chat_id, author, bot_id, content, source, created_at) VALUES (?,?,?,?,?,?,?)')
    add.run('u1', 'c2', 'user', null, 'Prüfe Mails', 'routine:Mail-Check', now - 9000)
    add.run('r1', 'c2', 'bot', 'b1', 'Eine Mail von Lisa. Soll ich antworten?', null, now - 8000)
    add.run('u2', 'c2', 'user', null, 'Prüfe Mails', 'routine:Mail-Check', now - 5000)
    add.run('r2', 'c2', 'bot', 'b1', 'Nichts Neues. Soll ich morgen wieder schauen?', null, now - 4000)
    const replies = () => today(0, 1, now).waiting.filter((w) => w.kind === 'reply')
    assert.deepEqual(replies().map((w) => [w.messageId, w.routine, w.text]), [['r2', 'Mail-Check', 'Soll ich morgen wieder schauen?'], ['r1', 'Mail-Check', 'Soll ich antworten?']])
    markDone('r1')
    assert.deepEqual(replies().map((w) => w.messageId), ['r2'])
    add.run('u3', 'c2', 'user', null, 'Ja', null, now - 1000)
    assert.deepEqual(replies(), [])
  })

  it('macht aus Smalltalk und kurzen Rückfragen im Gespräch keine Aufgabe', () => {
    const long = `${'Ich habe die Mails durchgesehen und alles Wichtige zusammengefasst. '.repeat(8)}Soll ich der Geschäftsstelle einen Entwurf schreiben?`
    assert.equal(isTask('Was kann ich für dich tun?', 'Hey Jonas! Was kann ich für dich tun?', true), false)
    assert.equal(isTask('Was kann ich für dich tun?', 'Hey! Was kann ich für dich tun?', false), false)
    assert.equal(isTask('Hast du die Zahlung schon korrigiert?', 'Die Netflix-Zahlung ist noch offen. Hast du die Zahlung schon korrigiert?', true), false)
    assert.equal(isTask('Kann ich sonst noch etwas für dich tun?', `${long} Kann ich sonst noch etwas für dich tun?`, true), false)
    assert.equal(isTask('Soll ich der Geschäftsstelle einen Entwurf schreiben?', long, true), true)
    assert.equal(isTask('Soll ich antworten?', 'Eine Mail von Lisa. Soll ich antworten?', false), true)

    const now = Date.now()
    db.prepare("INSERT INTO chats (id, title, kind, created_at) VALUES ('c3', 'Bea', 'dm', 0)").run()
    const add = db.prepare('INSERT INTO messages (id, chat_id, author, bot_id, content, source, created_at) VALUES (?,?,?,?,?,?,?)')
    add.run('u4', 'c3', 'user', null, 'hey', null, now - 3000)
    add.run('r4', 'c3', 'bot', 'b1', 'Hey Jonas! Was kann ich für dich tun?', null, now - 2000)
    const ids = () => today(0, 1, now).waiting.map((w) => w.messageId)
    assert.ok(!ids().includes('r4'))
    add.run('u5', 'c3', 'user', null, 'Schau die Mails durch', null, now - 1500)
    add.run('r5', 'c3', 'bot', 'b1', long, null, now - 1000)
    assert.ok(ids().includes('r5'))
  })
})

describe('Link-Vorschau', () => {
  it('liest Titel, Text und Bild aus dem Kopf der Seite', () => {
    const html = `<html><head><title>Fallback</title>
      <meta property="og:title" content="Rom im Herbst &amp; Winter">
      <meta name="description" content="Die besten Tipps">
      <meta property="og:image" content="/bild.jpg"><meta property="og:site_name" content="Reiseblog"></head></html>`
    assert.deepEqual(parsePreview(html, 'https://www.example.com/rom'), {
      url: 'https://www.example.com/rom',
      title: 'Rom im Herbst & Winter',
      description: 'Die besten Tipps',
      image: 'https://www.example.com/bild.jpg',
      site: 'Reiseblog',
    })
    assert.equal(parsePreview('<html><title>Nur Titel</title></html>', 'https://a.de/')?.site, 'a.de')
    assert.equal(parsePreview('<html></html>', 'https://a.de/'), null)
  })

  it('ruft nie Adressen im eigenen Netz ab', async () => {
    for (const ip of ['127.0.0.1', '10.1.2.3', '192.168.178.1', '172.20.0.2', '100.101.102.103', '169.254.169.254', '::1', 'fd12::1', '::ffff:192.168.0.1']) assert.ok(isPrivateAddress(ip), ip)
    for (const ip of ['8.8.8.8', '172.32.0.1', '2a00:1450::1']) assert.ok(!isPrivateAddress(ip), ip)
    assert.equal(await linkPreview('http://127.0.0.1:3001/api/settings'), null)
    assert.equal(await linkPreview('http://localhost/'), null)
    assert.equal(await linkPreview('file:///etc/passwd'), null)
  })
})
