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
  | { kind: 'task'; id: string; fromId: string; toId: string; originChatId: string; messageId: string }
  | { kind: 'resume'; botId: string }

const queues = new Map<string, Item[]>()
/** Offene Aufträge je Auftraggeber und Chat: Der Auftraggeber wird erst geweckt, wenn alle Ergebnisse da sind. */
const outstanding = new Map<string, number>()
const key = (fromId: string, originChatId: string) => `${fromId}|${originChatId}`

const insertMessage = (chatId: string, botId: string, content: string, source: string): string => {
  const id = randomUUID()
  db.prepare("INSERT INTO messages (id, chat_id, author, bot_id, content, source, created_at) VALUES (?,?,'bot',?,?,?,?)").run(
    id,
    chatId,
    botId,
    content,
    source,
    Date.now(),
  )
  changed()
  return id
}

/** Gibt einem Teammate einen Auftrag; das Ergebnis geht zurück an den Auftraggeber in `originChatId`. */
export function delegate(opts: { fromId: string; toId: string; task: string; originChatId: string }): boolean {
  const dm = dmChatOf(opts.toId)
  if (!dm) return false
  // Wartet schon ein Auftrag desselben Auftraggebers auf den Empfänger, kommt der neue als Nachtrag dazu:
  // ein Lauf und eine Antwort statt zwei, die sich überschneiden
  const waiting = queues.get(dm.id)?.find((i): i is Extract<Item, { kind: 'task' }> => i.kind === 'task' && i.fromId === opts.fromId && i.originChatId === opts.originChatId)
  if (waiting) {
    db.prepare('UPDATE messages SET content = content || ? WHERE id = ?').run(`\n\nNachtrag: ${opts.task}`, waiting.messageId)
    changed()
    return true
  }
  // Sichtbar im Chat des Empfängers und für ihn im Prompt als Auftrag erkennbar
  const messageId = insertMessage(dm.id, opts.fromId, opts.task, `task:${opts.fromId}`)
  const k = key(opts.fromId, opts.originChatId)
  outstanding.set(k, (outstanding.get(k) ?? 0) + 1)
  enqueue(dm.id, { kind: 'task', id: randomUUID(), fromId: opts.fromId, toId: opts.toId, originChatId: opts.originChatId, messageId })
  return true
}

// Ist ein Chat wieder frei, kommt der nächste wartende Auftrag dran. Erst beim ersten Auftrag anmelden:
// runs.ts und dieses Modul importieren sich über orchestrator.ts gegenseitig.
let hooked = false

