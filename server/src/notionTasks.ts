// „Aufgaben“ aus Notion: Die Seite „Aufgaben“ in der App zeigt die offenen Tickets einer Notion-Datenbank
// (z. B. Jonas' Ticketsystem „Zentrale → Aufgaben“). Gelesen wird über die verbundene Notion-App (MCP, mcp.notion.com),
// nur lesend. Welche Datenbank, steht unter Einstellungen → Aufgaben aus Notion (Link zur Seite oder Datenbank).
// Notion begrenzt SQL- und Zeilen-Abfragen pro Arbeitsbereich und Stunde; deshalb über eine Ansicht der Datenbank,
// selten und mit gemerktem Stand.

import { appToken, CATALOG } from './apps/store.js'
import { callMcpTool } from './apps/tools.js'
import { getSetting, setSetting } from './settings.js'

export interface NotionTask {
  id: string
  /** „TK-26“, wenn die Datenbank eine Ticketnummer hat */
  number: string
  title: string
  status: string
  priority: string
  area: string
  owner: string
  /** Fälligkeit als Datum (JJJJ-MM-TT), leer = keine */
  due: string
  next: string
  url: string
  updated: string
}

export interface NotionTasksView {
  /** Datenbank eingestellt */
  configured: boolean
  /** Notion in „Apps verbinden“ verbunden */
  connected: boolean
  name: string
  link: string
  tasks: NotionTask[]
  error?: string
}

const KEY_SOURCE = 'notionTasksSource'
const KEY_LINK = 'notionTasksLink'
const KEY_NAME = 'notionTasksName'
/** Diese Status gelten als erledigt und erscheinen nicht unter „Aufgaben“ */
const DONE = /^(erledigt|done|fertig|abgeschlossen|archiviert)$/i

const notionUrl = () => CATALOG.find((a) => a.id === 'notion')?.url ?? 'https://mcp.notion.com/mcp'

/** Die Notion-Werkzeuge antworten mit JSON als Text; manchmal steckt der eigentliche Text noch einmal in „text“. */
export function unwrap(text: string): unknown {
  try {
    return JSON.parse(text)
  } catch {
    return text
  }
}

/** Findet in einer Notion-Antwort (Seite oder Datenbank) die erste Datenquelle „collection://…“ und ihren Namen. */
export function findDataSource(fetched: string): { source: string; name: string; url?: string } | null {
  const parsed = unwrap(fetched)
  const text = typeof parsed === 'object' && parsed && typeof (parsed as { text?: unknown }).text === 'string' ? (parsed as { text: string }).text : fetched
  const db = text.match(/<database[^>]*data-source-url="(collection:\/\/[^"]+)"[^>]*>([^<]*)<\/database>/)
  if (db) {
    const url = db[0].match(/\burl="(https:[^"]+)"/)?.[1]
    return { source: db[1], name: db[2].trim(), ...(url ? { url } : {}) }
  }
  const any = text.match(/collection:\/\/[0-9a-f-]{32,36}/i)
  if (!any) return null
  const title = text.match(/"name"\s*:\s*"([^"]+)"/) ?? text.match(/<title>([^<]+)<\/title>/)
  return { source: any[0], name: title?.[1] ?? '' }
}

const str = (v: unknown): string => (v === null || v === undefined ? '' : Array.isArray(v) ? v.map(str).filter(Boolean).join(', ') : String(v))
const pick = (row: Record<string, unknown>, ...keys: string[]) => {
  for (const k of keys) if (str(row[k])) return str(row[k])
  return ''
}

