// Tests: Routinen ohne Neuigkeiten („[nichts]“) hinterlassen keine Nachricht im Chat.
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
process.env.MYBOT_DATA_DIR = mkdtempSync(join(tmpdir(), 'mybot-nichts-test-'))

import { strict as assert } from 'node:assert'
import { describe, it } from 'node:test'

const { db, removeNothingReplies } = await import('../src/db.js')

describe('Alte „[nichts]“-Nachrichten aufräumen', () => {
  it('löscht „[nichts]“ samt Routinen-Zeile, lässt echte Antworten stehen', () => {
    db.prepare("INSERT INTO chats (id, title, kind, created_at) VALUES ('n1', 'Claudi', 'dm', 0)").run()
    const add = (id: string, author: string, content: string, source: string | null = null) =>
      db.prepare("INSERT INTO messages (id, chat_id, author, content, source, created_at) VALUES (?, 'n1', ?, ?, ?, 0)").run(id, author, content, source)
    add('r1', 'user', 'Mails prüfen', 'routine:Mail-Check')
    add('b1', 'bot', '[nichts]')
    add('r2', 'user', 'Preis prüfen', 'routine:Preiswächter')
    add('l2', 'user', 'Ergebnis der Suche', 'lookup:x')
    add('b2', 'bot', '[Nichts].')
    add('r3', 'user', 'Training', 'routine:Training')
    add('b3', 'bot', 'Du hast heute noch nicht trainiert.')
    add('u4', 'user', 'Gibt es was Neues?')
    add('b4', 'bot', 'Nichts Neues, aber dein Vermieter hat geschrieben.')
    removeNothingReplies(db)
    const left = (db.prepare("SELECT id FROM messages WHERE chat_id = 'n1' ORDER BY rowid").all() as { id: string }[]).map((m) => m.id)
    assert.deepEqual(left, ['l2', 'r3', 'b3', 'u4', 'b4'])
  })
})
