// Dein Rechner als Arbeitsrechner: Die Desktop-App lässt die Bots nach deiner Erlaubnis Dateien in freigegebenen
// Ordnern lesen, suchen und (nach Freigabe im Chat) schreiben sowie Dateien, Links und Programme öffnen.
// - Aus ist Standard. Eingeschaltet wird in den Einstellungen der Desktop-App, dort legst du auch die Ordner fest.
// - Alles außerhalb der freigegebenen Ordner wird abgelehnt, auch über Verknüpfungen oder „..“.
// - Schreiben und Öffnen kommen nur nach deinem Klick auf „Genehmigen“ hier an (das prüft der Server).
// Reines Node ohne Electron (Electron-Teile wie „Datei öffnen“ werden übergeben), damit es sich testen lässt.
const fs = require('node:fs')
const http = require('node:http')
const https = require('node:https')
const os = require('node:os')
const path = require('node:path')
const { randomUUID } = require('node:crypto')

const MAX_READ = 200 * 1024
const MAX_WRITE = 2 * 1024 * 1024
const MAX_LIST = 200
const MAX_HITS = 50
const SKIP_DIRS = new Set(['node_modules', '.git', '$RECYCLE.BIN', 'System Volume Information', 'Library', 'AppData', '.Trash'])

const configFile = (dir) => path.join(dir, 'device.json')

function loadConfig(dir) {
  try {
    const c = JSON.parse(fs.readFileSync(configFile(dir), 'utf8'))
    return { id: c.id || randomUUID(), enabled: !!c.enabled, folders: Array.isArray(c.folders) ? c.folders.filter((f) => typeof f === 'string') : [] }
  } catch {
    return { id: randomUUID(), enabled: false, folders: [] }
  }
}

function saveConfig(dir, config) {
  fs.mkdirSync(dir, { recursive: true })
  fs.writeFileSync(configFile(dir), JSON.stringify(config, null, 2))
}

/** ~ und Umgebungsnamen auflösen, dann echten Pfad bestimmen (auch für noch nicht vorhandene Dateien: über den Ordner darüber). */
function realTarget(p) {
  const expanded = String(p ?? '').trim().replace(/^~(?=$|[\\/])/, os.homedir())
  let abs = path.resolve(expanded)
  const rest = []
  for (;;) {
    try {
      return path.join(fs.realpathSync(abs), ...rest.reverse())
    } catch {
      const parent = path.dirname(abs)
      if (parent === abs) return path.join(abs, ...rest.reverse())
      rest.push(path.basename(abs))
      abs = parent
    }
  }
}

const sameOrInside = (child, parent) => {
  const rel = path.relative(parent, child)
  return rel === '' || (!!rel && !rel.startsWith('..') && !path.isAbsolute(rel))
}

/**
 * Liefert den echten Pfad, wenn er in einem freigegebenen Ordner liegt, sonst einen Fehler.
 * Relative Pfade gelten ab dem ersten freigegebenen Ordner.
 */
function resolveShared(p, folders) {
  if (!folders.length) throw new Error('Auf diesem Rechner ist kein Ordner freigegeben.')
  const roots = folders.map((f) => realTarget(f))
  const raw = String(p ?? '').trim()
  const expanded = raw.replace(/^~(?=$|[\\/])/, os.homedir())
  const target = realTarget(!raw ? roots[0] : path.isAbsolute(expanded) ? expanded : path.join(roots[0], expanded))
  const norm = (x) => (process.platform === 'win32' || process.platform === 'darwin' ? x.toLowerCase() : x)
  if (!roots.some((r) => sameOrInside(norm(target), norm(r)))) throw new Error(`Nicht freigegeben: ${raw || '(leer)'}. Freigegeben sind nur: ${folders.join(', ')}`)
  return target
}

const isProbablyText = (buf) => !buf.subarray(0, 4096).includes(0)