/** Eine Zeile aus Notion in eine Aufgabe übersetzen (Spaltennamen wie in Jonas' Ticketsystem, mit üblichen Alternativen). */
export function toTask(row: Record<string, unknown>): NotionTask {
  const nr = pick(row, 'Ticket-Nr.', 'Ticket-Nr', 'Nr.', 'ID')
  const url = pick(row, 'url')
  return {
    id: pick(row, 'id') || url || nr,
    number: nr ? (/^\d+$/.test(nr) ? `TK-${nr}` : nr) : '',
    title: pick(row, 'Aufgabe', 'Name', 'Titel', 'Title', 'title') || 'Ohne Titel',
    status: pick(row, 'Status'),
    priority: pick(row, 'Priorität', 'Prioritaet', 'Priority'),
    area: pick(row, 'Bereich', 'Kategorie'),
    owner: pick(row, 'Zuständig', 'Verantwortlich', 'Assignee'),
    due: pick(row, 'date:Fällig:start', 'Fällig', 'date:Fälligkeit:start', 'Fälligkeit').slice(0, 10),
    next: pick(row, 'Nächster Schritt'),
    url,
    updated: pick(row, 'Zuletzt aktualisiert', 'last_edited_time').replace(' ', 'T'),
  }
}

const PRIO: Record<string, number> = { hoch: 0, high: 0, mittel: 1, medium: 1, niedrig: 2, low: 2 }
const STATUS: Record<string, number> = { 'in arbeit': 0, wartet: 1, offen: 2 }

/** Offene zuerst nach Status (In Arbeit, Wartet, Offen), dann Priorität, dann Fälligkeit, dann neueste Nummer. */
export function sortTasks(tasks: NotionTask[]): NotionTask[] {
  const num = (t: NotionTask) => Number(t.number.replace(/\D/g, '')) || 0
  return tasks
    .filter((t) => !DONE.test(t.status))
    .sort(
      (a, b) =>
        (STATUS[a.status.toLowerCase()] ?? 3) - (STATUS[b.status.toLowerCase()] ?? 3) ||
        (PRIO[a.priority.toLowerCase()] ?? 3) - (PRIO[b.priority.toLowerCase()] ?? 3) ||
        (a.due || '9999').localeCompare(b.due || '9999') ||
        num(b) - num(a),
    )
}

const rowsOf = (text: string): Record<string, unknown>[] => {
  const parsed = unwrap(text) as { results?: Record<string, unknown>[] } | Record<string, unknown>[]
  return Array.isArray(parsed) ? parsed : (parsed?.results ?? [])
}

/** Letzter gut gelesener Stand; wird bei Störungen gezeigt (auch nach einem Neustart, deshalb in den Einstellungen). */
interface LastGood {
  at: number
  source: string
  tasks: NotionTask[]
}
let cache: LastGood | null = null
/** So lange gilt der gemerkte Stand, ohne Notion zu fragen. Notion zählt Abfragen pro Arbeitsbereich und Stunde. */
const CACHE_MS = 5 * 60_000
/** Auch „Neu laden“ fragt Notion höchstens so oft. */
const MIN_FRESH_MS = 30_000
/** Nach „Kontingent aufgebraucht“ nicht vor Ablauf dieser Zeit wieder fragen (Notion setzt es innerhalb einer Stunde zurück). */
const QUOTA_PAUSE_MS = 60 * 60_000
const ERROR_PAUSE_MS = 2 * 60_000
let pausedUntil = 0
let lastError = ''
let inflight: Promise<NotionTask[]> | null = null

const KEY_LAST = 'notionTasksLast'
const KEY_VIEW = 'notionTasksView'
const KEY_DB = 'notionTasksDb'

function lastGood(source: string): LastGood | null {
  if (cache?.source === source) return cache
  try {
    const saved = JSON.parse(getSetting(KEY_LAST) ?? 'null') as LastGood | null
    if (saved?.source === source && Array.isArray(saved.tasks)) return (cache = saved)
  } catch {}
  return null
}

/**
 * Die offenen Tickets für den Prompt des Hauptbots, nur aus dem gemerkten Stand (fragt Notion nie), damit er beim
 * Mitdenken weiß, welches Ticket zu einem Thema gehört. Leer, wenn keine Datenbank eingestellt oder nie gelesen.
 */
export function ticketsForPrompt(max = 15): string {
  const source = getSetting(KEY_SOURCE) ?? ''
  const last = source ? lastGood(source) : null
  if (!last?.tasks.length) return ''
  const lines = last.tasks.slice(0, max).map((t) => `- ${[t.number, t.title].filter(Boolean).join(' ')} · ${t.status || 'ohne Status'}${t.next ? ` · nächster Schritt: ${t.next.slice(0, 80)}` : ''}${t.url ? ` (${t.url})` : ''}`)
  const name = getSetting(KEY_NAME) || 'Aufgaben'
  return `Offene Tickets in Notion („${name}“, Stand ${clock(last.at)} Uhr; Status ändern mit den Notion-Werkzeugen an der Ticket-Seite, z. B. auf „Wartet“ oder „Erledigt“):\n${lines.join('\n')}`
}

