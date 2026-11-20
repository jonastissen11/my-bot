import { db } from './db.js'
import { listPages } from './pages.js'
import { getSetting, setSetting } from './settings.js'
import type { Attachment } from './uploads.js'

// Startseite „Heute“ und „Wartet auf dich“ unter Aufgaben: was auf dich wartet (Freigaben, Fragen, Anmeldungen und
// Rückfragen im Text, z. B. aus Routinen), welche Routinen heute laufen und was fertig geworden ist (Seiten, Dateien der Bots).
// Nur Daten; die App ordnet und zeigt sie.

export interface TodayWaiting {
  /** reply: Rückfrage im normalen Text („Soll ich …?“), auf die du noch nicht geantwortet hast */
  kind: 'approval' | 'question' | 'login' | 'reply'
  messageId: string
  chatId: string
  botId: string | null
  text: string
  at: number
  /** Ganze Nachricht des Bots (gekürzt), damit du sie unter Aufgaben lesen und beantworten kannst */
  content: string
  /** Name der Routine, aus der die Nachricht kam */
  routine?: string
  /** Karte als JSON wie in der Nachricht (approval, question oder login) */
  card?: string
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
/** Rückfragen im Text gelten nur ein paar Tage; danach hat sich die Sache meist erledigt. */
const REPLY_MS = 3 * 24 * 60 * 60 * 1000
const CONTENT_MAX = 6000

/** Nachrichten, die du unter Aufgaben mit „Erledigt“ weggelegt hast (nur Rückfragen im Text). */
const DONE_KEY = 'tasksDone'
const doneIds = (): string[] => parse<string[]>(getSetting(DONE_KEY) ?? null) ?? []
export function markDone(messageId: string): void {
  const list = doneIds().filter((id) => id !== messageId)
  setSetting(DONE_KEY, JSON.stringify([...list, messageId].slice(-200)))
}

/**
 * Die Rückfrage am Ende einer Bot-Antwort („Soll ich dir einen Entwurf schreiben?“), sonst null.
 * Nur der Schluss zählt (letzte 400 Zeichen ohne Links und Code), damit Fragen mitten im Text nicht als offen gelten.
 */
export function trailingQuestion(content: string): string | null {
  const clean = content
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/`[^`]*`/g, ' ')
    .replace(/https?:\/\/\S+/g, ' ')
    .trim()
  const tail = clean.slice(-400)
  if (!tail.includes('?')) return null
  // Letzter Satz mit Fragezeichen, ohne Aufzählungszeichen und Fettdruck
  const sentences = tail
    .replace(/\*\*/g, '')
    .split(/(?<=[.!?:])\s+|\n+/)
    .map((x) => x.replace(/^[-*•>\d.)\s]+/, '').trim())
  const q = [...sentences].reverse().find((x) => x.endsWith('?') && x.length > 3)
  return q ? (q.length > 160 ? `${q.slice(0, 157)}…` : q) : null
}

/** Unter dieser Länge (Zeichen) ist eine Antwort im direkten Gespräch Smalltalk oder eine kurze Rückfrage: bleibt im Chat. */
const CHAT_MIN = 400
/** Floskeln, die nie eine Aufgabe sind („Was kann ich für dich tun?“, „Kann ich sonst noch helfen?“, „Und bei dir?“). */
const SMALLTALK = /was kann ich (denn )?(für dich|dir) |was (darf|soll) ich (für dich )?tun|kann ich (dir )?(sonst |noch |sonst noch )+(etwas|was|irgendwie|bei)|sonst noch (etwas|was|fragen|wünsche)|noch (weitere )?fragen\?|wie kann ich (dir )?helfen|helfen kann|wie geht'?s|wie geht es dir|und bei dir|alles klar bei dir/i

/**
 * Wird aus einer Rückfrage im Text eine Aufgabe? Floskeln nie. Im direkten Gespräch (du hast geschrieben) nur am Ende
 * einer längeren Antwort (echter Auftrag), sonst bleibt sie im Chat. Aus Routinen und von anderen Bots immer, weil du dort
 * nicht mitliest.
 */
export function isTask(question: string, content: string, fromYou: boolean): boolean {
  if (SMALLTALK.test(question)) return false
  return !fromYou || content.trim().length >= CHAT_MIN
}

/** Absender von Nachrichten mit author 'user', die nicht von dir stammen (Routinen, andere Bots, Automatik) */
const NOT_YOU = ['routine:%', 'from-bot:%', 'task:%', 'auto:%', 'demo:%', 'lookup:%']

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
      `SELECT id, chat_id, bot_id, content, approval, question, login, created_at FROM messages
       WHERE created_at > ? AND (approval LIKE '%"status":"pending"%' OR question LIKE '%"status":"open"%' OR login LIKE '%"status":"open"%')
       ORDER BY created_at DESC LIMIT 50`,
    )
    .all(since) as { id: string; chat_id: string; bot_id: string | null; content: string; approval: string | null; question: string | null; login: string | null; created_at: number }[]
  const routineOf = db.prepare(
    "SELECT source FROM messages WHERE chat_id = ? AND author = 'user' AND created_at <= ? ORDER BY created_at DESC LIMIT 1",
  )
  const sourceOf = (chatId: string, at: number) => (routineOf.get(chatId, at) as { source: string | null } | undefined)?.source ?? null
  const routine = (chatId: string, at: number) => {
    const source = sourceOf(chatId, at)
    return source?.startsWith('routine:') ? source.slice(8) : undefined
  }
  /** Kam der Auftrag zu dieser Antwort von dir (direkt, als Antwort auf eine Karte, nach einer Anmeldung)? */
  const fromYou = (chatId: string, at: number) => {
    const source = sourceOf(chatId, at)
    return !source || !NOT_YOU.some((p) => source.startsWith(p.slice(0, -1)))
  }
  for (const r of rows) {
    const base = { messageId: r.id, chatId: r.chat_id, botId: r.bot_id, at: r.created_at, content: r.content.slice(0, CONTENT_MAX), routine: routine(r.chat_id, r.created_at) }
    const approval = parse<{ text: string; status: string }>(r.approval)
    const question = parse<{ text: string; status: string }>(r.question)
    const login = parse<{ service: string; status: string }>(r.login)
    if (approval?.status === 'pending') waiting.push({ ...base, kind: 'approval', text: approval.text, card: r.approval! })
    else if (question?.status === 'open') waiting.push({ ...base, kind: 'question', text: question.text, card: r.question! })
    else if (login?.status === 'open') waiting.push({ ...base, kind: 'login', text: login.service, card: r.login! })
  }

  // Rückfragen im Text: Bot-Antworten mit einer Frage am Schluss, nach denen du in dem Chat nichts mehr geschrieben hast
  const done = new Set(doneIds())
  const notYou = NOT_YOU.map(() => 'u.source NOT LIKE ?').join(' AND ')
  const replies = db
    .prepare(
      `SELECT m.id, m.chat_id, m.bot_id, m.content, m.created_at FROM messages m
       WHERE m.author = 'bot' AND m.source IS NULL AND m.created_at > ? AND m.approval IS NULL AND m.question IS NULL AND m.login IS NULL
         AND NOT EXISTS (SELECT 1 FROM messages u WHERE u.chat_id = m.chat_id AND u.author = 'user' AND u.created_at > m.created_at
                         AND (u.source IS NULL OR (${notYou})))
       ORDER BY m.created_at DESC LIMIT 20`,
    )
    .all(now - REPLY_MS, ...NOT_YOU) as { id: string; chat_id: string; bot_id: string | null; content: string; created_at: number }[]
  for (const r of replies) {
    const text = !done.has(r.id) && trailingQuestion(r.content)
    if (text && isTask(text, r.content, fromYou(r.chat_id, r.created_at))) waiting.push({ messageId: r.id, chatId: r.chat_id, botId: r.bot_id, at: r.created_at, kind: 'reply', text, content: r.content.slice(0, CONTENT_MAX), routine: routine(r.chat_id, r.created_at) })
  }
  waiting.sort((a, b) => b.at - a.at)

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
