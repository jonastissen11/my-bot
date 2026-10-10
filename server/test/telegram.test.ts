// Tests für Telegram: Text umwandeln, Verbinden nur mit dem Link-Code, fremde Konten ignorieren, Antworten weiterleiten.
// Telegram selbst ist durch einen kleinen nachgebauten Server ersetzt.
import { mkdtempSync } from 'node:fs'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
process.env.MYBOT_DATA_DIR = mkdtempSync(join(tmpdir(), 'mybot-telegram-test-'))
process.env.TELEGRAM_POLL_SECONDS = '1'

import { strict as assert } from 'node:assert'
import { after, before, describe, it } from 'node:test'

const TOKEN = '123456789:AAFakeTokenForTestsOnly_abcdefghijk'
const sent: { method: string; body: any }[] = []
const server = createServer((req, res) => {
  let raw = ''
  req.on('data', (c) => (raw += c))
  req.on('end', () => {
    const m = /^\/bot([^/]+)\/(\w+)$/.exec(req.url ?? '')
    const reply = (data: unknown) => {
      res.setHeader('Content-Type', 'application/json')
      res.end(JSON.stringify(data))
    }
    if (!m || m[1] !== TOKEN) return reply({ ok: false, error_code: 401, description: 'Unauthorized' })
    const body = req.headers['content-type']?.includes('json') ? JSON.parse(raw || '{}') : raw
    sent.push({ method: m[2], body })
    if (m[2] === 'getMe') return reply({ ok: true, result: { username: 'jonas_mybot' } })
    if (m[2] === 'getUpdates') return setTimeout(() => reply({ ok: true, result: [] }), 50)
    reply({ ok: true, result: true })
  })
})

const { db } = await import('../src/db.js')
const tg = await import('../src/telegram.js')
const { setPrimaryBot } = await import('../src/proactive.js')

const texts = () => sent.filter((s) => s.method === 'sendMessage').map((s) => s.body.text as string)
const tick = () => new Promise((r) => setTimeout(r, 100))