function list(target) {
  const entries = fs.readdirSync(target, { withFileTypes: true })
  const rows = entries
    .filter((e) => !e.name.startsWith('.'))
    .slice(0, MAX_LIST)
    .map((e) => {
      if (e.isDirectory()) return `${e.name}/`
      let size = ''
      try {
        size = ` (${formatSize(fs.statSync(path.join(target, e.name)).size)})`
      } catch {}
      return `${e.name}${size}`
    })
  return `Ordner ${target} (${entries.length} Einträge${entries.length > MAX_LIST ? `, die ersten ${MAX_LIST}` : ''}):\n${rows.join('\n') || '(leer)'}`
}

function read(target) {
  const stat = fs.statSync(target)
  if (stat.isDirectory()) return list(target)
  const fd = fs.openSync(target, 'r')
  const buf = Buffer.alloc(Math.min(stat.size, MAX_READ))
  fs.readSync(fd, buf, 0, buf.length, 0)
  fs.closeSync(fd)
  if (!isProbablyText(buf)) return `${target} ist keine Textdatei (${formatSize(stat.size)}). Lesen kann ich nur Text, z. B. .txt, .md, .csv, .json oder Code.`
  return `Datei ${target} (${formatSize(stat.size)}${stat.size > MAX_READ ? `, die ersten ${formatSize(MAX_READ)}` : ''}):\n\n${buf.toString('utf8')}`
}

/** Sucht Dateien und Ordner, deren Name alle Wörter enthält (ohne Groß/klein), bis 6 Ebenen tief. */
function search(query, folders) {
  const words = String(query ?? '').toLowerCase().split(/\s+/).filter(Boolean)
  if (!words.length) throw new Error('Suchwort fehlt.')
  const hits = []
  let visited = 0
  const walk = (dir, depth) => {
    if (hits.length >= MAX_HITS || depth > 6 || visited > 20000) return
    let entries
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true })
    } catch {
      return
    }
    for (const e of entries) {
      visited++
      if (e.name.startsWith('.') || hits.length >= MAX_HITS) continue
      const full = path.join(dir, e.name)
      if (words.every((w) => e.name.toLowerCase().includes(w))) hits.push(e.isDirectory() ? `${full}/` : full)
      if (e.isDirectory() && !e.isSymbolicLink() && !SKIP_DIRS.has(e.name)) walk(full, depth + 1)
    }
  }
  for (const f of folders) walk(realTarget(f), 0)
  return hits.length ? `${hits.length}${hits.length >= MAX_HITS ? '+' : ''} Treffer für „${query}“:\n${hits.join('\n')}` : `Nichts gefunden für „${query}“ in ${folders.join(', ')}.`
}

function write(target, content) {
  const data = String(content ?? '')
  if (Buffer.byteLength(data) > MAX_WRITE) throw new Error('Zu groß (höchstens 2 MB).')
  const existed = fs.existsSync(target)
  fs.mkdirSync(path.dirname(target), { recursive: true })
  fs.writeFileSync(target, data)
  return `${existed ? 'Überschrieben' : 'Gespeichert'}: ${target}`
}

function formatSize(n) {
  if (n < 1024) return `${n} B`
  if (n < 1024 * 1024) return `${Math.round(n / 1024)} KB`
  return `${(n / 1024 / 1024).toFixed(1)} MB`
}

/**
 * Führt einen Auftrag aus. `open` kommt von Electron: { path(p), url(u), app(name) }.
 * @returns {Promise<{ ok: boolean, text: string }>}
 */
