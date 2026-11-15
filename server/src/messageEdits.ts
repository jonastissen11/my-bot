import { db, type Message } from './db.js'
import { dropSession } from './sessions.js'
import { botsOfChat } from './chats.js'
import { changed } from './events.js'
import type { Attachment } from './uploads.js'

// Nachrichten nachträglich ändern: einzeln löschen, eine Antwort neu erzeugen lassen („Noch einmal“) und die eigene
// letzte Nachricht bearbeiten. Danach fangen die Bots des Chats ein frisches Gespräch an (gespeicherte Sitzungen
// würden sich sonst an das Gelöschte erinnern).

const messagesOf = (chatId: string) => db.prepare('SELECT * FROM messages WHERE chat_id = ? ORDER BY created_at, rowid').all(chatId) as unknown as Message[]

/** Nachrichten, die zu einer anderen gehören und mit ihr verschwinden (Antworten auf Karten, automatische Freigaben). */
const belongsTo = (m: Message, id: string) => m.source === `answer:${id}` || m.source === `login:${id}` || m.source === `auto:${id}` || m.source === `decision:${id}`

function forget(chatId: string, ids: string[]): void {
  if (!ids.length) return
  const all = messagesOf(chatId)
  const gone = new Set(ids)
  for (const m of all) if ([...gone].some((id) => belongsTo(m, id))) gone.add(m.id)
  const del = db.prepare('DELETE FROM messages WHERE id = ?')
  for (const id of gone) del.run(id)
  // Zitate auf gelöschte Nachrichten zeigen ins Leere: Verweis entfernen
  const unref = db.prepare('UPDATE messages SET reply_to = NULL WHERE reply_to = ?')
  for (const id of gone) unref.run(id)
  for (const b of botsOfChat(chatId)) dropSession(b.id, chatId)
  changed()
}

/** Eine einzelne Nachricht löschen. Gibt einen Fehlertext zurück oder null. */
export function deleteMessage(messageId: string): { chatId: string } | { error: string } {
  const m = db.prepare('SELECT * FROM messages WHERE id = ?').get(messageId) as unknown as Message | undefined
  if (!m) return { error: 'Nachricht nicht gefunden' }
  forget(m.chat_id, [m.id])
  return { chatId: m.chat_id }
}

/**
 * „Noch einmal“ an einer Bot-Antwort (oder an „Keine Antwort erhalten“): Diese Antwort und alles danach verschwindet,
 * der Bot antwortet neu auf das, was davor stand. Nur für die letzte Runde, sonst ginge zu viel verloren.
 */
export function prepareRetry(chatId: string, messageId: string): { botId: string } | { error: string } {
  const all = messagesOf(chatId)
  const i = all.findIndex((m) => m.id === messageId)
  const m = all[i]
  if (!m || m.author !== 'bot' || !m.bot_id) return { error: 'Diese Antwort gibt es nicht mehr' }
  const later = all.slice(i + 1)
  if (later.some((x) => x.author === 'user' && !/^(answer|login|auto|lookup|decision):/.test(x.source ?? ''))) {
    return { error: 'Neu erzeugen geht nur bei der letzten Antwort' }
  }
  forget(chatId, [m.id, ...later.map((x) => x.id)])
  return { botId: m.bot_id }
}

/**
 * Deine letzte Nachricht bearbeiten: Sie und alle Antworten darauf verschwinden, der neue Text geht mit denselben
 * Dateien noch einmal an die Bots.
 */
export function prepareEdit(chatId: string, messageId: string): { attachments: Attachment[]; replyTo?: string } | { error: string } {
  const all = messagesOf(chatId)
  const i = all.findIndex((m) => m.id === messageId)
  const m = all[i]
  if (!m || m.author !== 'user' || m.source) return { error: 'Diese Nachricht lässt sich nicht bearbeiten' }
  const later = all.slice(i + 1)
  if (later.some((x) => x.author === 'user' && !/^(answer|login|auto|lookup|decision):/.test(x.source ?? ''))) {
    return { error: 'Bearbeiten geht nur bei deiner letzten Nachricht' }
  }
  let attachments: Attachment[] = []
  try {
    attachments = m.attachments ? (JSON.parse(m.attachments) as Attachment[]) : []
  } catch {
    attachments = []
  }
  const replyTo = m.reply_to ?? undefined
  forget(chatId, [m.id, ...later.map((x) => x.id)])
  return { attachments, replyTo: replyTo && all.some((x) => x.id === replyTo && x.id !== m.id) ? replyTo : undefined }
}
