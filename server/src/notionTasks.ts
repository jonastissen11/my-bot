// „Aufgaben“ aus Notion: Die Seite „Aufgaben“ in der App zeigt die offenen Tickets einer Notion-Datenbank
// (z. B. Jonas' Ticketsystem „Zentrale → Aufgaben“). Gelesen wird über die verbundene Notion-App (MCP, mcp.notion.com),
// nur lesend. Welche Datenbank, steht unter Einstellungen → Aufgaben aus Notion (Link zur Seite oder Datenbank).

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
export function findDataSource(fetched: string): { source: string; name: string } | null {
  const parsed = unwrap(fetched)
  const text = typeof parsed === 'object' && parsed && typeof (parsed as { text?: unknown }).text === 'string' ? (parsed as { text: string }).text : fetched
  const db = text.match(/<database[^>]*data-source-url="(collection:\/\/[^"]+)"[^>]*>([^<]*)<\/database>/)
  if (db) return { source: db[1], name: db[2].trim() }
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

let cache: { at: number; source: string; tasks: NotionTask[] } | null = null
const CACHE_MS = 60_000

/** Liest die offenen Aufgaben (eine Minute gemerkt, damit das Hin- und Herwechseln schnell bleibt). */
export async function notionTasks(fresh = false): Promise<NotionTasksView> {
  const source = getSetting(KEY_SOURCE) ?? ''
  const base = { configured: !!source, name: getSetting(KEY_NAME) ?? '', link: getSetting(KEY_LINK) ?? '', tasks: [] as NotionTask[] }
  const token = await appToken('notion')
  if (!token) return { ...base, connected: false }
  if (!source) return { ...base, connected: true }
  if (!fresh && cache && cache.source === source && Date.now() - cache.at < CACHE_MS) return { ...base, connected: true, tasks: cache.tasks }
  try {
    let rows: Record<string, unknown>[]
    try {
      // SQL-Abfrage: alle Zeilen, auch bei vielen erledigten Tickets
      rows = rowsOf(await callMcpTool(notionUrl(), token, 'notion-query-data-sources', { data: { data_source_urls: [source], query: `SELECT * FROM "${source}"` } }))
    } catch {
      // Ersatz: die neuesten 100 Zeilen
      rows = rowsOf(await callMcpTool(notionUrl(), token, 'notion-query-data-sources', { data: { mode: 'rows', data_source_url: source, limit: 100 } }))
    }
    const tasks = sortTasks(rows.map(toTask))
    cache = { at: Date.now(), source, tasks }
    return { ...base, connected: true, tasks }
  } catch (e) {
    return { ...base, connected: true, error: `Notion antwortet nicht: ${e instanceof Error ? e.message : e}` }
  }
}

/** Datenbank einstellen: Link zu einer Notion-Seite (nimmt die erste Datenbank darin) oder direkt zur Datenbank; leer = keine. */
export async function setNotionTasksLink(link: string): Promise<NotionTasksView> {
  link = link.trim()
  cache = null
  if (!link) {
    for (const k of [KEY_SOURCE, KEY_LINK, KEY_NAME]) setSetting(k, '')
    return notionTasks()
  }
  if (!/^(https:\/\/(app\.|www\.)?notion\.(so|com)\/|collection:\/\/)/.test(link)) throw new Error('Bitte einen Link zu einer Notion-Seite oder -Datenbank einfügen')
  const token = await appToken('notion')
  if (!token) throw new Error('Notion ist noch nicht verbunden (Menü → Apps verbinden → Notion)')
  const found = link.startsWith('collection://') ? { source: link, name: '' } : findDataSource(await callMcpTool(notionUrl(), token, 'notion-fetch', { id: link }))
  if (!found) throw new Error('Auf dieser Seite habe ich keine Notion-Datenbank gefunden')
  setSetting(KEY_SOURCE, found.source)
  setSetting(KEY_LINK, link)
  setSetting(KEY_NAME, found.name)
  return notionTasks(true)
}
