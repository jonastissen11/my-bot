// Tests: Eine zweite Runde im selben Chat überschreibt die laufende nicht, sondern läuft danach.
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
process.env.MYBOT_DATA_DIR = mkdtempSync(join(tmpdir(), 'mybot-runs-test-'))

import { strict as assert } from 'node:assert'
import { describe, it } from 'node:test'

const { db } = await import('../src/db.js')
const { providers } = await import('../src/providers/index.js')
const { startRound, isRunning } = await import('../src/runs.js')

describe('Runden im selben Chat', () => {
  it('eine zweite Runde wartet, bis die erste fertig ist', async () => {
    const order: string[] = []
    let release!: () => void
    const gate = new Promise<void>((r) => (release = r))
    providers.fake = {
      id: 'fake',
      label: 'Fake',
      models: async () => [],
      status: async () => ({ ok: true, detail: '' }),
      async run({ prompt, onDelta }) {
        const which = prompt.includes('[Jonas]: zweite') ? 'zweite' : 'erste'
        order.push(`start ${which}`)
        if (which === 'erste') await gate
        onDelta(`fertig ${which}`)
        order.push(`ende ${which}`)
        return `fertig ${which}`
      },
    }
    db.prepare("INSERT INTO bots (id, name, provider, created_at) VALUES ('b1', 'Bea', 'fake', 0)").run()
    db.prepare("INSERT INTO chats (id, title, kind, created_at) VALUES ('c1', 'Bea', 'dm', 0)").run()
    db.prepare("INSERT INTO chat_bots (chat_id, bot_id) VALUES ('c1', 'b1')").run()
    const chat = db.prepare("SELECT * FROM chats WHERE id = 'c1'").get() as any
    const bots = [db.prepare("SELECT * FROM bots WHERE id = 'b1'").get() as any]
    startRound({ chat, bots, content: 'erste', userName: 'Jonas' })
    for (let i = 0; i < 200 && !order.length; i++) await new Promise((r) => setTimeout(r, 20))
    startRound({ chat, bots, content: 'zweite', userName: 'Jonas' })
    await new Promise((r) => setTimeout(r, 100))
    assert.deepEqual(order, ['start erste'])
    release()
    // Die zweite Runde startet direkt, wenn die erste fertig ist: warten, bis beide durch sind
    for (let i = 0; i < 200 && order.length < 4; i++) await new Promise((r) => setTimeout(r, 20))
    for (let i = 0; i < 100 && isRunning('c1'); i++) await new Promise((r) => setTimeout(r, 20))
    assert.deepEqual(order, ['start erste', 'ende erste', 'start zweite', 'ende zweite'])
    const texts = (db.prepare("SELECT content FROM messages WHERE chat_id = 'c1' ORDER BY rowid").all() as { content: string }[]).map((m) => m.content)
    assert.deepEqual(texts, ['erste', 'fertig erste', 'zweite', 'fertig zweite'])
    delete providers.fake
  })
})