function enqueue(chatId: string, item: Item) {
  if (!hooked) {
    hooked = true
    onChatIdle((id) => {
      deliverFollowUp(id)
      drain(id)
    })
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
    // Hat der Auftraggeber zum Ergebnis nichts mehr zu sagen („[nichts]“), bleibt sein Chat ohne leere Nachricht
    startRound({ chat, bots, userName: userName(), to: item.botId, quietIfNothing: true })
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
  // Wartet der Empfänger jetzt auf Jonas (Freigabe, Rückfrage, Anmeldung), kommt sein eigentliches Ergebnis später nach
  const card = waitingCard(chatId, item.toId, since)
  if (card) followUps.set(chatId, { fromId: item.fromId, toId: item.toId, originChatId: item.originChatId, cardId: card })
  const k = key(item.fromId, item.originChatId)
  const left = Math.max(0, (outstanding.get(k) ?? 1) - 1)
  if (left > 0) return void outstanding.set(k, left) // weitere Ergebnisse abwarten, dann einmal berichten
  outstanding.delete(k)
  enqueue(origin.id, { kind: 'resume', botId: item.fromId })
}


/**
 * Aufträge, deren Empfänger am Ende auf Jonas wartete (Karte noch offen). Ist die Karte erledigt und hat der Empfänger danach
 * weitergearbeitet, geht sein Ergebnis noch einmal an den Auftraggeber, der dafür geweckt wird.
 * Liegt wie die Warteschlange nur im Speicher.
 */
const followUps = new Map<string, { fromId: string; toId: string; originChatId: string; cardId: string }>()

const isOpenCard = (m: Pick<Message, 'approval' | 'question' | 'login'>): boolean => {
  try {
    if (m.approval && JSON.parse(m.approval).status === 'pending') return true
    if (m.question && JSON.parse(m.question).status === 'open') return true
    if (m.login && JSON.parse(m.login).status === 'open') return true
  } catch {
    // kaputte Karte: zählt nicht als offen
  }
  return false
}

/** Die Nachricht des Empfängers aus diesem Lauf, deren Karte noch auf Jonas wartet, oder null. */
function waitingCard(chatId: string, botId: string, since: number): string | null {
  const rows = db
    .prepare("SELECT id, approval, question, login FROM messages WHERE chat_id = ? AND author = 'bot' AND bot_id = ? AND created_at >= ? ORDER BY created_at DESC, rowid DESC")
    .all(chatId, botId, since) as unknown as (Pick<Message, 'id' | 'approval' | 'question' | 'login'>)[]
  return rows.find(isOpenCard)?.id ?? null
}

/** Nach einem Lauf im Chat des Empfängers: Ist seine Karte erledigt, sein neues Ergebnis zum Auftraggeber bringen. */
function deliverFollowUp(chatId: string) {
  const f = followUps.get(chatId)
  if (!f) return
  const card = db.prepare('SELECT * FROM messages WHERE id = ?').get(f.cardId) as unknown as Message | undefined
  if (!card) return void followUps.delete(chatId)
  if (isOpenCard(card)) return // Jonas hat noch nicht entschieden
  // Hat Jonas dem Empfänger danach selbst geschrieben, antwortet der Bot ihm: das bleibt im Chat sichtbar und geht nicht an den Auftraggeber
  const typed = db
    .prepare("SELECT rowid AS n FROM messages WHERE chat_id = ? AND author = 'user' AND source IS NULL AND rowid > (SELECT rowid FROM messages WHERE id = ?) ORDER BY rowid LIMIT 1")
    .get(chatId, f.cardId) as { n: number } | undefined
  const replies = db
    .prepare("SELECT * FROM messages WHERE chat_id = ? AND author = 'bot' AND bot_id = ? AND source IS NULL AND content != '' AND rowid > (SELECT rowid FROM messages WHERE id = ?) AND rowid < ? ORDER BY created_at, rowid")
    .all(chatId, f.toId, f.cardId, typed?.n ?? Number.MAX_SAFE_INTEGER) as unknown as Message[]
  if (!replies.length && typed) return void followUps.delete(chatId)
  if (!replies.length) {
    // Noch kein Text, aber vielleicht schon die nächste Karte (z. B. erst Rückfrage, dann Freigabe): auf die warten
    const next = waitingCard(chatId, f.toId, card.created_at)
    if (next) followUps.set(chatId, { ...f, cardId: next })
    return
  }
  followUps.delete(chatId)
  const mark = db.prepare('UPDATE messages SET source = ? WHERE id = ?')
  for (const m of replies) mark.run(`reply:${f.fromId}`, m.id)
  // Wartet er schon wieder auf Jonas (z. B. die nächste Freigabe), auch das Folgeergebnis noch nachliefern
  const next = waitingCard(chatId, f.toId, replies[0].created_at)
  if (next) followUps.set(chatId, { ...f, cardId: next })
  const origin = db.prepare('SELECT id FROM chats WHERE id = ?').get(f.originChatId) as { id: string } | undefined
  if (!origin) return
  insertMessage(origin.id, f.toId, replies.map((m) => m.content).join('\n\n').trim(), `result:${f.fromId}`)
  enqueue(origin.id, { kind: 'resume', botId: f.fromId })
}

/** Für Tests: alle Warteschlangen leeren. */
export const resetDelegations = () => {
  queues.clear()
  outstanding.clear()
  followUps.clear()
}
