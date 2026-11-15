import { db, type Message, type Routine } from './db.js'
import { describeSchedule } from './schedule.js'
import { parseSchedule } from './routines.js'
import type { Attachment } from './uploads.js'
import { allSkills, type Skill } from './skills.js'

// Globale Suche (wie bei Grok Bot, Strg+K): Nachrichten, Dateien, Routinen und Skills in einer Liste.
// Chats und Bots sucht die Oberfläche selbst (sie kennt sie schon), ebenso die Aktionen.

const LIMIT = 8

// Volltext-Index (FTS5 mit Trigrammen, in SQLite eingebaut): findet wie bisher jedes Wortstück ohne Groß/klein,
// liest dafür aber nicht mehr jede Nachricht einzeln. Trigger halten ihn aktuell; beim ersten Start wird er einmal gefüllt.
// Für Suchen unter 3 Zeichen kann der Index nichts, dort bleibt es beim zeilenweisen Vergleich.
const ftsExists = !!db.prepare("SELECT 1 FROM sqlite_master WHERE name = 'messages_fts'").get()
db.exec(`
CREATE VIRTUAL TABLE IF NOT EXISTS messages_fts USING fts5(content, content='messages', content_rowid='rowid', tokenize='trigram');
CREATE TRIGGER IF NOT EXISTS messages_fts_insert AFTER INSERT ON messages BEGIN
  INSERT INTO messages_fts(rowid, content) VALUES (new.rowid, new.content);
END;
CREATE TRIGGER IF NOT EXISTS messages_fts_delete AFTER DELETE ON messages BEGIN
  INSERT INTO messages_fts(messages_fts, rowid, content) VALUES ('delete', old.rowid, old.content);
END;
CREATE TRIGGER IF NOT EXISTS messages_fts_update AFTER UPDATE OF content ON messages BEGIN
  INSERT INTO messages_fts(messages_fts, rowid, content) VALUES ('delete', old.rowid, old.content);
  INSERT INTO messages_fts(rowid, content) VALUES (new.rowid, new.content);
END;
`)
if (!ftsExists) db.exec("INSERT INTO messages_fts(messages_fts) VALUES ('rebuild')")

/** Suchtext als FTS-Phrase (Anführungszeichen verdoppelt), passt dann wie LIKE '%text%'. */
export const ftsPhrase = (q: string) => `"${q.replace(/"/g, '""')}"`

/** Für LIKE: %, _ und \ wörtlich nehmen. */
const like = (q: string) => `%${q.replace(/[\\%_]/g, (c) => `\\${c}`)}%`

/** Markdown nur als Text: Links ohne Adresse, ohne Sternchen, Rauten, Backticks; alles in einer Zeile. */
export const plainText = (text: string) =>
  text
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1')
    // Tabellen: Trennzeile weg, Spalten mit Komma statt Strichen
    .replace(/^[ \t]*\|?[ \t]*:?-{3,}[-:| \t]*$/gm, '')
    .replace(/^[ \t]*\|[ \t]*|[ \t]*\|[ \t]*$/gm, '')
    .replace(/[ \t]*\|[ \t]*/g, ', ')
    .replace(/^[ \t]*[-*+][ \t]+\[[ xX]\][ \t]*/gm, '')
    .replace(/[*_`#>]+/g, '')
    .replace(/\s+/g, ' ')
    .trim()

/** Ausschnitt um die Fundstelle herum. */
export function snippet(text: string, q: string, width = 110): string {
  const flat = plainText(text)
  const i = flat.toLowerCase().indexOf(q.toLowerCase())
  if (i < 0 || flat.length <= width) return flat.slice(0, width)
  const start = Math.max(0, Math.min(i - Math.floor(width / 3), flat.length - width))
  return `${start > 0 ? '…' : ''}${flat.slice(start, start + width).trim()}${start + width < flat.length ? '…' : ''}`
}

export function search(raw: string) {
  const q = raw.trim()
  if (q.length < 2) return { messages: [], files: [], routines: [], skills: [] }
  const pattern = like(q)
  const useFts = [...q].length >= 3

  const messages = (
    db
      .prepare(
        `SELECT m.*, c.title AS chat_title FROM messages m JOIN chats c ON c.id = m.chat_id
         WHERE ${useFts ? 'm.rowid IN (SELECT rowid FROM messages_fts WHERE messages_fts MATCH ?)' : "m.content LIKE ? ESCAPE '\\'"} AND ifnull(m.source, '') NOT LIKE 'answer:%' AND ifnull(m.source, '') NOT LIKE 'login:%' AND ifnull(m.source, '') NOT LIKE 'auto:%' AND ifnull(m.source, '') NOT LIKE 'lookup:%'
         ORDER BY m.created_at DESC LIMIT ?`,
      )
      .all(useFts ? ftsPhrase(q) : pattern, LIMIT) as unknown as (Message & { chat_title: string })[]
  ).map((m) => ({ id: m.id, chatId: m.chat_id, chatTitle: m.chat_title, author: m.author, botId: m.bot_id, text: snippet(m.content, q), createdAt: m.created_at }))

  const files = (
    db
      .prepare(
        `SELECT m.id, m.chat_id, m.bot_id, m.author, m.attachments, m.created_at, c.title AS chat_title FROM messages m JOIN chats c ON c.id = m.chat_id
         WHERE m.attachments LIKE ? ESCAPE '\\' ORDER BY m.created_at DESC LIMIT 40`,
      )
      .all(pattern) as unknown as (Pick<Message, 'id' | 'chat_id' | 'bot_id' | 'author' | 'attachments' | 'created_at'> & { chat_title: string })[]
  )
    .flatMap((m) => {
      try {
        return (JSON.parse(m.attachments ?? '[]') as Attachment[])
          .filter((a) => a.name.toLowerCase().includes(q.toLowerCase()))
          .map((a) => ({ id: a.id, name: a.name, size: a.size, mime: a.mime, messageId: m.id, chatId: m.chat_id, chatTitle: m.chat_title, fromBot: m.author === 'bot', createdAt: m.created_at }))
      } catch {
        return []
      }
    })
    .slice(0, LIMIT)

  const routines = (
    db
      .prepare(
        `SELECT r.*, b.name AS bot_name FROM routines r JOIN bots b ON b.id = r.bot_id
         WHERE r.name LIKE ? ESCAPE '\\' OR r.prompt LIKE ? ESCAPE '\\' ORDER BY r.name COLLATE NOCASE LIMIT ?`,
      )
      .all(pattern, pattern, LIMIT) as unknown as (Routine & { bot_name: string })[]
  ).map((r) => ({ id: r.id, name: r.name, botId: r.bot_id, botName: r.bot_name, scheduleText: describeSchedule(parseSchedule(r)), enabled: !!r.enabled }))

  const skills = (
    db
      .prepare(`SELECT * FROM skills WHERE name LIKE ? ESCAPE '\\' OR slug LIKE ? ESCAPE '\\' OR description LIKE ? ESCAPE '\\' OR instructions LIKE ? ESCAPE '\\' ORDER BY name COLLATE NOCASE LIMIT ?`)
      .all(pattern, pattern, pattern, pattern, LIMIT) as unknown as Skill[]
  ).map((s) => ({ id: s.id, name: s.name, slug: s.slug, description: s.description }))
  const lower = q.toLowerCase()
  for (const s of allSkills().filter((s) => s.app && `${s.name} ${s.slug} ${s.description}`.toLowerCase().includes(lower)).slice(0, LIMIT)) {
    skills.push({ id: s.id, name: s.name, slug: s.slug, description: s.description })
  }

  return { messages, files, routines, skills }
}
