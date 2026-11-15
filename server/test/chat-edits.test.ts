// Tests: Nachrichten löschen, „Noch einmal“, eigene Nachricht bearbeiten, „Keine Antwort erhalten“,
// Regel-Vorschlag nach einer Freigabe und ausdrücklich verlangte Mails.
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
process.env.MYBOT_DATA_DIR = mkdtempSync(join(tmpdir(), 'mybot-edits-test-'))

import { strict as assert } from 'node:assert'
import { describe, it } from 'node:test'

const { db } = await import('../src/db.js')
const { deleteMessage, prepareEdit, prepareRetry } = await import('../src/messageEdits.js')
const { addApprovalRule, approvalRules, matchExplicitRequest, mailFitsRule, matchApprovalRule, setSetting, suggestMailRule } = await import('../src/settings.js')
const { providers } = await import('../src/providers/index.js')
const { startRound, isRunning } = await import('../src/runs.js')
const { plainText } = await import('../src/search.js')

const texts = (chat: string) => (db.prepare('SELECT author, content, source FROM messages WHERE chat_id = ? ORDER BY rowid').all(chat) as { author: string; content: string; source: string | null }[]).map((m) => `${m.author}:${m.content}`)

let n = 0
function add(chat: string, author: 'user' | 'bot', content: string, extra: { source?: string; reply_to?: string; attachments?: string } = {}) {
  const id = `m${++n}`
  db.prepare('INSERT INTO messages (id, chat_id, author, bot_id, content, source, reply_to, attachments, created_at) VALUES (?,?,?,?,?,?,?,?,?)').run(
    id, chat, author, author === 'bot' ? 'b1' : null, content, extra.source ?? null, extra.reply_to ?? null, extra.attachments ?? null, n,
  )
  return id
}

db.prepare("INSERT INTO bots (id, name, provider, created_at) VALUES ('b1', 'Bea', 'fake', 0)").run()
for (const c of ['c1', 'c2', 'c3', 'c4']) {
  db.prepare("INSERT INTO chats (id, title, kind, created_at) VALUES (?, 'Bea', 'group', 0)").run(c)
  db.prepare('INSERT INTO chat_bots (chat_id, bot_id) VALUES (?, ?)').run(c, 'b1')
}

describe('Nachrichten ändern', () => {
  it('löscht eine Nachricht samt Kartenantwort und entfernt Zitate darauf', () => {
    const q = add('c1', 'bot', 'Welcher Tag?')
    add('c1', 'user', 'Montag', { source: `answer:${q}` })
    add('c1', 'user', 'Danke', { reply_to: q })
    assert.deepEqual(deleteMessage(q), { chatId: 'c1' })
    assert.deepEqual(texts('c1'), ['user:Danke'])
    assert.equal((db.prepare("SELECT reply_to FROM messages WHERE chat_id = 'c1'").get() as { reply_to: string | null }).reply_to, null)
    assert.ok('error' in deleteMessage('gibt-es-nicht'))
  })

  it('„Noch einmal“ geht nur an der letzten Antwort und entfernt sie', () => {
    add('c2', 'user', 'Hallo')
    const first = add('c2', 'bot', 'Hi')
    add('c2', 'user', 'Wie geht es?')
    const last = add('c2', 'bot', 'Gut')
    assert.ok('error' in prepareRetry('c2', first))
    assert.deepEqual(prepareRetry('c2', last), { botId: 'b1' })
    assert.deepEqual(texts('c2'), ['user:Hallo', 'bot:Hi', 'user:Wie geht es?'])
  })

  it('Bearbeiten geht nur bei der letzten eigenen Nachricht und behält Dateien', () => {
    const files = JSON.stringify([{ id: 'u1', name: 'a.txt', mime: 'text/plain', size: 1, saved: 'a.txt' }])
    const old = add('c3', 'user', 'Erste')
    add('c3', 'bot', 'Antwort')
    const mine = add('c3', 'user', 'Zweite', { attachments: files })
    add('c3', 'bot', 'Antwort 2')
    assert.ok('error' in prepareEdit('c3', old))
    const r = prepareEdit('c3', mine)
    assert.ok(!('error' in r))
    assert.equal((r as { attachments: { name: string }[] }).attachments[0].name, 'a.txt')
    assert.deepEqual(texts('c3'), ['user:Erste', 'bot:Antwort'])
  })

  it('„Keine Antwort erhalten“, wenn die KI auf deine Nachricht nichts zurückgibt', async () => {
    providers.fake = {
      id: 'fake',
      label: 'Fake',
      models: async () => [],
      status: async () => ({ ok: true, detail: '' }),
      async run() {
        return ''
      },
    }
    const chat = db.prepare("SELECT * FROM chats WHERE id = 'c4'").get() as any
    const bots = [db.prepare("SELECT * FROM bots WHERE id = 'b1'").get() as any]
    startRound({ chat, bots, content: 'Hallo?', userName: 'Jonas' })
    for (let i = 0; i < 200 && isRunning('c4'); i++) await new Promise((r) => setTimeout(r, 10))
    // Ein Weckruf ohne neue Nachricht darf dagegen still bleiben
    startRound({ chat, bots, userName: 'Jonas', to: 'b1' })
    for (let i = 0; i < 200 && isRunning('c4'); i++) await new Promise((r) => setTimeout(r, 10))
    const rows = db.prepare("SELECT content, source FROM messages WHERE chat_id = 'c4' AND author = 'bot'").all() as { content: string; source: string }[]
    assert.deepEqual(rows.map((r) => [r.content, r.source]), [['Keine Antwort erhalten.', 'error']])
    delete providers.fake
  })
})

