import { createRequire } from 'node:module'
import { db } from '../db.js'
import type { McpServer } from '../providers/mcp.js'

// Werkzeug-Rechte pro App (wie bei Grok Bot „30 von 30 aktiviert“ mit einem Schalter je Werkzeug). Abgeschaltete Werkzeuge
// sieht der Bot gar nicht erst, und ein Aufruf wird abgewiesen: bei Google-Apps im eigenen MCP-Server, bei allen anderen Apps
// über einen kleinen Vermittler im Arbeitsrechner, der die Werkzeugliste filtert (gilt für Claude, ChatGPT und Google gleich).

export interface AppTool {
  name: string
  title: string
  description: string
  /** Ändert nichts (laut App bzw. bei Google laut My Bot). */
  readOnly: boolean
}


export function disabledTools(appId: string): string[] {
  const row = db.prepare('SELECT disabled_tools FROM apps WHERE id = ?').get(appId) as { disabled_tools: string } | undefined
  try {
    const list = JSON.parse(row?.disabled_tools ?? '[]') as unknown
    return Array.isArray(list) ? list.filter((x): x is string => typeof x === 'string') : []
  } catch {
    return []
  }
}

export function setDisabledTools(appId: string, names: string[]): void {
  db.prepare('INSERT INTO apps (id) VALUES (?) ON CONFLICT(id) DO NOTHING').run(appId)
  db.prepare('UPDATE apps SET disabled_tools = ? WHERE id = ?').run(JSON.stringify([...new Set(names)].slice(0, 500)), appId)
}

// ---------- Google: Werkzeuge aus google-mcp.cjs plus die von My Bot (nach Freigabe) ----------

const GOOGLE_TOOLS: Record<string, { name: string; title: string; readOnly: boolean }[]> = {
  gmail: [
    { name: 'gmail_suchen', title: 'Mails suchen', readOnly: true },
    { name: 'gmail_lesen', title: 'Mail lesen', readOnly: true },
    { name: 'gmail_verlauf', title: 'Mail-Verlauf lesen', readOnly: true },
    { name: 'gmail_anhang_speichern', title: 'Anhang herunterladen', readOnly: true },
    { name: 'gmail_entwurf', title: 'Entwurf anlegen', readOnly: false },
    { name: 'gmail_markieren', title: 'Mails markieren und sortieren', readOnly: false },
    { name: 'mail_senden', title: 'Mail senden (erst nach deiner Freigabe)', readOnly: false },
  ],
  gcal: [
    { name: 'kalender_termine', title: 'Termine ansehen', readOnly: true },
    { name: 'kalender_eintragen', title: 'Termin eintragen', readOnly: false },
    { name: 'kalender_aendern', title: 'Termin ändern', readOnly: false },
    { name: 'termin_loeschen', title: 'Termin löschen (erst nach deiner Freigabe)', readOnly: false },
  ],
  gdrive: [
    { name: 'drive_suchen', title: 'Dateien suchen', readOnly: true },
    { name: 'drive_lesen', title: 'Datei lesen', readOnly: true },
    { name: 'drive_hochladen', title: 'Datei hochladen', readOnly: false },
  ],
}

function googleTools(appId: string): AppTool[] {
  const require = createRequire(import.meta.url)
  const mcp = require('./google-mcp.cjs') as { toolsFor: (app: string, token: string) => { name: string; description: string }[] }
  const described = new Map(mcp.toolsFor(appId, 'x').map((t) => [t.name, t.description]))
  return (GOOGLE_TOOLS[appId] ?? []).map((t) => ({
    ...t,
    description: described.get(t.name) ?? (t.name === 'mail_senden' ? 'Sendet eine Mail aus deinem Gmail, nachdem du sie genehmigt hast.' : 'Löscht einen Termin, nachdem du es genehmigt hast.'),
  }))
}

// ---------- Andere Apps: Werkzeugliste über MCP (Streamable HTTP) vom Server der App ----------

/** Kleiner MCP-Client (Streamable HTTP): meldet sich an und gibt eine Funktion für weitere Anfragen zurück. */
export async function mcpClient(url: string, token: string): Promise<(method: string, params?: Record<string, unknown>) => Promise<any>> {
  let session: string | null = null
  let id = 0
  const post = async (body: Record<string, unknown>) => {
    const res = await fetch(url, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
        Accept: 'application/json, text/event-stream',
        ...(session ? { 'Mcp-Session-Id': session } : {}),
      },
      body: JSON.stringify({ jsonrpc: '2.0', ...body }),
      signal: AbortSignal.timeout(20_000),
    })
    session = res.headers.get('mcp-session-id') ?? session
    const text = await res.text()
    if (!res.ok) throw new Error(`${res.status} ${text.slice(0, 120)}`)
    if (!('id' in body)) return null
    const messages = (res.headers.get('content-type') ?? '').includes('text/event-stream')
      ? text.split('\n').filter((l) => l.startsWith('data:')).map((l) => JSON.parse(l.slice(5)) as { id?: number; result?: any; error?: { message: string } })
      : [JSON.parse(text) as { id?: number; result?: any; error?: { message: string } }]
    const reply = messages.find((m) => m.id === body.id)
    if (reply?.error) throw new Error(reply.error.message)
    return reply?.result
  }
  await post({ id: ++id, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'mybot', version: '1' } } })
  await post({ method: 'notifications/initialized' })
  return (method, params) => post({ id: ++id, method, ...(params ? { params } : {}) })
}

/** Ruft ein Werkzeug auf und gibt den Text der Antwort zurück (Fehler des Werkzeugs als Ausnahme). */
export async function callMcpTool(url: string, token: string, name: string, args: Record<string, unknown>): Promise<string> {
  const request = await mcpClient(url, token)
  const result = await request('tools/call', { name, arguments: args })
  const text = ((result?.content ?? []) as { type: string; text?: string }[]).filter((c) => c.type === 'text').map((c) => c.text ?? '').join('\n')
  if (result?.isError) throw new Error(text.slice(0, 300) || 'Fehler')
  return text
}

