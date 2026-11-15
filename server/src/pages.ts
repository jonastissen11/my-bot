import { randomUUID } from 'node:crypto'
import { db } from './db.js'

// Seiten (wie „Pages“ bei Grok Bot): Ein Bot baut einen Bericht, ein Memo oder ein Dashboard als eigene Seite in der App
// (Markdown mit Tabellen). Speichert er wieder unter demselben Titel, wird die Seite aktualisiert; so hält eine Routine
// z. B. eine „Wochenübersicht“ jeden Montag aktuell. Du kannst Seiten lesen, bearbeiten und löschen (Reiter „Bibliothek“).

db.exec(`
CREATE TABLE IF NOT EXISTS pages (
  id TEXT PRIMARY KEY,
  bot_id TEXT REFERENCES bots(id) ON DELETE SET NULL,
  title TEXT NOT NULL,
  content TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  updated_by TEXT NOT NULL DEFAULT 'bot'
);
CREATE INDEX IF NOT EXISTS pages_bot ON pages(bot_id, updated_at);
`)

export interface Page {
  id: string
  bot_id: string | null
  title: string
  content: string
  created_at: number
  updated_at: number
  /** 'bot' oder 'user' (zuletzt von dir bearbeitet) */
  updated_by: string
}

/** Link unter der Antwort, mit der ein Bot eine Seite gespeichert hat. */
export interface PageLink {
  id: string
  title: string
  created: boolean
}

export const MAX_PAGE = 100_000
const MAX_TITLE = 80

const cleanTitle = (t: string) => t.replace(/\s+/g, ' ').trim().slice(0, MAX_TITLE)

/** Speichert die Seite eines Bots; gibt es von ihm schon eine mit dem Titel (ohne Groß/klein), wird sie ersetzt. */
export function savePageFromBot(botId: string, title: string, content: string): { page: Page; created: boolean } {
  const t = cleanTitle(title)
  if (!t) throw new Error('Titel fehlt')
  if (!content.trim()) throw new Error('Inhalt fehlt')
  if (content.length > MAX_PAGE) throw new Error('Die Seite ist zu lang')
  const now = Date.now()
  const old = db.prepare('SELECT * FROM pages WHERE bot_id = ? AND lower(title) = lower(?)').get(botId, t) as Page | undefined
  if (old) {
    db.prepare("UPDATE pages SET title = ?, content = ?, updated_at = ?, updated_by = 'bot' WHERE id = ?").run(t, content, now, old.id)
    return { page: getPage(old.id)!, created: false }
  }
  const id = randomUUID()
  db.prepare("INSERT INTO pages (id, bot_id, title, content, created_at, updated_at, updated_by) VALUES (?,?,?,?,?,?,'bot')").run(id, botId, t, content, now, now)
  return { page: getPage(id)!, created: true }
}

export const getPage = (id: string) => db.prepare('SELECT * FROM pages WHERE id = ?').get(id) as Page | undefined

/** Seiten eines Bots (oder alle), zuletzt geänderte zuerst; ohne Inhalt. */
export const listPages = (botId?: string) =>
  (botId
    ? db.prepare('SELECT id, bot_id, title, created_at, updated_at, updated_by, length(content) AS size FROM pages WHERE bot_id = ? ORDER BY updated_at DESC').all(botId)
    : db.prepare('SELECT id, bot_id, title, created_at, updated_at, updated_by, length(content) AS size FROM pages ORDER BY updated_at DESC').all()) as unknown as (Omit<Page, 'content'> & { size: number })[]

/** Du bearbeitest eine Seite in der App. */
export function updatePage(id: string, patch: { title?: string; content?: string }): Page | null {
  const page = getPage(id)
  if (!page) return null
  const title = patch.title !== undefined ? cleanTitle(patch.title) : page.title
  const content = patch.content ?? page.content
  if (!title) throw new Error('Titel fehlt')
  if (content.length > MAX_PAGE) throw new Error('Die Seite ist zu lang')
  db.prepare("UPDATE pages SET title = ?, content = ?, updated_at = ?, updated_by = 'user' WHERE id = ?").run(title, content, Date.now(), id)
  return getPage(id)!
}

export const deletePage = (id: string) => void db.prepare('DELETE FROM pages WHERE id = ?').run(id)

/** Für den Prompt: die eigenen Seiten des Bots, damit er sie mit demselben Titel aktualisieren kann. */
export function pageList(botId: string, userName: string): string {
  const list = listPages(botId).slice(0, 30)
  if (!list.length) return ''
  return `Deine Seiten (mit seite_speichern unter demselben Titel aktualisieren; mit seite_lesen den aktuellen Inhalt holen):\n${list.map((p) => `- ${p.title}${p.updated_by === 'user' ? ` (zuletzt von ${userName} bearbeitet)` : ''}`).join('\n')}\n\n`
}

/** Inhalt einer eigenen Seite für das Werkzeug seite_lesen (Titel → Inhalt). */
export function pageContents(botId: string): Record<string, string> {
  // Die Inhalte reisen in der Umgebung des Werkzeug-Servers mit: deshalb gekürzt (je 8000, zusammen höchstens 40 000 Zeichen)
  const out: Record<string, string> = {}
  let total = 0
  for (const p of db.prepare('SELECT title, content FROM pages WHERE bot_id = ? ORDER BY updated_at DESC LIMIT 20').all(botId) as { title: string; content: string }[]) {
    const text = p.content.length > 8000 ? `${p.content.slice(0, 8000)}\n\n(… gekürzt)` : p.content
    if (total + text.length > 40_000) break
    total += text.length
    out[p.title] = text
  }
  return out
}