describe('Regel-Vorschlag und ausdrücklich verlangte Mails', () => {
  it('schlägt nach einer Mail eine passende Regel vor, die dann auch greift', () => {
    const rule = suggestMailRule(['Lisa <lisa@example.com>'], '')
    assert.equal(rule, 'Mails an lisa@example.com ohne Nachfrage senden')
    assert.equal(matchApprovalRule(rule!, `- ${rule}`), rule)
    assert.ok(mailFitsRule(['lisa@example.com'], rule!, null))
    assert.ok(!mailFitsRule(['fremd@example.com'], rule!, null))
    // gibt es schon oder sind es zu viele Empfänger: kein Vorschlag
    assert.equal(suggestMailRule(['lisa@example.com'], `- ${rule}`), null)
    assert.equal(suggestMailRule(['a@x.de', 'b@x.de', 'c@x.de', 'd@x.de'], ''), null)
  })

  it('hängt eine angenommene Regel an, ohne doppelt', () => {
    setSetting('approvalRules', 'Termine löschen immer erst fragen')
    addApprovalRule('Mails an lisa@example.com ohne Nachfrage senden')
    addApprovalRule('Mails an lisa@example.com ohne Nachfrage senden')
    assert.equal(approvalRules(), 'Termine löschen immer erst fragen\n- Mails an lisa@example.com ohne Nachfrage senden')
    setSetting('approvalRules', '')
  })

  it('erkennt nur Sätze, die wirklich so in deiner Nachricht stehen und nach Senden klingen', () => {
    const msg = 'Hey! Schick Lisa eine Mail, dass ich heute später komme. Danke'
    assert.equal(matchExplicitRequest('Schick Lisa eine Mail, dass ich heute später komme', msg), 'Schick Lisa eine Mail, dass ich heute später komme')
    assert.equal(matchExplicitRequest('Schick Peter eine Mail', msg), null) // steht so nicht da
    assert.equal(matchExplicitRequest('Danke', msg), null) // kein Auftrag
    assert.equal(matchExplicitRequest('Schick die Mail aber nicht ab', 'Schick die Mail aber nicht ab'), null)
    assert.equal(matchExplicitRequest('Schreib Lisa, frag mich aber vorher', 'Schreib Lisa, frag mich aber vorher'), null)
    // Empfänger muss im Satz stehen (wie bei Regeln)
    assert.ok(mailFitsRule(['lisa.mueller@example.com'], 'Schick Lisa eine Mail, dass ich heute später komme', null))
    assert.ok(!mailFitsRule(['chef@example.com'], 'Schick Lisa eine Mail, dass ich heute später komme', null))
  })
})

describe('Vorschau in der Chatliste', () => {
  it('zeigt Tabellen ohne Striche', () => {
    assert.equal(plainText('Hier:\n\n| Tag | Termin |\n| --- | --- |\n| Mo | Gym |\n\n- [x] fertig'), 'Hier: Tag, Termin Mo, Gym fertig')
  })
})
