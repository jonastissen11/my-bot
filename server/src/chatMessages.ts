import { db, type Message } from './db.js'

// Ein Chat lädt nicht mehr den ganzen Verlauf, sondern nur die letzten Nachrichten. Weiter oben wird beim Hochscrollen
// nachgeladen. Bei langen Chats (Routinen, die jeden Tag schreiben) öffnet sich der Chat so sofort.

export const CHAT_PAGE = 60
const MAX_PAGE = 5000

export interface ChatMessages {
  messages: Message[]
  /** Es gibt noch ältere Nachrichten. */
  hasMore: boolean
  /** Zitierte Nachrichten, die selbst weiter oben stehen (für das Zitat über einer Antwort). */
  quoted: Message[]
}

/**
 * Die letzten `limit` Nachrichten eines Chats in Reihenfolge. Mit `from` (Suchtreffer, nachgeladene ältere) reicht der Ausschnitt
 * mindestens bis zu dieser Nachricht zurück.
 */
export function chatMessages(chatId: string, opts: { limit?: number; from?: string } = {}): ChatMessages {
  let limit = Math.min(Math.max(Math.floor(opts.limit ?? CHAT_PAGE), 1), MAX_PAGE)
  if (opts.from) {
    const target = db.prepare('SELECT created_at, rowid FROM messages WHERE id = ? AND chat_id = ?').get(opts.from, chatId) as { created_at: number; rowid: number } | undefined
    if (target) {
      const { n } = db
        .prepare('SELECT COUNT(*) AS n FROM messages WHERE chat_id = ? AND (created_at > ? OR (created_at = ? AND rowid >= ?))')
        .get(chatId, target.created_at, target.created_at, target.rowid) as { n: number }
      limit = Math.max(limit, Math.min(n, MAX_PAGE))
    }
  }
  const rows = (db.prepare('SELECT * FROM messages WHERE chat_id = ? ORDER BY created_at DESC, rowid DESC LIMIT ?').all(chatId, limit + 1) as unknown as Message[]).reverse()
  const hasMore = rows.length > limit
  const messages = hasMore ? rows.slice(1) : rows
  const have = new Set(messages.map((m) => m.id))
  const missing = [...new Set(messages.map((m) => m.reply_to).filter((id): id is string => !!id && !have.has(id)))]
  const quoted = missing.length
    ? (db.prepare(`SELECT * FROM messages WHERE chat_id = ? AND id IN (${missing.map(() => '?').join(',')})`).all(chatId, ...missing) as unknown as Message[])
    : []
  return { messages, hasMore, quoted }
}
