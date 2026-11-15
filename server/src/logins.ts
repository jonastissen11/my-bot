import { db, type Message } from './db.js'
import { runInContainerWithInput } from './computer.js'
import { BOTS_GID } from './isolation.js'
import { cdpPortOf, ensureScreen } from './screens.js'

// Sicheres Formular für Anmeldungen (Werkzeug anmeldung_anfragen), wie bei Grok Bot: Der Bot öffnet die Anmeldeseite in seinem
// Browser und bittet um eine Anmeldung. Du bekommst eine Karte „Bei … anmelden“; im Formular stehen die Felder der echten Seite.
// Deine Eingaben gehen direkt in diese Felder (über die Fernsteuerung seines Browsers) und werden abgeschickt. Sie landen weder
// im Chat noch im Prompt, in der Datenbank oder in Protokollen. Grenze: Was im Browser steht, könnte ein Bot mit Absicht
// auslesen, bevor die Seite weiterlädt; das Formular schützt vor versehentlicher Weitergabe, ist aber keine harte Sperre.

export interface LoginRequest {
  /** Name der Seite, wie der Bot sie nennt (z. B. „About You“). */
  service: string
  /** Echte Adresse der Seite beim Anfragen (aus dem Browser, nicht vom Bot). */
  host: string
  /** Symbol der Seite als data:-URL, falls verfügbar. */
  icon?: string
  status: 'open' | 'done' | 'dismissed'
  /** 'screen': Du übernimmst kurz seinen Bildschirm (z. B. „Mit Google anmelden“, CAPTCHA); sonst das Formular. */
  mode?: 'form' | 'screen'
  /** Von My Bot mit diesem Login aus dem Tresor eingetragen (Titel) */
  vault?: string
}

export interface LoginField {
  id: string
  label: string
  type: 'password' | 'email' | 'tel' | 'text'
  required: boolean
  autocomplete?: string
}

export interface LoginForm {
  host: string
  fields: LoginField[]
  icon?: string
}

export const parseLogin = (m: Pick<Message, 'login'>): LoginRequest | null => {
  try {
    return m.login ? (JSON.parse(m.login) as LoginRequest) : null
  } catch {
    return null
  }
}

export function makeLogin(a: { dienst?: unknown }): { service: string; mode: 'form' } | null {
  const service = typeof a.dienst === 'string' ? a.dienst.trim().slice(0, 60) : ''
  return service ? { service, mode: 'form' } : null
}

/** Bitte, kurz den Bildschirm zu übernehmen (Werkzeug bildschirm_anfragen); grund ist der Titel der Karte. */
export function makeScreenRequest(a: { grund?: unknown }): { service: string; mode: 'screen' } | null {
  const service = typeof a.grund === 'string' ? a.grund.trim().replace(/\s+/g, ' ').slice(0, 80) : ''
  return service ? { service, mode: 'screen' } : null
}

