// Tests für das Kennenlernen eines neuen Bots: Profilbild (nur echte Bilder) und das Profil, das der Bot selbst festhält.
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
process.env.MYBOT_DATA_DIR = mkdtempSync(join(tmpdir(), 'mybot-profile-test-'))

import { strict as assert } from 'node:assert'
import { describe, it } from 'node:test'

const { db } = await import('../src/db.js')
const { applyProfile, avatarMime, onboardingInstruction, readAvatar, removeAvatar, saveAvatar } = await import('../src/profile.js')
const { applyToolCalls } = await import('../src/tools.js')
const { extractMarkers } = await import('../src/memory.js')

const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(32)])

function newBot(id: string, name: string): void {
  db.prepare("INSERT INTO bots (id, name, provider, created_at) VALUES (?, ?, 'claude', 0)").run(id, name)
  db.prepare("INSERT INTO chats (id, title, kind, created_at) VALUES (?, ?, 'dm', 0)").run('chat-' + id, name)
  db.prepare('INSERT INTO chat_bots (chat_id, bot_id) VALUES (?, ?)').run('chat-' + id, id)
}

describe('Profilbild', () => {
  it('erkennt PNG, JPEG und WebP, aber nicht SVG oder Text', () => {
    assert.equal(avatarMime(PNG), 'image/png')
    assert.equal(avatarMime(Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0, 0, 0])), 'image/jpeg')
    assert.equal(avatarMime(Buffer.concat([Buffer.from('RIFF'), Buffer.alloc(4), Buffer.from('WEBPVP8 ')])), 'image/webp')
    assert.equal(avatarMime(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>')), null)
  })

  it('speichert, liest und entfernt das Bild eines Bots', () => {
    newBot('a-bot', 'Anna')
    assert.throws(() => saveAvatar('a-bot', Buffer.from('<svg></svg>')), /Nur Bilder/)
    assert.throws(() => saveAvatar('a-bot', Buffer.concat([PNG, Buffer.alloc(3 * 1024 * 1024)])), /zu groß/)
    saveAvatar('a-bot', PNG)
    assert.equal(readAvatar('a-bot')?.mime, 'image/png')
    assert.notEqual((db.prepare('SELECT avatar FROM bots WHERE id = ?').get('a-bot') as { avatar: string }).avatar, '')
    removeAvatar('a-bot')
    assert.equal(readAvatar('a-bot'), null)
    assert.equal((db.prepare('SELECT avatar FROM bots WHERE id = ?').get('a-bot') as { avatar: string }).avatar, '')
  })

  it('nimmt keine Pfade als Bot-ID', () => {
    saveAvatar('a-bot', PNG)
    assert.equal(readAvatar('../a-bot')?.mime, 'image/png') // die ID wird bereinigt, nie aus dem Ordner hinaus gelesen
    removeAvatar('a-bot')
  })
})

describe('Profil des Bots', () => {
  it('übernimmt Name, Label und Anweisungen und benennt den Chat um', () => {
    newBot('b-bot', 'Neuer Teammate')
    assert.match(applyProfile('b-bot', { name: ' Finn ', role: 'Recherche', instructions: 'Antworte kurz.' }), /Name „Finn“, Label „Recherche“, Anweisungen/)
    const bot = db.prepare('SELECT * FROM bots WHERE id = ?').get('b-bot') as { name: string; role: string; instructions: string }
    assert.deepEqual([bot.name, bot.role, bot.instructions], ['Finn', 'Recherche', 'Antworte kurz.'])
    assert.equal((db.prepare('SELECT title FROM chats WHERE id = ?').get('chat-b-bot') as { title: string }).title, 'Finn')
  })

  it('lässt leere Felder unverändert und weist doppelte oder zu lange Namen ab', () => {
    assert.equal(applyProfile('b-bot', { role: '' }), 'Profil unverändert')
    assert.throws(() => applyProfile('b-bot', { name: 'anna' }), /schon einen Teammate/)
    assert.throws(() => applyProfile('b-bot', { name: 'x'.repeat(41) }), /zu lang/)
    assert.throws(() => applyProfile('b-bot', { role: 'x'.repeat(41) }), /zu lang/)
    assert.equal((db.prepare('SELECT name FROM bots WHERE id = ?').get('b-bot') as { name: string }).name, 'Finn')
  })

  it('das Werkzeug profil_speichern wird als Aktion erkannt', () => {
    const actions = applyToolCalls([{ id: '1', server: 'mybot', tool: 'profil_speichern', args: { name: 'Finn', label: ' Recherche ', anweisungen: '' } }], extractMarkers(''))
    assert.deepEqual(actions.profiles, [{ name: 'Finn', role: 'Recherche', instructions: undefined }])
  })

  it('der Kennenlern-Auftrag führt durch Frage, Namen und Profil', () => {
    const text = onboardingInstruction('Jonas')
    for (const word of ['frage_stellen', 'profil_speichern', 'Name', 'Label']) assert.ok(text.includes(word), word)
  })
})
