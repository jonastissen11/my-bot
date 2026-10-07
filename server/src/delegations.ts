import { randomUUID } from 'node:crypto'
import { db, type Chat, type Message } from './db.js'
import { botsOfChat, dmChatOf } from './chats.js'
import { changed } from './events.js'
import { isRunning, onChatIdle, startRound } from './runs.js'
import { userName } from './settings.js'

// Aufträge zwischen Bots (Werkzeug „teammate_beauftragen“):
// 1. Der Auftrag landet im Chat des Empfängers, der sofort anfängt (oder sobald er frei ist).
// 2. Ist er fertig, kommt sein Ergebnis in den Chat, aus dem der Auftrag kam, und der Auftraggeber wird geweckt,
//    um es zu verarbeiten bzw. Jonas zu berichten.
// Die Warteschlange liegt im Speicher; nach einem Neustart des Servers gehen offene Aufträge verloren.

type Item =
  | { kind: 'task'; id: string; fromId: string; toId: string; originChatId: string }
  | { kind: 'resume'; botId: string }

const queues = new Map<string, Item[]>()
/** Offene Aufträge je Auftraggeber und Chat: Der Auftraggeber wird erst geweckt, wenn alle Ergebnisse da sind. */
const outstanding = new Map<string, number>()
const key = (fromId: string, originChatId: string) => `${fromId}|${originChatId}`

const insertMessage = (chatId: string, botId: string, content: string, source: string) => {
  db.prepare("INSERT INTO messages (id, chat_id, author, bot_id, content, source, created_at) VALUES (?,?,'bot',?,?,?,?)").run(
    randomUUID(),
    chatId,
    botId,
    content,
    source,
    Date.now(),
  )
  changed()
}

/** Gibt einem Teammate einen Auftrag; das Ergebnis geht zurück an den Auftraggeber in `originChatId`. */
export function delegate(opts: { fromId: string; toId: string; task: string; originChatId: string }): boolean {
  const dm = dmChatOf(opts.toId)
  if (!dm) return false
  // Sichtbar im Chat des Empfängers und für ihn im Prompt als Auftrag erkennbar
  insertMessage(dm.id, opts.fromId, opts.task, `task:${opts.fromId}`)
  const k = key(opts.fromId, opts.originChatId)
  outstanding.set(k, (outstanding.get(k) ?? 0) + 1)
  enqueue(dm.id, { kind: 'task', id: randomUUID(), fromId: opts.fromId, toId: opts.toId, originChatId: opts.originChatId })
  return true
}

// Ist ein Chat wieder frei, kommt der nächste wartende Auftrag dran. Erst beim ersten Auftrag anmelden:
// runs.ts und dieses Modul importieren sich über orchestrator.ts gegenseitig.
let hooked = false

function enqueue(chatId: string, item: Item) {
  if (!hooked) {
    hooked = true
    onChatIdle(drain)
  }
  const list = queues.get(chatId) ?? []
  list.push(item)
  queues.set(chatId, list)
  drain(chatId)
}

function drain(chatId: string) {
  if (isRunning(chatId)) return // läuft weiter, sobald der Chat frei ist (onChatIdle)
  const item = queues.get(chatId)?.shift()
  if (!item) return
  const chat = db.prepare('SELECT * FROM chats WHERE id = ?').get(chatId) as Chat | undefined
  if (!chat) return drain(chatId)
  const bots = botsOfChat(chat.id)
  if (item.kind === 'resume') {
    if (!bots.some((b) => b.id === item.botId)) return drain(chatId)
    startRound({ chat, bots, userName: userName(), to: item.botId })
    return
  }
  const started = Date.now()
  startRound({
    chat,
    bots,
    userName: userName(),
    to: item.toId,
    onFinish: () => deliverResult(item, chat.id, started),
  })
}

/** Holt die Antwort des Empfängers aus diesem Lauf und bringt sie zum Auftraggeber zurück. */
function deliverResult(item: Extract<Item, { kind: 'task' }>, chatId: string, since: number) {
  const replies = db
    .prepare("SELECT * FROM messages WHERE chat_id = ? AND author = 'bot' AND bot_id = ? AND source IS NULL AND content != '' AND created_at >= ? ORDER BY created_at, rowid")
    .all(chatId, item.toId, since) as unknown as Message[]
  const failure = db
    .prepare("SELECT content FROM messages WHERE chat_id = ? AND bot_id = ? AND source = 'error' AND created_at >= ? ORDER BY created_at DESC LIMIT 1")
    .get(chatId, item.toId, since) as { content: string } | undefined
  // Die Antwort war an den Auftraggeber gerichtet, nicht an Jonas: im Chat des Empfängers als „Antwort gesendet“ kennzeichnen
  const mark = db.prepare('UPDATE messages SET source = ? WHERE id = ?')
  for (const m of replies) mark.run(`reply:${item.fromId}`, m.id)
  const result =
    replies.map((m) => m.content).join('\n\n').trim() ||
    (failure ? `(Konnte den Auftrag nicht erledigen: ${failure.content})` : '(Keine Antwort, der Auftrag wurde nicht erledigt.)')
  const origin = db.prepare('SELECT id FROM chats WHERE id = ?').get(item.originChatId) as { id: string } | undefined
  if (!origin) return
  insertMessage(origin.id, item.toId, result, `result:${item.fromId}`)
  const k = key(item.fromId, item.originChatId)
  const left = Math.max(0, (outstanding.get(k) ?? 1) - 1)
  if (left > 0) return void outstanding.set(k, left) // weitere Ergebnisse abwarten, dann einmal berichten
  outstanding.delete(k)
  enqueue(origin.id, { kind: 'resume', botId: item.fromId })
}


/** Für Tests: alle Warteschlangen leeren. */
export const resetDelegations = () => {
  queues.clear()
  outstanding.clear()
}
