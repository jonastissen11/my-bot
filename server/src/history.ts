import { db, type Message } from './db.js'
import { plainText } from './search.js'

// Bots finden alte Gespräche (wie bei Grok Bot): Werkzeug verlauf_durchsuchen. Gesucht wird in allen Chats, in denen der Bot
// Mitglied ist (eigener Chat und Gruppen), auch Wochen zurück. Die Treffer bekommt der Bot als Nachricht von My Bot.

const MAX_HITS = 12
const SNIPPET = 320

export interface HistoryQuery {
  suche: string
  /** Zeitraum als Datum „2026-07-01“ (beide optional) */
  von?: string
  bis?: string
}

/** Für LIKE: %, _ und \ wörtlich nehmen. */
const like = (q: string) => `%${q.replace(/[\\%_]/g, (c) => `\\${c}`)}%`

const dayStart = (d?: string) => {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(d?.trim() ?? '')
  return m ? new Date(+m[1], +m[2] - 1, +m[3]).getTime() : null
}

/** Suchwörter: ohne Füllwörter, höchstens sechs. */
export function searchWords(q: string): string[] {
  const stop = new Set(['der', 'die', 'das', 'und', 'oder', 'ein', 'eine', 'zum', 'zur', 'von', 'mit', 'was', 'wir', 'hatten', 'über', 'für', 'den', 'dem', 'des', 'ist', 'im', 'in', 'am', 'an', 'zu', 'wie'])
  return [...new Set(q.toLowerCase().split(/[\s,.;:!?"„“()]+/).filter((w) => w.length >= 2 && !stop.has(w)))].slice(0, 6)
}

/** Ausschnitt um das erste gefundene Wort. */
function cutAround(text: string, words: string[]): string {
  const flat = plainText(text)
  if (flat.length <= SNIPPET) return flat
  const lower = flat.toLowerCase()
  const i = Math.min(...words.map((w) => lower.indexOf(w)).filter((x) => x >= 0), flat.length)
  const start = i >= flat.length ? 0 : Math.max(0, i - 100)
  return `${start > 0 ? '…' : ''}${flat.slice(start, start + SNIPPET).trim()}${start + SNIPPET < flat.length ? '…' : ''}`
}

interface Row extends Message {
  chat_title: string
  chat_kind: string
  bot_name: string | null
}

/** Treffer im Verlauf des Bots, neueste zuerst. Passen nicht alle Wörter, zählen die mit den meisten Treffern. */
export function searchHistory(botId: string, query: HistoryQuery, opts: { exceptChatId?: string; since?: number } = {}): { hits: Row[]; words: string[] } {
  const words = searchWords(query.suche)
  if (!words.length) return { hits: [], words }
  const from = dayStart(query.von)
  const to = dayStart(query.bis)
  const where = [
    'm.chat_id IN (SELECT chat_id FROM chat_bots WHERE bot_id = ?)',
    "m.content != ''",
    "ifnull(m.source, '') NOT IN ('error')",
    "ifnull(m.source, '') NOT LIKE 'auto:%'",
    "ifnull(m.source, '') NOT LIKE 'lookup:%'",
    "ifnull(m.source, '') NOT LIKE 'login:%'",
  ]
  const params: (string | number)[] = [botId]
  if (from !== null) {
    where.push('m.created_at >= ?')
    params.push(from)
  }
  if (to !== null) {
    where.push('m.created_at < ?')
    params.push(to + 86_400_000)
  }
  // Was gerade im aktuellen Chat steht, kennt der Bot schon
  if (opts.exceptChatId && opts.since !== undefined) {
    where.push('NOT (m.chat_id = ? AND m.created_at >= ?)')
    params.push(opts.exceptChatId, opts.since)
  }
  const select = (cond: string, extra: string[]) =>
    db
      .prepare(
        `SELECT m.*, c.title AS chat_title, c.kind AS chat_kind, b.name AS bot_name FROM messages m
         JOIN chats c ON c.id = m.chat_id LEFT JOIN bots b ON b.id = m.bot_id
         WHERE ${[...where, cond].join(' AND ')} ORDER BY m.created_at DESC LIMIT 300`,
      )
      .all(...params, ...extra) as unknown as Row[]
  const conds = words.map(() => "lower(m.content) LIKE ? ESCAPE '\\'")
  const patterns = words.map(like)
  let hits = select(`(${conds.join(' AND ')})`, patterns)
  if (!hits.length && words.length > 1) {
    const score = (m: Row) => words.filter((w) => m.content.toLowerCase().includes(w)).length
    hits = select(`(${conds.join(' OR ')})`, patterns)
      .map((m) => ({ m, s: score(m) }))
      .sort((a, b) => b.s - a.s || b.m.created_at - a.m.created_at)
      .map((x) => x.m)
  }
  return { hits: hits.slice(0, MAX_HITS), words }
}

/** Ab wann der Bot einen Chat ohnehin vor sich hat (die letzten 20 Nachrichten): die nicht noch einmal als Treffer liefern. */
export function recentSince(chatId: string): number {
  const row = db.prepare('SELECT created_at FROM messages WHERE chat_id = ? ORDER BY created_at DESC, rowid DESC LIMIT 1 OFFSET 19').get(chatId) as { created_at: number } | undefined
  return row?.created_at ?? 0
}

/** So bekommt der Bot die Treffer (als Nachricht von My Bot). Mit `chatId` ohne das, was dort gerade ohnehin im Verlauf steht. */
export function historyReport(botId: string, query: HistoryQuery, userName: string, chatId?: string): string {
  const { hits, words } = searchHistory(botId, query, chatId ? { exceptChatId: chatId, since: recentSince(chatId) } : {})
  const range = query.von || query.bis ? ` (Zeitraum ${query.von || 'Anfang'} bis ${query.bis || 'heute'})` : ''
  if (!hits.length) return `Suche im Verlauf nach „${query.suche}“${range}: nichts gefunden. Sag Jonas das ehrlich oder frag nach, statt zu raten.`
  const lines = hits.map((m) => {
    const when = new Date(m.created_at).toLocaleString('de-DE', { weekday: 'short', day: 'numeric', month: 'numeric', year: 'numeric', hour: '2-digit', minute: '2-digit' })
    const who = m.author === 'user' ? userName : (m.bot_name ?? 'Bot')
    const where = m.chat_kind === 'dm' ? '' : ` in „${m.chat_title}“`
    return `- ${when}${where}, ${who}: ${cutAround(m.content, words)}`
  })
  return `Suche im Verlauf nach „${query.suche}“${range}, ${hits.length} Treffer (neueste zuerst):\n${lines.join('\n')}\n\nBeantworte damit jetzt die Frage. Nenne das Datum, wenn es hilft.`
}
