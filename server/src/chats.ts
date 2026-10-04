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
