// Tests: Nachträge, während ein Bot arbeitet, stehen sofort im Chat und werden danach in einer Runde beantwortet.
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
process.env.MYBOT_DATA_DIR = mkdtempSync(join(tmpdir(), 'mybot-followup-test-'))

import { strict as assert } from 'node:assert'
import { describe, it } from 'node:test'

const { db } = await import('../src/db.js')
const { providers } = await import('../src/providers/index.js')
const { startRound, isRunning } = await import('../src/runs.js')
const { saveFollowUp } = await import('../src/orchestrator.js')

db.prepare("INSERT INTO bots (id, name, provider, created_at) VALUES ('b1', 'Bea', 'fake', 0)").run()
db.prepare("INSERT INTO chats (id, title, kind, created_at) VALUES ('c1', 'Bea', 'dm', 0)").run()
db.prepare("INSERT INTO chat_bots (chat_id, bot_id) VALUES ('c1', 'b1')").run()

describe('Nachschieben', () => {
  it('beantwortet mehrere Nachträge danach in einer Runde', async () => {
    const prompts: string[] = []
    providers.fake = {
      id: 'fake',
      label: 'Fake',
      models: async () => [],
      status: async () => ({ ok: true, detail: '' }),
      async run(opts) {
        prompts.push(opts.prompt)
        await new Promise((r) => setTimeout(r, 80))
        return `Antwort ${prompts.length}`
      },
    }
    const chat = db.prepare("SELECT * FROM chats WHERE id = 'c1'").get() as any
    const bots = [db.prepare("SELECT * FROM bots WHERE id = 'b1'").get() as any]
    startRound({ chat, bots, content: 'Such mir Flüge nach Rom', userName: 'Jonas' })
    await new Promise((r) => setTimeout(r, 20))
    assert.ok(isRunning('c1'))
    for (const text of ['Am liebsten am Freitag', 'Und nur Direktflüge']) {
      saveFollowUp('c1', text)
      startRound({ chat, bots, userName: 'Jonas', followUp: [text] })
    }
    for (let i = 0; i < 300 && (isRunning('c1') || prompts.length < 2); i++) await new Promise((r) => setTimeout(r, 10))
    for (let i = 0; i < 50 && isRunning('c1'); i++) await new Promise((r) => setTimeout(r, 10))
    assert.equal(prompts.length, 2)
    assert.match(prompts[1], /nachgeschoben[\s\S]*„Am liebsten am Freitag“\n„Und nur Direktflüge“/)
    const rows = (db.prepare("SELECT author, content FROM messages WHERE chat_id = 'c1' ORDER BY rowid").all() as { author: string; content: string }[]).map((m) => `${m.author}:${m.content}`)
    assert.deepEqual(rows, ['user:Such mir Flüge nach Rom', 'user:Am liebsten am Freitag', 'user:Und nur Direktflüge', 'bot:Antwort 1', 'bot:Antwort 2'])
    delete providers.fake
  })
})
