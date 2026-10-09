import { spawn, type ChildProcess } from 'node:child_process'
import { mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { CONTAINER } from './computer.js'
import { BOTS_GID } from './isolation.js'
import { workspaceDir } from './memory.js'
import { cdpPortOf, ensureScreen } from './screens.js'

// „Eine Aufgabe beibringen“ (wie bei Grok Bot): Du machst eine Aufgabe einmal auf dem Bildschirm des Bots vor. Statt eines Videos
// (das die KI-Programme nicht ansehen können) schreibt My Bot im Browser des Bots mit, was du tust: aufgerufene Seiten, Klicks mit dem
// Text des Elements, Eingaben (Passwörter nie) und Enter, dazu ein Bildschirmfoto pro Schritt. Danach bekommt der Bot den Ablauf
// und macht daraus einen privaten Skill. Was außerhalb des Browsers passiert (Startleiste, Terminal), wird nicht mitgeschrieben.

/** Ein Schritt der Aufnahme (t = Millisekunden seit Start). */
export interface DemoEvent {
  t: number
  type: 'page' | 'click' | 'input' | 'key'
  url?: string
  title?: string
  tag?: string
  role?: string
  text?: string
  href?: string
  field?: string
  value?: string
  key?: string
  /** Bildschirmfoto zu diesem Schritt (Dateiname im Aufnahme-Ordner). */
  shot?: string
}

export const MAX_DEMO_MS = 15 * 60_000
const MAX_EVENTS = 300

/** Läuft in der Seite: meldet Klicks, Eingaben und Enter über die Bindung „mybotDemo“. */
const CAPTURE = `(() => {
  if (window.__mybotDemo) return;
  window.__mybotDemo = true;
  const clean = (s) => String(s || '').replace(/\\s+/g, ' ').trim().slice(0, 80);
  const fieldLabel = (el) => {
    let t = '';
    if (el.id) { const l = document.querySelector('label[for="' + CSS.escape(el.id) + '"]'); if (l) t = l.innerText; }
    if (!t && el.closest('label')) t = el.closest('label').innerText;
    return clean(t || el.getAttribute('aria-label') || el.placeholder || el.name || el.type);
  };
  const describe = (el) => {
    const t = el.closest('a,button,input,select,textarea,summary,label,[role=button],[role=link],[role=menuitem],[role=tab],[role=option],[role=checkbox]') || el;
    const text = t.matches('input,textarea,select') ? fieldLabel(t) : clean(t.innerText || t.getAttribute('aria-label') || t.title || t.alt || t.value);
    return { tag: t.tagName.toLowerCase(), role: t.getAttribute('role') || undefined, text, href: t.href ? String(t.href).slice(0, 200) : undefined };
  };
  const send = (e) => { try { window.mybotDemo(JSON.stringify(e)); } catch {} };
  const valueOf = (el) => el.type === 'password' ? '(Passwort, nicht aufgezeichnet)'
    : el.tagName === 'SELECT' ? clean(el.selectedOptions[0] && el.selectedOptions[0].text)
    : el.type === 'checkbox' || el.type === 'radio' ? (el.checked ? 'an' : 'aus')
    : String(el.value || '').slice(0, 200);
  addEventListener('click', (e) => { if (e.isTrusted) send(Object.assign({ type: 'click' }, describe(e.target))); }, true);
  addEventListener('change', (e) => { const el = e.target; if (e.isTrusted && el.matches && el.matches('input,textarea,select')) send({ type: 'input', field: fieldLabel(el), value: valueOf(el) }); }, true);
  addEventListener('keydown', (e) => {
    if (!e.isTrusted || e.key !== 'Enter') return;
    const el = e.target;
    const field = el.matches && el.matches('input,textarea') ? el : null;
    send({ type: 'key', key: 'Enter', field: field ? fieldLabel(field) : undefined, value: field ? valueOf(field) : undefined });
  }, true);
})()`

/**
 * Aufnahme-Programm im Arbeitsrechner (als Benutzer des Bots, nur er erreicht dessen Browser). Hängt sich an alle Tabs, schreibt
 * die Schritte als JSON-Zeilen nach stdout und die Fotos in den Aufnahme-Ordner. Endet, wenn stdin geschlossen wird.
 */
const RECORDER = `
const fs = require('fs');
const [port, dir] = process.argv.slice(1);
const CAPTURE = ${JSON.stringify(CAPTURE)};
const t0 = Date.now();
let shots = 0, lastSession = null, ws;
const emit = (e) => process.stdout.write(JSON.stringify(Object.assign({ t: Date.now() - t0 }, e)) + '\\n');
let next = 0;
const waiting = new Map();
const send = (method, params, sessionId) => new Promise((resolve) => {
  const id = ++next;
  waiting.set(id, resolve);
  ws.send(JSON.stringify(Object.assign({ id, method, params: params || {} }, sessionId ? { sessionId } : {})));
  setTimeout(() => { if (waiting.delete(id)) resolve({}); }, 8000);
});
const shot = async (sessionId) => {
  if (!sessionId || shots >= 40) return undefined;
  const r = await send('Page.captureScreenshot', { format: 'jpeg', quality: 55 }, sessionId);
  if (!r.result || !r.result.data) return undefined;
  const name = 'schritt-' + String(++shots).padStart(2, '0') + '.jpg';
  fs.writeFileSync(dir + '/' + name, Buffer.from(r.result.data, 'base64'));
  return name;
};
const attached = new Set();
const pages = new Map();
const attach = async (info) => {
  if (info.type !== 'page' || attached.has(info.targetId) || /^devtools:/.test(info.url)) return;
  attached.add(info.targetId);
  const r = await send('Target.attachToTarget', { targetId: info.targetId, flatten: true });
  const s = r.result && r.result.sessionId;
  if (!s) return;
  pages.set(s, { url: info.url });
  // Ohne Runtime.enable kommen keine bindingCalled-Ereignisse an
  await send('Runtime.enable', {}, s);
  await send('Runtime.addBinding', { name: 'mybotDemo' }, s);
  await send('Page.enable', {}, s);
  await send('Page.addScriptToEvaluateOnNewDocument', { source: CAPTURE }, s);
  await send('Runtime.evaluate', { expression: CAPTURE }, s);
  // Startstand: die zuletzt benutzte Seite
  if (info.targetId === firstPage && /^https?:/.test(info.url)) {
    pages.get(s).logged = info.url;
    lastSession = s;
    emit({ type: 'page', url: info.url.slice(0, 300), title: String(info.title || '').slice(0, 120), shot: await shot(s) });
  }
};
let firstPage = null;
(async () => {
  fs.mkdirSync(dir, { recursive: true });
  const version = await (await fetch('http://127.0.0.1:' + port + '/json/version')).json();
  const list = await (await fetch('http://127.0.0.1:' + port + '/json/list')).json();
  const first = list.find((t) => t.type === 'page' && /^https?:/.test(t.url));
  firstPage = first ? first.id : null;
  ws = new WebSocket(version.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => { ws.onopen = resolve; ws.onerror = () => reject(new Error('ws')); });
  // Ereignisse nacheinander abarbeiten (das Foto zu einem Klick dauert), damit die Reihenfolge stimmt
  let queue = Promise.resolve();
  ws.onmessage = (ev) => {
    const m = JSON.parse(ev.data);
    if (m.id) { const r = waiting.get(m.id); if (r) { waiting.delete(m.id); r(m); } return; }
    const t = Date.now() - t0;
    queue = queue.then(() => handle(m, t)).catch(() => {});
  };
  const handle = async (m, t) => {
    const p = m.params || {};
    if (m.method === 'Target.targetCreated' || m.method === 'Target.targetInfoChanged') return attach(p.targetInfo);
    if (m.method === 'Runtime.bindingCalled' && p.name === 'mybotDemo') {
      let e; try { e = JSON.parse(p.payload); } catch { return; }
      lastSession = m.sessionId;
      if (e.type === 'click' || e.type === 'key') e.shot = await shot(m.sessionId);
      return emit(Object.assign(e, { t }));
    }
    if (m.method === 'Page.frameNavigated' && !p.frame.parentId) { const page = pages.get(m.sessionId); if (page) page.url = p.frame.url; return; }
    if (m.method === 'Page.loadEventFired') {
      const page = pages.get(m.sessionId);
      if (!page || !/^https?:/.test(page.url) || page.url === page.logged) return;
      page.logged = page.url;
      lastSession = m.sessionId;
      const title = await send('Runtime.evaluate', { expression: 'document.title', returnByValue: true }, m.sessionId);
      emit({ t, type: 'page', url: page.url.slice(0, 300), title: String((title.result && title.result.result && title.result.result.value) || '').slice(0, 120), shot: await shot(m.sessionId) });
    }
  };
  await send('Target.setDiscoverTargets', { discover: true });
  process.stdout.write('{"ready":true}\\n');
})().catch(() => { process.stdout.write('{"error":"browser"}\\n'); process.exit(1); });
process.stdin.on('data', () => {});
process.stdin.on('end', async () => {
  // Zum Schluss ein Foto vom Endstand
  try { const name = await shot(lastSession || [...pages.keys()][0]); if (name) emit({ type: 'page', url: 'Endstand', shot: name }); } catch {}
  process.exit(0);
});
`

interface Demo {
  botId: string
  chatId: string
  startedAt: number
  /** Ordner der Aufnahme, relativ zum Ordner des Bots. */
  dir: string
  events: DemoEvent[]
  child: ChildProcess
  exited: Promise<void>
  timer: NodeJS.Timeout
}

const demos = new Map<string, Demo>()

export const demoOf = (botId: string) => {
  const d = demos.get(botId)
  return d ? { startedAt: d.startedAt, chatId: d.chatId, steps: d.events.length } : null
}

const stamp = (ms: number) => {
  const d = new Date(ms)
  const p = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}_${p(d.getHours())}-${p(d.getMinutes())}-${p(d.getSeconds())}`
}

/** Startet die Aufnahme im Browser des Bots. */
export async function startDemo(botId: string, chatId: string): Promise<{ startedAt: number }> {
  if (demos.has(botId)) throw new Error('Es läuft schon eine Aufnahme')
  const { slot, account } = await ensureScreen(botId)
  const startedAt = Date.now()
  const dir = `Aufnahmen/${stamp(startedAt)}`
  const child = spawn(
    'docker',
    ['exec', '-i', ...(account ? ['-u', `${account.uid}:${BOTS_GID}`] : []), '-w', `/workspaces/${botId}`, CONTAINER, 'node', '-e', RECORDER, String(cdpPortOf(slot)), dir],
    { windowsHide: true, stdio: ['pipe', 'pipe', 'ignore'] },
  )
  const events: DemoEvent[] = []
  let buffer = ''
  let resolveReady: (ok: boolean) => void = () => {}
  const ready = new Promise<boolean>((resolve) => (resolveReady = resolve))
  child.stdout!.setEncoding('utf8')
  child.stdout!.on('data', (chunk: string) => {
    buffer += chunk
    let nl: number
    while ((nl = buffer.indexOf('\n')) >= 0) {
      const line = buffer.slice(0, nl).trim()
      buffer = buffer.slice(nl + 1)
      try {
        const e = JSON.parse(line) as DemoEvent & { ready?: boolean; error?: string }
        if (e.ready) resolveReady(true)
        else if (e.error) resolveReady(false)
        else if (events.length < MAX_EVENTS) events.push(e)
      } catch {
        // keine JSON-Zeile
      }
    }
  })
  const exited = new Promise<void>((resolve) => child.on('close', () => {
    resolveReady(false)
    resolve()
  }))
  child.on('error', () => resolveReady(false))
  const ok = await Promise.race([ready, new Promise<boolean>((r) => setTimeout(() => r(false), 20_000))])
  if (!ok) {
    child.kill()
    throw new Error('Der Browser des Bots ließ sich nicht aufnehmen. Ist sein Bildschirm an?')
  }
  // Höchstens 15 Minuten, dann endet die Aufnahme von selbst
  const timer = setTimeout(() => child.stdin?.end(), MAX_DEMO_MS)
  demos.set(botId, { botId, chatId, startedAt, dir, events, child, exited, timer })
  return { startedAt }
}

/** Beendet die Aufnahme. Abgebrochene und leere Aufnahmen werden gelöscht. */
export async function stopDemo(botId: string, opts: { cancel?: boolean } = {}): Promise<{ chatId: string; dir: string; events: DemoEvent[]; durationMs: number } | null> {
  const demo = demos.get(botId)
  if (!demo) throw new Error('Es läuft keine Aufnahme')
  demos.delete(botId)
  clearTimeout(demo.timer)
  demo.child.stdin?.end()
  await Promise.race([demo.exited, new Promise((r) => setTimeout(r, 10_000))])
  demo.child.kill()
  const hostDir = join(workspaceDir(botId), demo.dir)
  const durationMs = Date.now() - demo.startedAt
  const steps = demo.events.filter((e) => e.url !== 'Endstand')
  if (opts.cancel || steps.length === 0) {
    rmSync(hostDir, { recursive: true, force: true })
    if (opts.cancel) return null
    throw new Error('In der Aufnahme ist nichts passiert. Aufgezeichnet wird, was du im Browser des Bots machst (Seiten, Klicks, Eingaben).')
  }
  mkdirSync(hostDir, { recursive: true })
  writeFileSync(join(hostDir, 'ablauf.md'), `# Aufnahme vom ${new Date(demo.startedAt).toLocaleString('de-DE')}\n\n${describeDemo(demo.events)}\n`)
  return { chatId: demo.chatId, dir: demo.dir, events: demo.events, durationMs }
}

