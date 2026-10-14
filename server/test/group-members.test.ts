// Tests für das Hinzufügen und Entfernen von Teammates in Gruppen.
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
process.env.MYBOT_DATA_DIR = mkdtempSync(join(tmpdir(), 'mybot-members-test-'))

import { strict as assert } from 'node:assert'
import { describe, it } from 'node:test'

const { db } = await import('../src/db.js')
const { botsOfChat, replaceGroupMember, setGroupMember } = await import('../src/chats.js')

const bot = (id: string, name: string, at: number) =>
  db.prepare("INSERT INTO bots (id, name, provider, created_at) VALUES (?, ?, 'claude', ?)").run(id, name, at)
const chat = (id: string, title: string, kind: 'dm' | 'group', botIds: string[]) => {
  db.prepare('INSERT INTO chats (id, title, kind, created_at) VALUES (?,?,?,0)').run(id, title, kind)
  for (const b of botIds) db.prepare('INSERT INTO chat_bots (chat_id, bot_id) VALUES (?,?)').run(id, b)
}
const names = (chatId: string) => botsOfChat(chatId).map((b) => b.name)
const title = (chatId: string) => (db.prepare('SELECT title FROM chats WHERE id = ?').get(chatId) as { title: string }).title

describe('Gruppen-Mitglieder', () => {
  bot('m-peter', 'Peter', 1)
  bot('m-sofia', 'Sofia', 2)
  bot('m-otto', 'Otto', 3)

  it('nimmt einen Teammate auf und entfernt ihn wieder, der automatische Name zieht mit', () => {
    chat('g1', 'Peter, Sofia', 'group', ['m-peter', 'm-sofia'])
    assert.equal(setGroupMember('g1', 'm-otto', true), null)
    assert.deepEqual(names('g1'), ['Peter', 'Sofia', 'Otto'])
    assert.equal(title('g1'), 'Peter, Sofia, Otto')
    assert.equal(setGroupMember('g1', 'm-peter', false), null)
    assert.deepEqual(names('g1'), ['Sofia', 'Otto'])
    assert.equal(title('g1'), 'Sofia, Otto')
  })

  it('lässt einen eigenen Gruppennamen unverändert', () => {
    chat('g2', 'Projekt', 'group', ['m-peter', 'm-sofia'])
    setGroupMember('g2', 'm-otto', true)
    assert.equal(title('g2'), 'Projekt')
  })

  it('lässt mindestens zwei Teammates in der Gruppe', () => {
    chat('g3', 'Zu zweit', 'group', ['m-peter', 'm-sofia'])
    assert.match(setGroupMember('g3', 'm-peter', false) ?? '', /mindestens zwei/)
    assert.deepEqual(names('g3'), ['Peter', 'Sofia'])
  })

  it('ändert keine Einzelchats und meldet unbekannte Bots', () => {
    chat('d1', 'Peter', 'dm', ['m-peter'])
    assert.ok(setGroupMember('d1', 'm-sofia', true))
    assert.deepEqual(names('d1'), ['Peter'])
    assert.equal(setGroupMember('g2', 'gibt-es-nicht', true), 'Bot nicht gefunden')
    assert.equal(setGroupMember('fehlt', 'm-peter', true), 'Chat nicht gefunden')
  })

  it('ersetzt einen Teammate durch einen anderen, auch in einer Zweiergruppe', () => {
    chat('g4', 'Peter, Sofia', 'group', ['m-peter', 'm-sofia'])
    assert.equal(replaceGroupMember('g4', 'm-peter', 'm-otto'), null)
    assert.deepEqual(names('g4'), ['Sofia', 'Otto'])
    assert.equal(title('g4'), 'Sofia, Otto')
    assert.match(replaceGroupMember('g4', 'm-sofia', 'm-otto') ?? '', /schon in der Gruppe/)
    assert.match(replaceGroupMember('g4', 'm-peter', 'm-peter') ?? '', /nicht in der Gruppe/)
    assert.equal(replaceGroupMember('g4', 'm-sofia', 'gibt-es-nicht'), 'Bot nicht gefunden')
    assert.ok(replaceGroupMember('d1', 'm-peter', 'm-otto'))
    assert.deepEqual(names('g4'), ['Sofia', 'Otto'])
  })

  it('doppeltes Hinzufügen schadet nicht', () => {
    assert.equal(setGroupMember('g2', 'm-otto', true), null)
    assert.equal(names('g2').length, 3)
  })
})
