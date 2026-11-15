// Tests: schnelle Volltextsuche, nummerierte Datenbank-Schritte, nur aktuelle Claude-Modelle, Grenzen des Arbeitsrechners.
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
process.env.MYBOT_DATA_DIR = mkdtempSync(join(tmpdir(), 'mybot-paket8b-test-'))

import { strict as assert } from 'node:assert'
import { DatabaseSync } from 'node:sqlite'
import { describe, it } from 'node:test'

const { db, migrate, schemaVersion, MIGRATIONS } = await import('../src/db.js')
const { ftsPhrase, search } = await import('../src/search.js')
const { currentClaudeModels } = await import('../src/providers/claude.js')
const { computerLimits, hostLimits, setComputerLimits } = await import('../src/computer.js')

describe('Volltextsuche', () => {
  it('findet Wortstücke ohne Groß/klein, auch nach Ändern und Löschen', () => {
    db.prepare("INSERT INTO chats (id, title, kind, created_at) VALUES ('c1', 'Peter', 'dm', 0)").run()
    const add = (id: string, content: string, at: number) =>
      db.prepare("INSERT INTO messages (id, chat_id, author, content, created_at) VALUES (?, 'c1', 'user', ?, ?)").run(id, content, at)
    add('m1', 'Der Stromvertrag läuft im Dezember aus', 1)
    add('m2', 'Urlaub in Italien buchen', 2)
    add('m3', 'Sag "Hallo" zu Lisa', 3)
    assert.deepEqual(search('STROM').messages.map((m) => m.id), ['m1'])
    assert.deepEqual(search('talie').messages.map((m) => m.id), ['m2'])
    // Anführungszeichen im Suchtext stören nicht
    assert.deepEqual(search('"Hallo"').messages.map((m) => m.id), ['m3'])
    assert.equal(ftsPhrase('a"b'), '"a""b"')
    // Zwei Zeichen: ohne Index, findet trotzdem
    assert.deepEqual(search('Li').messages.map((m) => m.id), ['m3', 'm2'])
    db.prepare("UPDATE messages SET content = 'Gasvertrag' WHERE id = 'm1'").run()
    assert.deepEqual(search('strom').messages, [])
    assert.deepEqual(search('gasver').messages.map((m) => m.id), ['m1'])
    db.prepare("DELETE FROM messages WHERE id = 'm2'").run()
    assert.deepEqual(search('Italien').messages, [])
  })
})

describe('Datenbank-Schritte', () => {
  it('läuft beim Start bis zum neuesten Schritt', () => {
    assert.equal(schemaVersion(), Math.max(...MIGRATIONS.map((m) => m.version)))
  })
  it('führt jeden Schritt genau einmal aus und macht bei Fehlern alles rückgängig', () => {
    const d = new DatabaseSync(':memory:')
    d.exec('CREATE TABLE t (x INTEGER)')
    const steps = [
      { version: 2, name: 'zwei', run: (x: DatabaseSync) => x.exec('INSERT INTO t VALUES (2)') },
      { version: 1, name: 'eins', run: (x: DatabaseSync) => x.exec('INSERT INTO t VALUES (1)') },
    ]
    assert.deepEqual(migrate(d, steps, null), [1, 2])
    assert.deepEqual(migrate(d, steps, null), [])
    assert.equal(schemaVersion(d), 2)
    const broken = [
      ...steps,
      {
        version: 3,
        name: 'kaputt',
        run: (x: DatabaseSync) => {
          x.exec('INSERT INTO t VALUES (3)')
          throw new Error('Absicht')
        },
      },
    ]
    assert.throws(() => migrate(d, broken, null), /Schritt 3 \(„kaputt“\) fehlgeschlagen: Absicht/)
    assert.equal(schemaVersion(d), 2)
    assert.deepEqual((d.prepare('SELECT x FROM t ORDER BY x').all() as { x: number }[]).map((r) => r.x), [1, 2])
  })
})

describe('Claude-Modelle', () => {
  it('zeigt pro Familie nur das neueste, außer ein Bot nutzt noch ein älteres', () => {
    const ids = ['claude-sonnet-4-5', 'claude-sonnet-5-5', 'claude-opus-5', 'claude-opus-5-5', 'claude-haiku-4-5', 'eigenes-modell']
    assert.deepEqual(currentClaudeModels(ids), ['claude-sonnet-5-5', 'claude-opus-5-5', 'claude-haiku-4-5', 'eigenes-modell'])
    assert.deepEqual(currentClaudeModels(ids, ['claude-opus-5']), ['claude-sonnet-5-5', 'claude-opus-5', 'claude-opus-5-5', 'claude-haiku-4-5', 'eigenes-modell'])
  })
})

describe('Grenzen des Arbeitsrechners', () => {
  it('speichert nur sinnvolle Werte und nie mehr, als der Server hat', async () => {
    const host = hostLimits()
    await assert.rejects(setComputerLimits({ memoryGb: 1, cpus: 1 }), /Arbeitsspeicher: 2 bis/)
    await assert.rejects(setComputerLimits({ memoryGb: 2, cpus: host.cpus + 1 }), /Prozessorkerne: 1 bis/)
    if (host.memoryGb >= 2) {
      assert.deepEqual(await setComputerLimits({ memoryGb: 2, cpus: 1 }), { memoryGb: 2, cpus: 1 })
      assert.deepEqual(computerLimits(), { memoryGb: 2, cpus: 1 })
    }
  })
})
