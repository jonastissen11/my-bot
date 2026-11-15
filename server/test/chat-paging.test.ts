// Tests: Ein Chat lädt nur die letzten Nachrichten, ältere kommen beim Hochscrollen dazu.
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
process.env.MYBOT_DATA_DIR = mkdtempSync(join(tmpdir(), 'mybot-paging-test-'))

import { strict as assert } from 'node:assert'
import { describe, it } from 'node:test'

const { db } = await import('../src/db.js')
const { chatMessages, CHAT_PAGE } = await import('../src/chatMessages.js')
const { recordTiming, recentTimings } = await import('../src/timing.js')

db.prepare("INSERT INTO chats (id, title, kind, created_at) VALUES ('c1', 'Test', 'group', 0)").run()
const insert = db.prepare('INSERT INTO messages (id, chat_id, author, content, reply_to, created_at) VALUES (?,?,?,?,?,?)')
for (let i = 1; i <= 150; i++) insert.run(`m${i}`, 'c1', 'user', `Nachricht ${i}`, i === 140 ? 'm3' : null, i)

describe('Chat in Seiten laden', () => {
  it('liefert die letzten Nachrichten in Reihenfolge und sagt, ob es ältere gibt', () => {
    const r = chatMessages('c1')
    assert.equal(r.messages.length, CHAT_PAGE)
    assert.equal(r.messages[0].id, `m${151 - CHAT_PAGE}`)
    assert.equal(r.messages.at(-1)?.id, 'm150')
    assert.equal(r.hasMore, true)
    // Das Zitat auf eine alte Nachricht kommt mit
    assert.deepEqual(r.quoted.map((m) => m.id), ['m3'])
  })

  it('lädt mehr und weiß, wann alles da ist', () => {
    assert.equal(chatMessages('c1', { limit: 150 }).hasMore, false)
    assert.equal(chatMessages('c1', { limit: 149 }).hasMore, true)
    assert.equal(chatMessages('c1', { limit: 1000 }).messages.length, 150)
  })

  it('reicht für einen Suchtreffer bis zu dieser Nachricht zurück', () => {
    const r = chatMessages('c1', { from: 'm10' })
    assert.equal(r.messages[0].id, 'm10')
    assert.equal(r.messages.length, 141)
    assert.deepEqual(r.quoted.map((m) => m.id), ['m3']) // steht weiter oben, wird aber zitiert
  })
})

describe('Tempo-Messung', () => {
  it('merkt sich die letzten Antworten, neueste zuerst', () => {
    for (let i = 0; i < 55; i++) recordTiming({ bot: `B${i}`, at: i, prepare: 100, first: i % 2 ? null : 900, total: 2000, sandboxed: true })
    const list = recentTimings()
    assert.equal(list.length, 50)
    assert.equal(list[0].bot, 'B54')
  })
})