/** Sucht die sichtbaren Eingabefelder der Anmeldung, markiert sie und liefert Adresse, Felder und Symbol der Seite. */
const INSPECT = `(async () => {
  const visible = (el) => { const r = el.getBoundingClientRect(); const s = getComputedStyle(el); return r.width > 0 && r.height > 0 && s.visibility !== 'hidden' && s.display !== 'none' && !el.disabled && !el.readOnly };
  const types = ['', 'text', 'email', 'password', 'tel', 'number'];
  let inputs = [...document.querySelectorAll('input')].filter((el) => types.includes((el.getAttribute('type') || '').toLowerCase()) && visible(el));
  inputs = inputs.filter((el) => !/such|search|newsletter|gutschein|coupon|voucher/i.test([el.name, el.id, el.placeholder, el.getAttribute('aria-label')].join(' ')));
  const pw = inputs.find((el) => el.type === 'password');
  if (pw && pw.form) inputs = inputs.filter((el) => el.form === pw.form);
  inputs = inputs.slice(0, 6);
  const labelOf = (el) => {
    let t = '';
    if (el.id) { const l = document.querySelector('label[for="' + CSS.escape(el.id) + '"]'); if (l) t = l.innerText; }
    if (!t && el.closest('label')) t = el.closest('label').innerText;
    t = t || el.getAttribute('aria-label') || el.placeholder || '';
    return t.replace(/\\s+/g, ' ').replace(/\\s*\\*\\s*$/, '').trim().slice(0, 60);
  };
  document.querySelectorAll('[data-mybot-field]').forEach((el) => el.removeAttribute('data-mybot-field'));
  const fields = inputs.map((el, i) => {
    el.setAttribute('data-mybot-field', String(i));
    const ac = (el.getAttribute('autocomplete') || '').toLowerCase();
    const label = labelOf(el);
    const type = el.type === 'password' ? 'password'
      : el.type === 'email' || /email|username/.test(ac) || /mail/i.test(label + el.name) ? 'email'
      : el.type === 'tel' ? 'tel' : 'text';
    const fallback = type === 'password' ? 'Passwort' : type === 'email' ? 'E-Mail-Adresse' : /one-time-code/.test(ac) ? 'Code' : 'Eingabe';
    return { id: String(i), label: label || fallback, type, required: el.required || el.getAttribute('aria-required') === 'true', autocomplete: ac || undefined };
  });
  // Benutzername-Feld direkt vor dem Passwort (damit Passwort-Manager es erkennen)
  const pwIndex = fields.findIndex((f) => f.type === 'password');
  if (pwIndex > 0 && fields[pwIndex - 1].type === 'text' && !fields[pwIndex - 1].autocomplete) fields[pwIndex - 1].autocomplete = 'username';
  let icon;
  try {
    const link = document.querySelector('link[rel~="icon"][href], link[rel="apple-touch-icon"][href]');
    const res = await fetch(link ? link.href : '/favicon.ico');
    const blob = await res.blob();
    if (res.ok && blob.type.startsWith('image/') && blob.size < 60000) {
      icon = await new Promise((resolve) => { const r = new FileReader(); r.onload = () => resolve(r.result); r.onerror = () => resolve(undefined); r.readAsDataURL(blob); });
    }
  } catch {}
  return { host: location.hostname, fields, icon };
})()`

/**
 * Kleines Programm im Arbeitsrechner, das als Benutzer des Bots dessen Browser fernsteuert (nur er darf an den Debug-Port).
 * Eingaben kommen über stdin, nie über Befehlszeile oder Umgebung (die sind im Container für andere sichtbar).
 */
const CDP_SCRIPT = `
const INSPECT = ${JSON.stringify(INSPECT)};
let input = '';
process.stdin.on('data', (d) => (input += d));
process.stdin.on('end', async () => {
  const out = (o) => { process.stdout.write(JSON.stringify(o)); process.exit(0); };
  try {
    const req = JSON.parse(input);
    const list = await (await fetch('http://127.0.0.1:' + req.port + '/json/list')).json();
    // Chromium listet die zuletzt benutzte Seite zuerst
    const page = list.find((t) => t.type === 'page' && /^https?:/.test(t.url));
    if (!page) return out({ error: 'nopage' });
    const ws = new WebSocket(page.webSocketDebuggerUrl);
    await new Promise((resolve, reject) => { ws.onopen = resolve; ws.onerror = () => reject(new Error('ws')); });
    let next = 0;
    const waiting = new Map();
    ws.onmessage = (e) => { const m = JSON.parse(e.data); if (m.id && waiting.has(m.id)) { waiting.get(m.id)(m); waiting.delete(m.id); } };
    const send = (method, params = {}) => new Promise((resolve) => { const id = ++next; waiting.set(id, resolve); ws.send(JSON.stringify({ id, method, params })); });
    const evaluate = async (expression) => {
      const r = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
      if (!r.result || r.result.exceptionDetails) throw new Error('eval');
      return r.result.result.value;
    };
    if (req.mode === 'inspect') return out(await evaluate(INSPECT));
    if ((await evaluate('location.hostname')) !== req.host) return out({ error: 'host' });
    for (const [id, value] of Object.entries(req.values)) {
      const focused = await evaluate('(() => { const el = document.querySelector(\\'[data-mybot-field="' + id + '"]\\'); if (!el) return false; el.scrollIntoView({ block: "center" }); el.focus(); if (el.select) el.select(); return document.activeElement === el; })()');
      if (!focused) return out({ error: 'field' });
      await send('Input.insertText', { text: value });
    }
    // Abschicken wie mit der Eingabetaste im letzten Feld
    await send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, text: '\\r' });
    await send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 });
    out({ ok: true });
  } catch {
    out({ error: 'failed' });
  }
});
`

