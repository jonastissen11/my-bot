// Tests: Startseite „Heute“ und Link-Vorschau (Kopf der Seite lesen, keine Adressen im eigenen Netz).
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
process.env.MYBOT_DATA_DIR = mkdtempSync(join(tmpdir(), 'mybot-today-test-'))

import { strict as assert } from 'node:assert'
import { describe, it } from 'node:test'

const { db } = await import('../src/db.js')
const { today } = await import('../src/today.js')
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