/** Notion meldet, dass das Abfrage-Kontingent des Arbeitsbereichs aufgebraucht ist (oder zu viele Anfragen kamen). */
export const isQuotaError = (message: string) => /allowance|rate.?limit|too many requests|\b429\b/i.test(message)

const clock = (at: number) => new Date(at).toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit', timeZone: getSetting('timeZone') || undefined })

/** Kurze deutsche Meldung statt der rohen Antwort von Notion. */
export function errorText(message: string, last: LastGood | null): string {
  const why = isQuotaError(message) ? 'Notion lässt gerade keine weiteren Abfragen zu (Stundenkontingent), in spätestens einer Stunde geht es wieder.' : 'Notion ist gerade nicht erreichbar.'
  return last ? `${why} Du siehst den Stand von ${clock(last.at)} Uhr.` : why
}

/**
 * Findet in der Antwort von notion-fetch auf eine Datenbank die passende Ansicht („view://…“, im Text in {{ }} eingepackt).
 * Bevorzugt eine Tabellen-Ansicht, die Erledigtes ausblendet (bei Jonas „Offen“), sonst die erste Tabelle, sonst die erste.
 */
export function findView(fetched: string): string {
  const parsed = unwrap(fetched)
  const text = typeof parsed === 'object' && parsed && typeof (parsed as { text?: unknown }).text === 'string' ? (parsed as { text: string }).text : fetched
  const views = [...text.matchAll(/<view url="\{*(view:\/\/[0-9a-f-]+)\}*"[^>]*>([\s\S]*?)<\/view>/gi)].map((m) => ({ url: m[1], body: m[2] }))
  if (!views.length) return text.match(/view:\/\/[0-9a-f-]{32,36}/i)?.[0] ?? ''
  const table = (v: { body: string }) => /"type"\s*:\s*"table"/.test(v.body)
  const hidesDone = (v: { body: string }) => /enum_is_not[\s\S]{0,200}?"(Erledigt|Done)"/i.test(v.body)
  return (views.find((v) => table(v) && hidesDone(v)) ?? views.find(table) ?? views[0]).url
}

/** Ansicht der Datenbank: einmal per notion-fetch ermitteln (zählt nicht zum Abfrage-Kontingent) und merken. */
async function viewUrl(token: string): Promise<string> {
  const known = getSetting(KEY_VIEW)
  if (known) return known
  let db = getSetting(KEY_DB) ?? ''
  const link = getSetting(KEY_LINK) ?? ''
  if (!db && link.startsWith('https://')) {
    // Älter eingestellt (nur Seite und Datenquelle gemerkt): Datenbank-Link einmal von der Seite holen
    db = findDataSource(await callMcpTool(notionUrl(), token, 'notion-fetch', { id: link }))?.url ?? link
    setSetting(KEY_DB, db)
  }
  db ||= getSetting(KEY_SOURCE) ?? ''
  if (!db) return ''
  const view = findView(await callMcpTool(notionUrl(), token, 'notion-fetch', { id: db }))
  if (view) setSetting(KEY_VIEW, view)
  return view
}

