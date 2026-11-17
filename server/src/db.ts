import { DatabaseSync } from 'node:sqlite'
import { existsSync, mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { isNothing } from './nothing.js'

/** Datenordner; für Tests per MYBOT_DATA_DIR umleitbar. */
export const DATA_DIR = process.env.MYBOT_DATA_DIR || join(import.meta.dirname, '..', '..', 'data')
mkdirSync(DATA_DIR, { recursive: true })

export const db = new DatabaseSync(join(DATA_DIR, 'mybot.db'))
db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;')
db.exec(`
CREATE TABLE IF NOT EXISTS bots (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT '',
  instructions TEXT NOT NULL DEFAULT '',
  provider TEXT NOT NULL,
  model TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS chats (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS chat_bots (
  chat_id TEXT NOT NULL REFERENCES chats(id) ON DELETE CASCADE,
  bot_id TEXT NOT NULL REFERENCES bots(id) ON DELETE CASCADE,
  PRIMARY KEY (chat_id, bot_id)
);
CREATE TABLE IF NOT EXISTS messages (
  id TEXT PRIMARY KEY,
  chat_id TEXT NOT NULL REFERENCES chats(id) ON DELETE CASCADE,
  author TEXT NOT NULL,            -- 'user' oder 'bot'
  bot_id TEXT REFERENCES bots(id) ON DELETE SET NULL,
  content TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS messages_chat ON messages(chat_id, created_at);
CREATE TABLE IF NOT EXISTS routines (
  id TEXT PRIMARY KEY,
  bot_id TEXT NOT NULL REFERENCES bots(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  prompt TEXT NOT NULL,
  schedule TEXT NOT NULL,          -- JSON, siehe schedule.ts
  enabled INTEGER NOT NULL DEFAULT 1,
  next_run_at INTEGER,
  last_run_at INTEGER,
  last_status TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS sections (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  position INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS skills (  -- private Skills, siehe skills.ts
  id TEXT PRIMARY KEY,
  slug TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  instructions TEXT NOT NULL,
  created_by TEXT,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
`)

function addColumn(table: string, column: string, ddl: string): void {
  const cols = db.prepare(`PRAGMA table_info(${table})`).all() as { name: string }[]
  if (!cols.some((c) => c.name === column)) db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${ddl}`)
}
addColumn('bots', 'color', "TEXT NOT NULL DEFAULT ''")
addColumn('bots', 'shape', "TEXT NOT NULL DEFAULT ''") // Form des Avatars (leer = aus der ID)
addColumn('bots', 'avatar', "TEXT NOT NULL DEFAULT ''") // Stand des eigenen Profilbilds (leer = keine Figur ersetzt, siehe profile.ts)
addColumn('bots', 'screen_slot', 'INTEGER') // Nummer des eigenen Bildschirms im Arbeitsrechner
addColumn('chats', 'kind', "TEXT NOT NULL DEFAULT 'group'") // 'dm' = der eine Chat eines Bots, 'group' = Gruppenchat
addColumn('chats', 'pinned', 'INTEGER NOT NULL DEFAULT 0')
addColumn('chats', 'pinned_at', 'INTEGER NOT NULL DEFAULT 0')
addColumn('chats', 'hidden', 'INTEGER NOT NULL DEFAULT 0')
addColumn('chats', 'unread', 'INTEGER NOT NULL DEFAULT 0')
addColumn('chats', 'section_id', 'TEXT')
addColumn('messages', 'source', 'TEXT') // z. B. 'routine:Morgenbriefing' für automatisch gesendete Nachrichten
addColumn('messages', 'approval', 'TEXT') // JSON {text, status} einer Freigabe-Anfrage
addColumn('messages', 'attachments', 'TEXT') // JSON-Liste angehängter Dateien (siehe uploads.ts)
addColumn('messages', 'steps', 'TEXT') // JSON-Liste der Arbeitsschritte (Befehle, Dateiänderungen …)
addColumn('messages', 'question', 'TEXT') // JSON-Rückfrage eines Bots mit Antwortknöpfen (siehe questions.ts)
addColumn('messages', 'reactions', 'TEXT') // JSON-Liste der Emoji-Reaktionen des Nutzers
addColumn('messages', 'reply_to', 'TEXT') // Nachricht, auf die der Nutzer antwortet
addColumn('messages', 'login', 'TEXT') // JSON-Anmeldeanfrage eines Bots (sicheres Formular, siehe logins.ts)
addColumn('chats', 'read_at', 'INTEGER NOT NULL DEFAULT 0') // zuletzt gelesen (für den „NEU“-Trenner)
addColumn('messages', 'late', 'TEXT') // JSON {scheduledAt, reason}: die Routine lief später als geplant (siehe scheduler.ts)
addColumn('routines', 'last_late', "TEXT NOT NULL DEFAULT ''") // JSON {scheduledAt, reason} des letzten Laufs, wenn er verspätet war
addColumn('messages', 'page', 'TEXT') // JSON {id, title, created} einer Seite, die der Bot gebaut hat (siehe pages.ts)
addColumn('messages', 'skill', 'TEXT') // JSON {id, name, slug, created} eines Skills, den der Bot gespeichert hat

// Früher gab es Claude-Aliasse („sonnet“ = immer die neueste). Jetzt feste Versionen, damit klar ist, welches Modell arbeitet.
db.exec(`
UPDATE bots SET model = 'claude-sonnet-5-5' WHERE provider = 'claude' AND model IN ('sonnet', '');
UPDATE bots SET model = 'claude-opus-5-5' WHERE provider = 'claude' AND model = 'opus';
UPDATE bots SET model = 'claude-haiku-4-5' WHERE provider = 'claude' AND model = 'haiku';
`)

// ---------- Nummerierte Datenbank-Schritte ----------
// Neue Spalten oben (addColumn) sind harmlos und dürfen bleiben. Größere Umbauten (Daten umschreiben, Tabellen ersetzen)
// kommen ab jetzt als nummerierter Schritt hierher: Jeder läuft genau einmal (Stand in PRAGMA user_version), in einer
// Transaktion, und vorher legt My Bot eine Kopie der Datenbank an (data/db-backups/vor-schritt-N.db).

export interface Migration {
  /** Fortlaufende Nummer ab 1, nie ändern oder wiederverwenden */
  version: number
  /** Kurz, was der Schritt tut (fürs Protokoll) */
  name: string
  run: (database: DatabaseSync) => void
}

export const MIGRATIONS: Migration[] = [
  {
    version: 1,
    name: 'Index für Nachrichten mit Herkunft (Suche, Heute, Verlauf)',
    run: (d) => d.exec('CREATE INDEX IF NOT EXISTS messages_source ON messages(source) WHERE source IS NOT NULL'),
  },
  {
    version: 2,
    name: 'Alte „[nichts]“-Antworten und ihre Zeile „Routine …“ entfernen',
    run: removeNothingReplies,
  },
]

/** Löscht „[nichts]“-Antworten (ohne Karte oder Datei) und Routinen-Zeilen, nach denen keine Antwort mehr übrig ist. */
export function removeNothingReplies(d: DatabaseSync): void {
  const candidates = d
    .prepare(
      "SELECT id, content FROM messages WHERE author = 'bot' AND content LIKE '%nichts%' AND attachments IS NULL AND approval IS NULL AND question IS NULL AND login IS NULL AND page IS NULL AND skill IS NULL",
    )
    .all() as { id: string; content: string }[]
  const del = d.prepare('DELETE FROM messages WHERE id = ?')
  for (const m of candidates) if (isNothing(m.content)) del.run(m.id)
  // Routinen-Zeile ohne Antwort bis zur nächsten eigenen Nachricht (Zwischenschritte wie Nachschlagen zählen nicht)
  const routines = d.prepare("SELECT id, chat_id, rowid AS r FROM messages WHERE author = 'user' AND source LIKE 'routine:%'").all() as { id: string; chat_id: string; r: number }[]
  const nextStart = d.prepare(
    "SELECT MIN(rowid) AS n FROM messages WHERE chat_id = ? AND rowid > ? AND author = 'user' AND (source IS NULL OR source NOT GLOB '[a-z]*:*' OR source LIKE 'routine:%')",
  )
  const replies = d.prepare("SELECT COUNT(*) AS c FROM messages WHERE chat_id = ? AND author = 'bot' AND rowid > ? AND rowid < ?")
  for (const r of routines) {
    const end = (nextStart.get(r.chat_id, r.r) as { n: number | null }).n ?? Number.MAX_SAFE_INTEGER
    if ((replies.get(r.chat_id, r.r, end) as { c: number }).c === 0) del.run(r.id)
  }
}

export const schemaVersion = (database: DatabaseSync = db): number => (database.prepare('PRAGMA user_version').get() as { user_version: number }).user_version

/** Führt alle noch fehlenden Schritte aus; gibt die ausgeführten Nummern zurück. backupDir leer = keine Kopie (Tests). */
export function migrate(database: DatabaseSync = db, steps: Migration[] = MIGRATIONS, backupDir: string | null = join(DATA_DIR, 'db-backups')): number[] {
  const done: number[] = []
  for (const step of [...steps].sort((a, b) => a.version - b.version)) {
    if (step.version <= schemaVersion(database)) continue
    if (backupDir) {
      mkdirSync(backupDir, { recursive: true })
      const file = join(backupDir, `vor-schritt-${step.version}.db`)
      // Eine neue, leere Datenbank braucht keine Kopie
      let empty = true
      try {
        empty = !database.prepare('SELECT 1 FROM messages LIMIT 1').get()
      } catch {
        // andere Datenbank ohne Nachrichten (Tests)
      }
      if (!empty && !existsSync(file)) database.exec(`VACUUM INTO '${file.replace(/'/g, "''")}'`)
    }
    database.exec('BEGIN')
    try {
      step.run(database)
      database.exec(`PRAGMA user_version = ${step.version}`)
      database.exec('COMMIT')
    } catch (e) {
      database.exec('ROLLBACK')
      throw new Error(`Datenbank-Schritt ${step.version} („${step.name}“) fehlgeschlagen: ${e instanceof Error ? e.message : e}`)
    }
    done.push(step.version)
  }
  return done
}

migrate()

export interface Bot {
  id: string
  name: string
  role: string
  instructions: string
  provider: string
  model: string
  color: string
  shape: string
  /** Stand des eigenen Profilbilds; leer = Figur */
  avatar: string
  created_at: number
}
export interface Chat {
  id: string
  title: string
  kind: 'dm' | 'group'
  pinned: number
  pinned_at: number
  hidden: number
  unread: number
  section_id: string | null
  created_at: number
}
export interface Routine {
  id: string
  bot_id: string
  name: string
  prompt: string
  schedule: string
  enabled: number
  next_run_at: number | null
  last_run_at: number | null
  last_status: string
  last_late?: string
  created_at: number
}
export interface Section {
  id: string
  name: string
  position: number
}
export interface Message {
  id: string
  chat_id: string
  author: 'user' | 'bot'
  bot_id: string | null
  content: string
  steps: string | null
  attachments: string | null
  source: string | null
  approval: string | null
  question?: string | null
  reactions?: string | null
  reply_to?: string | null
  login?: string | null
  skill?: string | null
  page?: string | null
  late?: string | null
  created_at: number
}