const ERRORS: Record<string, string> = {
  nopage: 'Im Browser des Bots ist gerade keine Webseite offen. Sag ihm, er soll die Anmeldeseite wieder öffnen.',
  host: 'Im Browser des Bots ist inzwischen eine andere Seite offen. Öffne das Formular bitte neu.',
  field: 'Die Anmeldeseite hat sich verändert. Öffne das Formular bitte neu.',
  failed: 'Der Browser des Bots hat nicht reagiert. Versuch es gleich noch einmal.',
}

async function runCdp(botId: string, request: Record<string, unknown>): Promise<Record<string, unknown>> {
  const { slot, account } = await ensureScreen(botId)
  const result = await runInContainerWithInput(['node', '-e', CDP_SCRIPT], JSON.stringify({ ...request, port: cdpPortOf(slot) }), {
    user: account ? `${account.uid}:${BOTS_GID}` : undefined,
    signal: AbortSignal.timeout(30_000),
  })
  let data: Record<string, unknown>
  try {
    data = JSON.parse(result.stdout) as Record<string, unknown>
  } catch {
    throw new Error(ERRORS.failed)
  }
  if (typeof data.error === 'string') throw new Error(ERRORS[data.error] ?? ERRORS.failed)
  return data
}

/** Liest die Anmeldefelder der Seite, die gerade im Browser des Bots offen ist. */
export async function inspectLogin(botId: string): Promise<LoginForm> {
  const data = await runCdp(botId, { mode: 'inspect' })
  const fields = (Array.isArray(data.fields) ? data.fields : []) as LoginField[]
  const icon = typeof data.icon === 'string' && /^data:image\/(png|x-icon|vnd\.microsoft\.icon|gif|jpeg|webp|svg\+xml);base64,/.test(data.icon) ? data.icon : undefined
  return { host: String(data.host ?? ''), fields, ...(icon ? { icon } : {}) }
}

/**
 * Trägt deine Eingaben in die Felder ein und schickt die Anmeldung ab, aber nur, wenn noch dieselbe Seite offen ist.
 * Die Werte werden nirgends gespeichert oder protokolliert.
 */
export async function fillLogin(botId: string, host: string, values: Record<string, string>): Promise<void> {
  const entries = Object.entries(values).filter(([id, v]) => /^\d$/.test(id) && typeof v === 'string' && v.length > 0 && v.length <= 500)
  if (entries.length === 0) throw new Error('Bitte fülle die Felder aus')
  await runCdp(botId, { mode: 'fill', host, values: Object.fromEntries(entries) })
}

export function setLoginStatus(messageId: string, status: LoginRequest['status']): void {
  const row = db.prepare('SELECT login FROM messages WHERE id = ?').get(messageId) as Pick<Message, 'login'> | undefined
  const login = row && parseLogin(row)
  if (!login) return
  db.prepare('UPDATE messages SET login = ? WHERE id = ?').run(JSON.stringify({ ...login, status }), messageId)
}

/** Ältere offene Anmelde-Karten im selben Chat gelten nicht mehr, sobald der Bot eine neue anfragt. */
export function closeOpenLogins(chatId: string): void {
  const rows = db.prepare("SELECT id, login FROM messages WHERE chat_id = ? AND login LIKE '%\"status\":\"open\"%'").all(chatId) as Pick<Message, 'id' | 'login'>[]
  for (const r of rows) setLoginStatus(r.id, 'dismissed')
}
