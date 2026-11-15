import { db } from './db.js'
import { listPages } from './pages.js'
import type { Attachment } from './uploads.js'

// Startseite „Heute“: was auf dich wartet (Freigaben, Fragen, Anmeldungen), welche Routinen heute laufen
// und was fertig geworden ist (Seiten, Dateien der Bots). Nur Daten; die App ordnet und zeigt sie.

export interface TodayWaiting {
  kind: 'approval' | 'question' | 'login'
  messageId: string
  chatId: string
  botId: string | null
  text: string
  at: number
}

export interface TodayRoutine {
  id: string
  botId: string
  name: string
  /** Nächster Lauf heute (oder null, wenn heute nichts mehr kommt) */
  next: number | null
  /** Letzter Lauf heute (oder null) */
  last: number | null
  status: string
}

export interface TodayFile {
  messageId: string
  chatId: string
  botId: string | null
  file: Attachment
  at: number
}

/** Hinweis von My Bot selbst (Backup, Platte, Gedächtnis), oben unter „Heute“. */
export interface TodayNotice {
  id: string
  text: string
  /** cleanup: Bot bittet ums Aufräumen seines Gedächtnisses; settings: Einstellungen öffnen */
  action?: { kind: 'cleanup'; label: string; botId: string } | { kind: 'settings'; label: string }
}

export interface Today {
  notices?: TodayNotice[]
  waiting: TodayWaiting[]
  routines: TodayRoutine[]
  pages: { id: string; title: string; botId: string | null; updatedAt: number; updatedBy: string }[]
  files: TodayFile[]
}

const RECENT_MS = 14 * 24 * 60 * 60 * 1000

const parse = <T>(json: string | null): T | null => {
  try {
    return json ? (JSON.parse(json) as T) : null
  } catch {
    return null
  }
}

/** `start`/`end`: heutiger Tag in der Zeitzone des Geräts (ms). */
export function today(start: number, end: number, now = Date.now()): Today {
  const since = now - RECENT_MS
  const waiting: TodayWaiting[] = []
  const rows = db
    .prepare(
      `SELECT id, chat_id, bot_id, approval, question, login, created_at FROM messages
       WHERE created_at > ? AND (approval LIKE '%"status":"pending"%' OR question LIKE '%"status":"open"%' OR login LIKE '%"status":"open"%')
       ORDER BY created_at DESC LIMIT 50`,
    )
    .all(since) as { id: string; chat_id: string; bot_id: string | null; approval: string | null; question: string | null; login: string | null; created_at: number }[]
  for (const r of rows) {
    const base = { messageId: r.id, chatId: r.chat_id, botId: r.bot_id, at: r.created_at }
    const approval = parse<{ text: string; status: string }>(r.approval)
    const question = parse<{ text: string; status: string }>(r.question)
    const login = parse<{ service: string; status: string }>(r.login)
    if (approval?.status === 'pending') waiting.push({ ...base, kind: 'approval', text: approval.text })
    else if (question?.status === 'open') waiting.push({ ...base, kind: 'question', text: question.text })
    else if (login?.status === 'open') waiting.push({ ...base, kind: 'login', text: login.service })
  }

  const routines = (db
    .prepare(
      `SELECT id, bot_id, name, next_run_at, last_run_at, last_status FROM routines
       WHERE enabled = 1 AND ((next_run_at >= ? AND next_run_at < ?) OR (last_run_at >= ? AND last_run_at < ?))
       ORDER BY COALESCE(last_run_at, next_run_at)`,
    )
    .all(start, end, start, end) as { id: string; bot_id: string; name: string; next_run_at: number | null; last_run_at: number | null; last_status: string }[])
    .map((r) => ({
      id: r.id,
      botId: r.bot_id,
      name: r.name,
      next: r.next_run_at && r.next_run_at >= start && r.next_run_at < end ? r.next_run_at : null,
      last: r.last_run_at && r.last_run_at >= start && r.last_run_at < end ? r.last_run_at : null,
      status: r.last_status,
    }))

  // Fertig geworden: Seiten und Dateien der Bots seit gestern früh
  const recent = start - 24 * 60 * 60 * 1000
  const pages = listPages()
    .filter((p) => p.updated_at >= recent)
    .slice(0, 8)
    .map((p) => ({ id: p.id, title: p.title, botId: p.bot_id, updatedAt: p.updated_at, updatedBy: p.updated_by }))
  const files: TodayFile[] = []
  for (const m of db
    .prepare("SELECT id, chat_id, bot_id, attachments, created_at FROM messages WHERE author = 'bot' AND attachments IS NOT NULL AND created_at >= ? ORDER BY created_at DESC LIMIT 20")
    .all(recent) as { id: string; chat_id: string; bot_id: string | null; attachments: string; created_at: number }[]) {
    for (const file of parse<Attachment[]>(m.attachments) ?? []) {
      if (files.length < 8) files.push({ messageId: m.id, chatId: m.chat_id, botId: m.bot_id, file, at: m.created_at })
    }
  }
  return { waiting, routines, pages, files }
}
