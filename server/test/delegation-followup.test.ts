// Tests: Braucht ein beauftragter Teammate erst Jonas' Freigabe, kommt sein Ergebnis danach trotzdem beim Auftraggeber an.
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
process.env.MYBOT_DATA_DIR = mkdtempSync(join(tmpdir(), 'mybot-deleg-test-'))

import { strict as assert } from 'node:assert'
import { describe, it } from 'node:test'

const { db } = await import('../src/db.js')
const { providers } = await import('../src/providers/index.js')
const { startRound, isRunning } = await import('../src/runs.js')
const { delegate } = await import('../src/delegations.js')

const idle = async () => {
  await new Promise((r) => setTimeout(r, 50))
  for (let i = 0; i < 200 && (isRunning('ca') || isRunning('cb')); i++) await new Promise((r) => setTimeout(r, 20))
  await new Promise((r) => setTimeout(r, 50))
  for (let i = 0; i < 200 && (isRunning('ca') || isRunning('cb')); i++) await new Promise((r) => setTimeout(r, 20))
}

describe('Aufträge mit Freigabe dazwischen', () => {
  it('das Ergebnis nach der Freigabe geht noch einmal an den Auftraggeber', async () => {
    const prompts: { bot: string; prompt: string }[] = []
    providers.fake = {
      id: 'fake',
      label: 'Fake',
      models: async () => [],
      status: async () => ({ ok: true, detail: '' }),
      async run({ prompt, onDelta }) {
        const bot = prompt.startsWith('Du bist Bernd') ? 'Bernd' : 'Anna'
        prompts.push({ bot, prompt })
        const text =
          bot === 'Bernd'
            ? prompt.includes('Freigabe erteilt')
              ? 'Mail ist raus.'
              : 'Fertig vorbereitet. <approve>Mail an Max senden</approve>'
            : 'Ok.'
        onDelta(text)
        return text
      },
    }
    db.prepare("INSERT INTO bots (id, name, provider, created_at) VALUES ('a', 'Anna', 'fake', 0), ('b', 'Bernd', 'fake', 0)").run()
    db.prepare("INSERT INTO chats (id, title, kind, created_at) VALUES ('ca', 'Anna', 'dm', 0), ('cb', 'Bernd', 'dm', 0)").run()
    db.prepare("INSERT INTO chat_bots (chat_id, bot_id) VALUES ('ca', 'a'), ('cb', 'b')").run()

    delegate({ fromId: 'a', toId: 'b', task: 'Schick Max die Mail', originChatId: 'ca' })
    await idle()
    // Zwischenstand: Anna hört, dass die Mail auf Freigabe wartet
    const results = () => (db.prepare("SELECT content FROM messages WHERE chat_id = 'ca' AND source = 'result:a' ORDER BY rowid").all() as { content: string }[]).map((m) => m.content)
    assert.deepEqual(results(), ['Fertig vorbereitet.'])

    // Jonas genehmigt (wie die Freigabe-Route): Bernd macht weiter, Anna bekommt das Ergebnis
    const card = db.prepare("SELECT id, approval FROM messages WHERE chat_id = 'cb' AND approval IS NOT NULL").get() as { id: string; approval: string }
    db.prepare('UPDATE messages SET approval = ? WHERE id = ?').run(JSON.stringify({ ...JSON.parse(card.approval), status: 'approved' }), card.id)
    const chat = db.prepare("SELECT * FROM chats WHERE id = 'cb'").get() as any
    const bots = [db.prepare("SELECT * FROM bots WHERE id = 'b'").get() as any]
    startRound({ chat, bots, content: 'Freigabe erteilt: Mail an Max senden', userName: 'Jonas', to: 'b' })
    await idle()
    assert.deepEqual(results(), ['Fertig vorbereitet.', 'Mail ist raus.'])
    // Anna wurde zweimal geweckt: nach dem Zwischenstand und nach dem Ergebnis
    assert.equal(prompts.filter((p) => p.bot === 'Anna').length, 2)
    delete providers.fake
  })
})