const time = (ms: number) => `${Math.floor(ms / 60000)}:${String(Math.floor((ms % 60000) / 1000)).padStart(2, '0')}`

/** Der Ablauf als nummerierte Liste (für den Bot und als ablauf.md). Doppelte Meldungen derselben Eingabe zählen einmal. */
export function describeDemo(events: DemoEvent[]): string {
  const lines: string[] = []
  let previous: DemoEvent | undefined
  for (const e of events) {
    // „change“ nach Enter im selben Feld mit demselben Wert ist dieselbe Eingabe
    if (e.type === 'input' && previous?.type === 'key' && previous.field === e.field && previous.value === e.value) continue
    // Enter in einem Formular löst im Browser einen Klick auf den Absenden-Knopf aus: derselbe Schritt
    if (e.type === 'click' && previous?.type === 'key' && e.t - previous.t < 500 && (e.tag === 'button' || e.tag === 'input')) continue
    let text = ''
    if (e.type === 'page') text = e.url === 'Endstand' ? 'Endstand der Aufnahme' : `Seite geladen: ${e.title ? `„${e.title}“ ` : ''}(${e.url})`
    else if (e.type === 'click') {
      const what = e.tag === 'a' || e.role === 'link' ? 'Link' : e.tag === 'button' || e.role === 'button' ? 'Knopf' : e.tag === 'input' || e.tag === 'textarea' ? 'Feld' : 'Element'
      text = `Klick auf ${what} ${e.text ? `„${e.text}“` : `(${e.tag})`}${e.href && what === 'Link' ? ` → ${e.href}` : ''}`
    } else if (e.type === 'input') text = `Eingabe in „${e.field}“: ${e.value ? `„${e.value}“` : '(leer)'}`
    else if (e.type === 'key') text = `Enter gedrückt${e.field ? ` im Feld „${e.field}“${e.value ? ` (Inhalt: „${e.value}“)` : ''}` : ''}`
    lines.push(`${lines.length + 1}. (${time(e.t)}) ${text}${e.shot ? ` [Foto: ${e.shot}]` : ''}`)
    previous = e
  }
  return lines.join('\n')
}

