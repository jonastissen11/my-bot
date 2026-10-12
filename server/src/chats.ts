import { db, type Bot, type Chat } from './db.js'

export const botsOfChat = (chatId: string) =>
  db
    .prepare('SELECT b.* FROM bots b JOIN chat_bots cb ON cb.bot_id = b.id WHERE cb.chat_id = ? ORDER BY b.created_at')
    .all(chatId) as unknown as Bot[]

/** Der eine dauerhafte Chat eines Bots. */
export const dmChatOf = (botId: string) =>
  db
    .prepare("SELECT c.* FROM chats c JOIN chat_bots cb ON cb.chat_id = c.id WHERE cb.bot_id = ? AND c.kind = 'dm'")
    .get(botId) as unknown as Chat | undefined

/**
 * Findet einen Bot anhand eines Namens, den ein Modell geschrieben hat. Verzeiht typische Ungenauigkeiten:
 * führendes @, angehängte Rolle in Klammern, Groß-/Kleinschreibung, eindeutiger Namensanfang.
 */
export function findBotByName(name: string, exclude?: string): Bot | undefined {
  const clean = name.replace(/^@/, '').replace(/\s*[([].*$/, '').trim().toLowerCase()
  if (!clean) return undefined
  const candidates = allBots().filter((b) => b.id !== exclude)
  const exact = candidates.find((b) => b.name.toLowerCase() === clean)
  if (exact) return exact
  const starts = candidates.filter((b) => b.name.toLowerCase().startsWith(clean))
  return starts.length === 1 ? starts[0] : undefined
}

export const allBots = () => db.prepare('SELECT * FROM bots ORDER BY created_at').all() as unknown as Bot[]

/** Gruppen-Titel, der automatisch aus den Namen entsteht (so wie beim Anlegen ohne eigenen Namen). */
const autoTitle = (bots: Bot[]) => bots.map((b) => b.name).join(', ')

/**
 * Nimmt einen Bot in eine Gruppe auf oder entfernt ihn. Hieß die Gruppe bisher nur nach ihren Mitgliedern,
 * wird der Name mitgezogen. Gibt bei Problemen eine Fehlermeldung zurück, sonst null.
 */
export function setGroupMember(chatId: string, botId: string, member: boolean): string | null {
  const chat = db.prepare('SELECT * FROM chats WHERE id = ?').get(chatId) as unknown as Chat | undefined
  if (!chat) return 'Chat nicht gefunden'
  if (chat.kind !== 'group') return 'Nur in Gruppen lassen sich Teammates hinzufügen oder entfernen'
  if (!db.prepare('SELECT id FROM bots WHERE id = ?').get(botId)) return 'Bot nicht gefunden'
  const before = botsOfChat(chatId)
  const inside = before.some((b) => b.id === botId)
  if (member === inside) return null
  if (!member && before.length <= 2) return 'Eine Gruppe braucht mindestens zwei Teammates'
  if (member) db.prepare('INSERT INTO chat_bots (chat_id, bot_id) VALUES (?,?)').run(chatId, botId)
  else db.prepare('DELETE FROM chat_bots WHERE chat_id = ? AND bot_id = ?').run(chatId, botId)
  if (chat.title === autoTitle(before)) db.prepare('UPDATE chats SET title = ? WHERE id = ?').run(autoTitle(botsOfChat(chatId)), chatId)
  return null
}