/** Fragt Notion: über die Ansicht der Datenbank (gilt nicht fürs SQL-Kontingent), sonst einmal per SQL. Nie doppelt. */
async function readTasks(token: string, source: string): Promise<NotionTask[]> {
  let view = ''
  try {
    view = await viewUrl(token)
  } catch {}
  if (view) {
    const rows: Record<string, unknown>[] = []
    let cursor: string | undefined
    for (let page = 0; page < 5; page++) {
      const answer = await callMcpTool(notionUrl(), token, 'notion-query-data-sources', { data: { mode: 'view', view_url: view, page_size: 100, ...(cursor ? { start_cursor: cursor } : {}) } }).catch((e: unknown) => {
        // Ansicht in Notion gelöscht: beim nächsten Mal neu suchen
        if (/view.?not.?found/i.test(String(e instanceof Error ? e.message : e))) setSetting(KEY_VIEW, '')
        throw e
      })
      const parsed = unwrap(answer) as {
        results?: Record<string, unknown>[]
        has_more?: boolean
        next_cursor?: string | null
      }
      rows.push(...(Array.isArray(parsed) ? parsed : (parsed?.results ?? [])))
      cursor = parsed?.has_more && parsed.next_cursor ? parsed.next_cursor : undefined
      if (!cursor) break
    }
    return sortTasks(rows.map(toTask))
  }
  return sortTasks(rowsOf(await callMcpTool(notionUrl(), token, 'notion-query-data-sources', { data: { data_source_urls: [source], query: `SELECT * FROM "${source}"` } })).map(toTask))
}

/** Liest die offenen Aufgaben. Notion wird selten gefragt (gemerkter Stand, Pause nach Fehlern); bei Störungen bleibt der letzte Stand sichtbar. */
export async function notionTasks(fresh = false): Promise<NotionTasksView> {
  const source = getSetting(KEY_SOURCE) ?? ''
  const base = { configured: !!source, name: getSetting(KEY_NAME) ?? '', link: getSetting(KEY_LINK) ?? '', tasks: [] as NotionTask[] }
  const token = await appToken('notion')
  if (!token) return { ...base, connected: false }
  if (!source) return { ...base, connected: true }
  const last = lastGood(source)
  const age = last ? Date.now() - last.at : Number.POSITIVE_INFINITY
  if (last && age < (fresh ? MIN_FRESH_MS : CACHE_MS)) return { ...base, connected: true, tasks: last.tasks }
  if (Date.now() < pausedUntil) return { ...base, connected: true, tasks: last?.tasks ?? [], error: errorText(lastError, last) }
  try {
    inflight ??= readTasks(token, source).finally(() => {
      inflight = null
    })
    const tasks = await inflight
    cache = { at: Date.now(), source, tasks }
    setSetting(KEY_LAST, JSON.stringify(cache))
    lastError = ''
    return { ...base, connected: true, tasks }
  } catch (e) {
    lastError = e instanceof Error ? e.message : String(e)
    pausedUntil = Date.now() + (isQuotaError(lastError) ? QUOTA_PAUSE_MS : ERROR_PAUSE_MS)
    console.warn(`Notion-Aufgaben: ${lastError.slice(0, 200)}`)
    return { ...base, connected: true, tasks: last?.tasks ?? [], error: errorText(lastError, last) }
  }
}

/** Datenbank einstellen: Link zu einer Notion-Seite (nimmt die erste Datenbank darin) oder direkt zur Datenbank; leer = keine. */
export async function setNotionTasksLink(link: string): Promise<NotionTasksView> {
  link = link.trim()
  cache = null
  pausedUntil = 0
  if (!link) {
    for (const k of [KEY_SOURCE, KEY_LINK, KEY_NAME, KEY_VIEW, KEY_DB, KEY_LAST]) setSetting(k, '')
    return notionTasks()
  }
  if (!/^(https:\/\/(app\.|www\.)?notion\.(so|com)\/|collection:\/\/)/.test(link)) throw new Error('Bitte einen Link zu einer Notion-Seite oder -Datenbank einfügen')
  const token = await appToken('notion')
  if (!token) throw new Error('Notion ist noch nicht verbunden (Menü → Apps verbinden → Notion)')
  const found: { source: string; name: string; url?: string } | null = link.startsWith('collection://') ? { source: link, name: '' } : findDataSource(await callMcpTool(notionUrl(), token, 'notion-fetch', { id: link }))
  if (!found) throw new Error('Auf dieser Seite habe ich keine Notion-Datenbank gefunden')
  setSetting(KEY_SOURCE, found.source)
  setSetting(KEY_LINK, link)
  setSetting(KEY_NAME, found.name)
  setSetting(KEY_DB, found.url ?? '')
  setSetting(KEY_VIEW, '')
  return notionTasks(true)
}