describe('Telegram', () => {
  before(async () => {
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r))
    const addr = server.address() as { port: number }
    process.env.TELEGRAM_API = `http://127.0.0.1:${addr.port}`
  })
  after(() => {
    tg.disconnectTelegram()
    server.close()
  })

  it('macht aus Markdown schlichten Text und teilt lange Nachrichten', () => {
    assert.equal(tg.toTelegramText('## Plan\n**Wichtig:** siehe [Doku](https://x.de) und `npm test`\n- eins\n* zwei'), 'Plan\nWichtig: siehe Doku (https://x.de) und npm test\n• eins\n• zwei')
    const long = Array.from({ length: 300 }, (_, i) => `Zeile ${i} mit etwas Text`).join('\n')
    const parts = tg.splitText(long, 1000)
    assert.ok(parts.length > 1 && parts.every((p) => p.length <= 1000))
    assert.equal(parts.join('\n'), long)
  })

  it('zeigt Fragen mit Antwortmöglichkeiten und Freigaben als Text', () => {
    const text = tg.telegramMessage({
      content: 'Ich habe zwei Termine gefunden.',
      question: JSON.stringify({ text: 'Welchen nehme ich?', options: ['Montag', 'Dienstag'], multiple: false, custom: true, status: 'open' }),
      approval: JSON.stringify({ text: 'Mail an Anna senden', status: 'pending' }),
      login: null,
    })
    assert.match(text, /A\) Montag\nB\) Dienstag/)
    assert.match(text, /Braucht deine Freigabe: Mail an Anna senden/)
  })

  it('leitet Antworten nur weiter, wenn sie zu Telegram gehören', () => {
    const opts = { notify: false, lastWasTelegram: false }
    assert.equal(tg.shouldForward({ hadContent: true, source: 'telegram', watched: true }, opts), true)
    assert.equal(tg.shouldForward({ hadContent: true, source: undefined, watched: false }, { notify: true, lastWasTelegram: true }), false) // in der App geschrieben
    assert.equal(tg.shouldForward({ hadContent: false, source: undefined, watched: false }, { notify: true, lastWasTelegram: false }), true) // Rundgang
    assert.equal(tg.shouldForward({ hadContent: false, source: undefined, watched: true }, { notify: true, lastWasTelegram: false }), false) // du schaust in der App zu
    assert.equal(tg.shouldForward({ hadContent: false, source: undefined, watched: true }, { notify: false, lastWasTelegram: true }), true) // Ergebnis nach Auftrag aus Telegram
    assert.equal(tg.shouldForward({ hadContent: true, source: 'routine:Briefing', watched: false }, opts), false)
    assert.equal(tg.shouldForward({ hadContent: true, source: 'routine:Briefing', watched: false }, { notify: true, lastWasTelegram: false }), true)
    assert.equal(tg.shouldForward({ hadContent: false, source: 'onboarding', watched: false }, { notify: true, lastWasTelegram: true }), false)
  })

  it('lehnt falsche Schlüssel ab', async () => {
    await assert.rejects(tg.connectTelegram('kein-schluessel'), /BotFather/)
    await assert.rejects(tg.connectTelegram('123456789:AAWrongTokenWrongTokenWrongToken_xyz'), /kennt diesen Schlüssel nicht/)
  })

  it('verbindet nur das Konto mit dem richtigen Link-Code', async () => {
    const view = await tg.connectTelegram(TOKEN)
    assert.equal(view.botName, 'jonas_mybot')
    assert.ok(view.link?.startsWith('https://t.me/jonas_mybot?start='))
    const code = view.link!.split('=')[1]

    await tg.handleMessage({ message_id: 1, chat: { id: 666, type: 'private' }, text: '/start falsch' })
    assert.equal(tg.telegramView().linked, false)
    await tg.handleMessage({ message_id: 2, chat: { id: 42, type: 'private' }, from: { first_name: 'Jonas' }, text: `/start ${code}` })
    const linked = tg.telegramView()
    assert.equal(linked.linked, true)
    assert.equal(linked.user, 'Jonas')
    assert.equal(linked.link, null)
    assert.match(texts().at(-1)!, /Verbunden/)

    // Ein Fremder bekommt danach keine Antwort, auch nicht mit dem alten Code
    const before = sent.length
    await tg.handleMessage({ message_id: 3, chat: { id: 666, type: 'private' }, text: `/start ${code}` })
    await tg.handleMessage({ message_id: 4, chat: { id: 666, type: 'private' }, text: 'Hallo?' })
    assert.equal(sent.slice(before).filter((s) => s.method === 'sendMessage').length, 0)
  })

  it('sagt Bescheid, wenn kein Hauptbot ausgewählt ist', async () => {
    await tg.handleMessage({ message_id: 5, chat: { id: 42, type: 'private' }, text: 'Was steht heute an?' })
    await tick()
    assert.match(texts().at(-1)!, /kein Hauptbot/)
  })

  it('schickt die Antwort des Hauptbots nach Telegram', async () => {
    db.prepare("INSERT INTO bots (id, name, provider, created_at) VALUES ('tg-bot', 'Max', 'claude', 0)").run()
    db.prepare("INSERT INTO chats (id, title, kind, created_at) VALUES ('tg-chat', 'Max', 'dm', 0)").run()
    db.prepare("INSERT INTO chat_bots (chat_id, bot_id) VALUES ('tg-chat', 'tg-bot')").run()
    setPrimaryBot('tg-bot')
    const start = Date.now()
    db.prepare("INSERT INTO messages (id, chat_id, author, content, source, created_at) VALUES ('u1', 'tg-chat', 'user', 'Hey', 'telegram', ?)").run(start)
    db.prepare("INSERT INTO messages (id, chat_id, author, bot_id, content, created_at) VALUES ('b1', 'tg-chat', 'bot', 'tg-bot', '**Hallo** Jonas!', ?)").run(start + 1)
    tg.handleRoundDone({ chatId: 'tg-chat', startedAt: start, hadContent: true, source: 'telegram', watched: false, failure: '' })
    await tick()
    assert.equal(texts().at(-1), 'Hallo Jonas!')
    const msg = sent.filter((s) => s.method === 'sendMessage').at(-1)!
    assert.equal(msg.body.chat_id, '42')
  })
})