/** Lernauftrag für den Bot nach der Aufnahme (einmalige Anweisung, steht nicht im Chat). */
export function demoInstruction(result: { dir: string; events: DemoEvent[]; durationMs: number }, userName: string): string {
  return [
    `# Aufnahme von ${userName} (${time(result.durationMs)} Minuten)`,
    `${userName} hat dir auf deinem Bildschirm vorgemacht, wie eine Aufgabe geht. Mitgeschrieben wurde, was im Browser passiert ist (Passwörter sind ausgeblendet; Startleiste, Terminal und andere Programme nicht):`,
    describeDemo(result.events),
    '',
    `Die Bildschirmfotos liegen in deinem Ordner unter ${result.dir}/ (der Ablauf auch als ablauf.md). Sieh sie dir an, wo der Ablauf allein nicht klar ist.`,
    '',
    'Deine Aufgabe:',
    `1. Erkenne, welche Aufgabe ${userName} dir beibringt.`,
    `2. Speichere sie mit skill_speichern als privaten Skill: passender kurzer Name, ein Satz, wann er passt, und Anweisungen mit Zweck, benötigten Angaben und nummerierten Schritten. Was sich jedes Mal ändern kann (z. B. Suchbegriff, Datum, Empfänger), wird eine Angabe, die ${userName} beim Aufruf mitgibt; feste Werte aus der Aufnahme nur, wenn sie offensichtlich immer gleich sind.`,
    '3. Nimm nur Schritte auf, die in der Aufnahme vorkommen. Ist sie zu kurz, unvollständig oder unklar, sag genau das und frag nach, statt einen Skill zu raten.',
    `4. Sag ${userName} danach in zwei, drei Sätzen, was du gelernt hast und wie er den Skill startet.`,
  ].join('\n')
}
