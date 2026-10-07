import { createHash } from 'node:crypto'
import { db, type Message } from './db.js'

// Durchgehende Gespräche: Pro Bot und Chat merkt sich My Bot die Sitzung der KI-CLI (Claude, Codex). Bei der nächsten
// Nachricht setzt der Bot sie fort und bekommt nur das Neue, statt jedes Mal Regeln und die letzten 40 Nachrichten neu zu lesen.
// Er weiß dann auch noch, was er selbst getan hat (Dateien, Befehle, Werkzeuge).
// Neu angefangen wird, wenn sich Rolle, Regeln, Team, Apps oder Modell ändern, nach vielen Antworten, nach langer Pause
// oder nach einem Fehler; dann wieder mit dem vollständigen Prompt.

/** Nach so vielen Antworten neu anfangen (das Gespräch wird sonst sehr lang). */
export const MAX_SESSION_TURNS = Number(process.env.MAX_SESSION_TURNS || 30)
/** Nach so langer Pause neu anfangen (der Bot liest dann die letzten Nachrichten ohnehin neu). */
export const SESSION_IDLE_MS = Number(process.env.SESSION_IDLE_HOURS || 12) * 60 * 60_000

db.exec(`
CREATE TABLE IF NOT EXISTS sessions (
  bot_id TEXT NOT NULL REFERENCES bots(id) ON DELETE CASCADE,
  chat_id TEXT NOT NULL REFERENCES chats(id) ON DELETE CASCADE,
  provider TEXT NOT NULL,
  model TEXT NOT NULL,
  session_id TEXT NOT NULL,
  header_hash TEXT NOT NULL,   -- fester Teil des Prompts (Rolle, Regeln, Team, Apps)
  memory_hash TEXT NOT NULL,   -- Gedächtnis nach der letzten Antwort
  cursor INTEGER NOT NULL,     -- rowid der letzten Nachricht, die der Bot kennt
  turns INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (bot_id, chat_id)
);
`)

export interface Session {
  bot_id: string
  chat_id: string
  provider: string
  model: string
  session_id: string
  header_hash: string
  memory_hash: string
  cursor: number
  turns: number
  updated_at: number
}

export const hash = (text: string) => createHash('sha256').update(text).digest('hex').slice(0, 32)

/** Die Sitzung, die dieser Bot in diesem Chat fortsetzen kann, oder null (dann neu anfangen). */
export function usableSession(
  botId: string,
  chatId: string,
  want: { provider: string; model: string; headerHash: string },
  now = Date.now(),
): Session | null {
  const s = db.prepare('SELECT * FROM sessions WHERE bot_id = ? AND chat_id = ?').get(botId, chatId) as Session | undefined
  if (!s) return null
  const fits =
    s.provider === want.provider &&
    s.model === want.model &&
    s.header_hash === want.headerHash &&
    s.turns < MAX_SESSION_TURNS &&
    now - s.updated_at < SESSION_IDLE_MS
  return fits ? s : null
}

export function saveSession(s: Omit<Session, 'updated_at'>, now = Date.now()): void {
  db.prepare(
    `INSERT INTO sessions (bot_id, chat_id, provider, model, session_id, header_hash, memory_hash, cursor, turns, updated_at)
     VALUES (?,?,?,?,?,?,?,?,?,?)
     ON CONFLICT(bot_id, chat_id) DO UPDATE SET provider = excluded.provider, model = excluded.model, session_id = excluded.session_id,
       header_hash = excluded.header_hash, memory_hash = excluded.memory_hash, cursor = excluded.cursor, turns = excluded.turns,
       updated_at = excluded.updated_at`,
  ).run(s.bot_id, s.chat_id, s.provider, s.model, s.session_id, s.header_hash, s.memory_hash, s.cursor, s.turns, now)
}

export function dropSession(botId: string, chatId: string): void {
  db.prepare('DELETE FROM sessions WHERE bot_id = ? AND chat_id = ?').run(botId, chatId)
}

/** Neueste Nachricht im Chat (rowid); alles danach ist für den Bot neu. */
export const latestMessage = (chatId: string): number =>
  (db.prepare('SELECT COALESCE(MAX(rowid), 0) AS n FROM messages WHERE chat_id = ?').get(chatId) as { n: number }).n

/** Was seit `cursor` im Chat dazugekommen ist, ohne die eigenen Antworten des Bots (die kennt seine Sitzung schon). */
export const newMessages = (chatId: string, botId: string, cursor: number): Message[] =>
  db
    .prepare(
      `SELECT * FROM messages WHERE chat_id = ? AND rowid > ? AND (content != '' OR attachments IS NOT NULL)
         AND NOT (author = 'bot' AND bot_id IS ?) ORDER BY created_at, rowid`,
    )
    .all(chatId, cursor, botId) as unknown as Message[]