/** Werkzeugliste einer App: tools/list (seitenweise). */
export async function fetchMcpTools(url: string, token: string): Promise<AppTool[]> {
  const post = await mcpClient(url, token)
  const tools: AppTool[] = []
  let cursor: string | undefined
  for (let page = 0; page < 10; page++) {
    const result = await post('tools/list', cursor ? { cursor } : undefined)
    for (const t of (result?.tools ?? []) as { name: string; title?: string; description?: string; annotations?: { title?: string; readOnlyHint?: boolean } }[]) {
      tools.push({ name: t.name, title: t.title || t.annotations?.title || t.name, description: (t.description ?? '').slice(0, 300), readOnly: !!t.annotations?.readOnlyHint })
    }
    cursor = result?.nextCursor
    if (!cursor) break
  }
  return tools
}

const cache = new Map<string, { at: number; tools: AppTool[] }>()
const CACHE_MS = 30 * 60_000

/** Werkzeuge einer App (Google: fest, sonst vom Server der App, 30 Minuten gemerkt). */
export async function appTools(appId: string, google: boolean, url: string | undefined, token: () => Promise<string | null>): Promise<AppTool[]> {
  if (google) return googleTools(appId)
  const hit = cache.get(appId)
  if (hit && Date.now() - hit.at < CACHE_MS) return hit.tools
  const t = await token()
  if (!t || !url) throw new Error('Die App ist nicht verbunden')
  const tools = await fetchMcpTools(url, t)
  cache.set(appId, { at: Date.now(), tools })
  return tools
}

// ---------- Vermittler im Arbeitsrechner (stdio ↔ Streamable HTTP), filtert gesperrte Werkzeuge ----------

const GATE = `
const up = JSON.parse(process.env.MYBOT_UPSTREAM);
const blocked = new Set(JSON.parse(process.env.MYBOT_BLOCKED || '[]'));
let session = null, protocol = null, init = Promise.resolve();
const out = (m) => process.stdout.write(JSON.stringify(m) + '\\n');
const fail = (m, message) => { if (m.id !== undefined) out({ jsonrpc: '2.0', id: m.id, error: { code: -32000, message } }); };
async function forward(m) {
  if (m.method === 'tools/call' && m.params && blocked.has(m.params.name)) {
    if (m.id !== undefined) out({ jsonrpc: '2.0', id: m.id, result: { content: [{ type: 'text', text: 'Dieses Werkzeug ist für die Bots abgeschaltet (Jonas hat es in My Bot gesperrt).' }], isError: true } });
    return;
  }
  const headers = Object.assign({ 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream' }, up.headers, session ? { 'Mcp-Session-Id': session } : {}, protocol ? { 'MCP-Protocol-Version': protocol } : {});
  let res;
  try { res = await fetch(up.url, { method: 'POST', headers, body: JSON.stringify(m) }); } catch (e) { return fail(m, 'Verbindung zur App fehlgeschlagen'); }
  const sid = res.headers.get('mcp-session-id'); if (sid) session = sid;
  const type = res.headers.get('content-type') || '';
  const handle = (msg) => {
    if (!msg || typeof msg !== 'object') return;
    if (msg.id === m.id && m.method === 'initialize' && msg.result) protocol = msg.result.protocolVersion || null;
    if (msg.id === m.id && m.method === 'tools/list' && msg.result && Array.isArray(msg.result.tools)) msg.result.tools = msg.result.tools.filter((t) => !blocked.has(t.name));
    out(msg);
  };
  if (type.includes('text/event-stream')) {
    const reader = res.body.getReader(); const dec = new TextDecoder(); let buf = '', data = [];
    const flush = () => { if (data.length) { try { handle(JSON.parse(data.join('\\n'))); } catch {} data = []; } };
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      buf += dec.decode(value, { stream: true });
      let i;
      while ((i = buf.indexOf('\\n')) >= 0) {
        const line = buf.slice(0, i).replace(/\\r$/, ''); buf = buf.slice(i + 1);
        if (line.startsWith('data:')) data.push(line.slice(5).replace(/^ /, '')); else if (line === '') flush();
      }
    }
    flush();
  } else {
    const text = await res.text();
    if (!text.trim()) { if (!res.ok) fail(m, 'Fehler ' + res.status); return; }
    try { const msg = JSON.parse(text); (Array.isArray(msg) ? msg : [msg]).forEach(handle); } catch { fail(m, 'Fehler ' + res.status); }
  }
}
let buf = '';
process.stdin.on('data', (d) => {
  buf += d;
  let i;
  while ((i = buf.indexOf('\\n')) >= 0) {
    const line = buf.slice(0, i).trim(); buf = buf.slice(i + 1);
    if (!line) continue;
    let m; try { m = JSON.parse(line); } catch { continue; }
    // Erst nach der Anmeldung (initialize) weitere Anfragen, die dürfen dann gleichzeitig laufen
    if (m.method === 'initialize') init = forward(m).catch(() => {});
    else init.then(() => forward(m)).catch(() => fail(m, 'Fehler'));
  }
});
`

/** Eine entfernte App hinter dem Vermittler, der die gesperrten Werkzeuge herausfiltert. */
export function gatedServer(url: string, headers: Record<string, string>, blocked: string[]): McpServer {
  return { type: 'stdio', command: 'node', args: ['-e', GATE], env: { MYBOT_UPSTREAM: JSON.stringify({ url, headers }), MYBOT_BLOCKED: JSON.stringify(blocked) } }
}
