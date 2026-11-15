// Tests: Backup-Hinweis, Geräte einzeln abmelden, Gedächtnis-Grenze, Neustart mitten in der Arbeit, Speicher.
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
process.env.MYBOT_DATA_DIR = mkdtempSync(join(tmpdir(), 'mybot-paket8-test-'))

import { strict as assert } from 'node:assert'
import { describe, it } from 'node:test'

const { db } = await import('../src/db.js')
const { backupNotice, backupStatus } = await import('../src/backup.js')
const { createSession, deviceName, listSessions, removeOtherSessions, removeSession, sessionOf } = await import('../src/deviceSessions.js')
const { memoryForPrompt } = await import('../src/memory.js')
const { INTERRUPTED_TEXT, markInterrupted } = await import('../src/runs.js')
const { setSetting } = await import('../src/settings.js')
const { diskNotice, folderSize, formatBytes } = await import('../src/storage.js')

const DAY = 86_400_000

describe('Backup', () => {
  it('meldet einen Fehler und ein zu altes Backup, sonst nichts', () => {
    const now = Date.UTC(2026, 10, 15, 12)
    assert.equal(backupNotice(null, now), null)
    assert.equal(backupNotice({ status: 'ok', at: now - DAY, message: 'fertig' }, now), null)
    assert.match(backupNotice({ status: 'fehler', at: now - DAY, message: 'Daten (tar 2): Permission denied' }, now)!, /hat nicht geklappt: Daten \(tar 2\)/)
    assert.match(backupNotice({ status: 'ok', at: now - 4 * DAY, message: 'fertig' }, now)!, /4 Tage alt/)
  })
  it('liest die Datei des Backup-Skripts', () => {
    const file = join(process.env.MYBOT_DATA_DIR!, 'backup-status.json')
    writeFileSync(file, '{"status":"ok","at":123,"message":"Backup fertig: 2,1G","warnings":3,"copy":""}\n')
    assert.deepEqual(backupStatus(file), { status: 'ok', at: 123, message: 'Backup fertig: 2,1G', warnings: 3, copy: '' })
    writeFileSync(file, 'kaputt')
    assert.equal(backupStatus(file), null)
  })
})

describe('Angemeldete Geräte', () => {
  it('benennt Geräte verständlich', () => {
    assert.equal(deviceName('Mozilla/5.0 (iPhone; CPU iPhone OS 26_0 like Mac OS X) AppleWebKit/605 Version/26.0 Mobile/15E148 Safari/604.1'), 'iPhone')
    assert.equal(deviceName('Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) MyBot/0.3.0 Chrome/140 Electron/44.11.3 Safari/537.36'), 'Windows-App')
    assert.equal(deviceName('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.0 Safari/605.1.15'), 'Mac (Safari)')
    assert.equal(deviceName('Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140 Safari/537.36 Edg/140'), 'Windows (Edge)')
  })
  it('gibt jedem Gerät einen eigenen Schlüssel, der sich einzeln sperren lässt', () => {
    const phone = createSession('Mozilla/5.0 (iPhone)')
    const pc = createSession('Mozilla/5.0 (Windows NT 10.0) Chrome/140')
    const phoneId = sessionOf(phone)!
    assert.ok(phoneId && sessionOf(pc))
    assert.equal(sessionOf('f'.repeat(64)), null)
    assert.equal(sessionOf(undefined), null)
    // Gespeichert ist nur der Fingerabdruck
    assert.equal((db.prepare('SELECT COUNT(*) AS n FROM device_sessions WHERE hash = ?').get(phone) as { n: number }).n, 0)
    assert.ok(removeSession(phoneId))
    assert.equal(sessionOf(phone), null)
    assert.ok(sessionOf(pc))
    createSession('Mozilla/5.0 (iPad)')
    assert.equal(removeOtherSessions(sessionOf(pc)), 1)
    assert.deepEqual(listSessions().map((s) => s.name), ['Windows (Chrome)'])
  })
})

describe('Gedächtnis mit Obergrenze', () => {
  it('nimmt bei Überlänge nur die neuesten Zeilen und sagt das ehrlich', () => {
    const lines = Array.from({ length: 50 }, (_, i) => `- (2026-11-${String((i % 28) + 1).padStart(2, '0')}) Eintrag ${i}`)
    const text = lines.join('\n')
    assert.equal(memoryForPrompt(text, 10_000), text)
    const short = memoryForPrompt(text, 300)
    assert.match(short, /^\(Gedächtnis ist voll: \d+ ältere Zeilen sind ausgeblendet/)
    assert.match(short, /Eintrag 49$/)
    assert.doesNotMatch(short, /Eintrag 0\n/)
  })
})

describe('Neustart mitten in der Arbeit', () => {
  it('schreibt beim Start eine Zeile mit „Noch einmal“ in unterbrochene Chats', () => {
    db.prepare("INSERT INTO bots (id, name, provider, created_at) VALUES ('p', 'Peter', 'claude', 0)").run()
    db.prepare("INSERT INTO chats (id, title, kind, created_at) VALUES ('cp', 'Peter', 'dm', 0)").run()
    db.prepare("INSERT INTO chat_bots (chat_id, bot_id) VALUES ('cp', 'p')").run()
    setSetting('runningChats', JSON.stringify(['cp', 'weg']))
    assert.deepEqual(markInterrupted(1000), ['cp', 'weg'])
    const m = db.prepare("SELECT author, bot_id, content, source FROM messages WHERE chat_id = 'cp'").get() as Record<string, string>
    assert.deepEqual({ ...m }, { author: 'bot', bot_id: 'p', content: INTERRUPTED_TEXT, source: 'error' })
    // Danach ist die Liste leer: kein zweites Mal
    assert.deepEqual(markInterrupted(2000), [])
  })
})

describe('Speicher', () => {
  it('zählt Ordner und warnt erst bei fast voller Platte', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'mybot-size-'))
    mkdirSync(join(dir, 'a', 'b'), { recursive: true })
    writeFileSync(join(dir, 'a', 'x.bin'), Buffer.alloc(1000))
    writeFileSync(join(dir, 'a', 'b', 'y.bin'), Buffer.alloc(2500))
    assert.equal(await folderSize(dir), 3500)
    assert.equal(await folderSize(join(dir, 'fehlt')), 0)
    assert.equal(diskNotice({ total: 100 * 1024 ** 3, free: 50 * 1024 ** 3 }), null)
    assert.match(diskNotice({ total: 100 * 1024 ** 3, free: 8 * 1024 ** 3 })!, /zu 92 % voll \(noch 8\.0 GB frei\)/)
    assert.equal(formatBytes(1536), '2 KB')
  })
})