async function runJob(job, folders, open) {
  try {
    const pfad = String(job.pfad ?? '')
    switch (job.aktion) {
      case 'ordner':
        return { ok: true, text: list(resolveShared(pfad, folders)) }
      case 'lesen':
        return { ok: true, text: read(resolveShared(pfad, folders)) }
      case 'suchen':
        return { ok: true, text: search(pfad, folders) }
      case 'schreiben':
        return { ok: true, text: write(resolveShared(pfad, folders), job.inhalt) }
      case 'oeffnen': {
        if (/^https?:\/\//i.test(pfad)) {
          await open.url(pfad)
          return { ok: true, text: `Im Browser geöffnet: ${pfad}` }
        }
        if (/^app:/i.test(pfad)) {
          const name = pfad.slice(4).trim()
          if (!/^[\w .+-]{1,60}$/.test(name)) throw new Error(`Ungültiger Programmname: ${name}`)
          await open.app(name)
          return { ok: true, text: `Programm gestartet: ${name}` }
        }
        const target = resolveShared(pfad, folders)
        const error = await open.path(target)
        if (error) throw new Error(error)
        return { ok: true, text: `Geöffnet: ${target}` }
      }
      default:
        return { ok: false, text: `Unbekannte Aktion: ${job.aktion}` }
    }
  } catch (e) {
    return { ok: false, text: e && e.message ? e.message : String(e) }
  }
}

/**
 * Verbindung zum Server: wartet auf Aufträge (Ereignisstrom) und schickt die Ergebnisse zurück.
 * @param {{ baseUrl: () => string, cookie: () => Promise<string>, config: () => { id: string, enabled: boolean, folders: string[] }, open: object, name: string }} ctx
 */
function connectDevice(ctx) {
  let request = null
  let stopped = false
  let timer = null

  const retry = (ms = 5000) => {
    clearTimeout(timer)
    if (!stopped) timer = setTimeout(connect, ms)
  }

  const post = (urlPath, body, cookie) => {
    const url = new URL(urlPath, ctx.baseUrl())
    const client = url.protocol === 'https:' ? https : http
    const data = JSON.stringify(body)
    const req = client.request({ host: url.hostname, port: url.port || undefined, path: url.pathname, method: 'POST', headers: { cookie, 'content-type': 'application/json', 'content-length': Buffer.byteLength(data) } }, (res) => res.resume())
    req.on('error', () => {})
    req.end(data)
  }

  async function connect() {
    if (stopped) return
    const config = ctx.config()
    if (!config.enabled || !config.folders.length) return
    const cookie = await ctx.cookie().catch(() => '')
    if (!cookie) return retry()
    const url = new URL('/api/device/stream', ctx.baseUrl())
    url.searchParams.set('id', config.id)
    url.searchParams.set('name', ctx.name)
    url.searchParams.set('platform', process.platform)
    url.searchParams.set('folders', JSON.stringify(config.folders))
    const client = url.protocol === 'https:' ? https : http
    request = client.get({ host: url.hostname, port: url.port || undefined, path: url.pathname + url.search, headers: { cookie } }, (res) => {
      if (res.statusCode !== 200) {
        res.resume()
        return retry(30_000)
      }
      res.setEncoding('utf8')
      let buffer = ''
      res.on('data', (chunk) => {
        buffer += chunk
        let end
        while ((end = buffer.indexOf('\n\n')) !== -1) {
          const block = buffer.slice(0, end)
          buffer = buffer.slice(end + 2)
          if (/^event: (.*)$/m.exec(block)?.[1] !== 'job') continue
          let job
          try {
            job = JSON.parse(/^data: (.*)$/m.exec(block)?.[1] ?? '')
          } catch {
            continue
          }
          runJob(job, ctx.config().folders, ctx.open).then((result) => post(`/api/device/jobs/${encodeURIComponent(job.id)}`, result, cookie))
        }
      })
      res.on('close', () => retry())
      res.on('error', () => retry())
    })
    request.on('error', () => retry())
  }

  return {
    start: connect,
    /** Nach einer Änderung der Einstellungen neu verbinden (z. B. andere Ordner oder ausgeschaltet). */
    restart() {
      if (request) request.destroy()
      request = null
      retry(200)
    },
    stop() {
      stopped = true
      clearTimeout(timer)
      if (request) request.destroy()
    },
  }
}

module.exports = { loadConfig, saveConfig, resolveShared, runJob, connectDevice }
