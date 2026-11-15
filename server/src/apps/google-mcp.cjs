// MCP-Server (stdio) für Gmail, Google Kalender und Google Drive. Läuft im Arbeitsrechner als `node -e <diese Datei>`
// (keine Datei im Container, kein neues Image) und spricht direkt mit Google. Ein Server für alle Google-Apps eines Bots:
// MYBOT_GOOGLE_TOKENS = {"gmail": "<Zugangstoken>", "gcal": …} (per Umgebung, nicht in der Befehlszeile).
// Mails senden und Termine löschen gibt es hier bewusst nicht: Das macht My Bot selbst, erst nach Jonas' Freigabe
// (Werkzeuge mail_senden und termin_loeschen in tools.ts). Der Server benutzt aus dieser Datei buildMime und sendMail.
'use strict'
const fs = require('fs')
const path = require('path')

const TIMEOUT_MS = 30_000
const MAX_TEXT = 30_000

function googleApi(token, base) {
  base = base || 'https://www.googleapis.com'
  return async function api(method, url, opts) {
    opts = opts || {}
    const u = new URL(base + url)
    for (const [k, v] of Object.entries(opts.query || {})) {
      if (v === undefined || v === null || v === '') continue
      for (const x of Array.isArray(v) ? v : [v]) u.searchParams.append(k, String(x))
    }
    const headers = { Authorization: 'Bearer ' + token }
    let body
    if (opts.json !== undefined) {
      headers['Content-Type'] = 'application/json'
      body = JSON.stringify(opts.json)
    } else if (opts.body !== undefined) {
      headers['Content-Type'] = opts.contentType
      body = opts.body
    }
    const res = await fetch(u, { method, headers, body, signal: AbortSignal.timeout(TIMEOUT_MS) })
    if (res.status === 401) throw new Error('Der Zugang zu Google ist abgelaufen. Sag Jonas, er soll den Auftrag einfach noch einmal geben.')
    if (!res.ok) {
      const data = await res.json().catch(() => ({}))
      throw new Error('Google antwortet mit ' + res.status + ': ' + ((data.error && data.error.message) || res.statusText))
    }
    if (opts.raw) return Buffer.from(await res.arrayBuffer())
    if (res.status === 204) return {}
    return res.json()
  }
}

const cut = (text, max) => (text.length > (max || MAX_TEXT) ? text.slice(0, max || MAX_TEXT) + '\n[… gekürzt]' : text)
const fromB64 = (data) => Buffer.from(String(data || '').replace(/-/g, '+').replace(/_/g, '/'), 'base64')
const safeName = (name) => String(name || 'datei').replace(/[\/\\\0]/g, '_').replace(/^\.+/, '_').slice(0, 150)

/** Freier Speicherort im Ordner des Bots (hängt bei Bedarf „ (2)“ an). */
function freePath(dir, name) {
  fs.mkdirSync(dir, { recursive: true })
  const ext = path.extname(name)
  const stem = name.slice(0, name.length - ext.length)
  let p = path.join(dir, name)
  for (let i = 2; fs.existsSync(p); i++) p = path.join(dir, stem + ' (' + i + ')' + ext)
  return p
}

// ---------- Gmail ----------

/** Kopfzeile mit Umlauten nach RFC 2047; Adressen bleiben lesbar, nur Namen werden kodiert. */
function encodeWord(v) {
  return /^[\x20-\x7e]*$/.test(v) ? v : '=?UTF-8?B?' + Buffer.from(v, 'utf8').toString('base64') + '?='
}
function encodeAddresses(list) {
  return String(list || '')
    .split(/[,;]/)
    .map((a) => a.trim())
    .filter(Boolean)
    .map((a) => {
      const m = /^"?(.*?)"?\s*<([^>]+)>$/.exec(a)
      return m && m[1] ? encodeWord(m[1]) + ' <' + m[2] + '>' : a
    })
    .join(', ')
}

/** Baut eine Mail (Text, UTF-8) im Format, das Gmail erwartet (base64url). */
function buildMime(mail) {
  const lines = ['To: ' + encodeAddresses(mail.an)]
  if (mail.cc) lines.push('Cc: ' + encodeAddresses(mail.cc))
  lines.push('Subject: ' + encodeWord(String(mail.betreff || '')))
  if (mail.inReplyTo) {
    lines.push('In-Reply-To: ' + mail.inReplyTo)
    lines.push('References: ' + (mail.references ? mail.references + ' ' : '') + mail.inReplyTo)
  }
  lines.push('MIME-Version: 1.0', 'Content-Type: text/plain; charset=UTF-8', 'Content-Transfer-Encoding: base64')
  const body = Buffer.from(String(mail.text || ''), 'utf8').toString('base64').replace(/.{76}/g, '$&\r\n')
  return Buffer.from(lines.join('\r\n') + '\r\n\r\n' + body, 'utf8').toString('base64url')
}

/**
 * Weiterleitung mit allem Drum und Dran: Die Originalmail (Formatierung, Bilder, Anhänge) wird unverändert als Teil
 * in eine neue Mail gelegt, davor ein kurzer Text mit Begleitsatz und den Angaben der Originalmail wie bei Gmail.
 */
function buildForward(raw, mail) {
  const text = raw.toString('latin1')
  const split = text.search(/\r?\n\r?\n/)
  const head = split < 0 ? text : text.slice(0, split)
  const body = split < 0 ? '' : text.slice(split).replace(/^\r?\n\r?\n/, '')
  // Kopfzeilen entfalten (Fortsetzungszeilen beginnen mit Leerraum)
  const headers = {}
  for (const line of head.replace(/\r?\n[ \t]+/g, ' ').split(/\r?\n/)) {
    const i = line.indexOf(':')
    if (i > 0) headers[line.slice(0, i).trim().toLowerCase()] ??= line.slice(i + 1).trim()
  }
  const decodeWords = (v) =>
    String(v || '').replace(/=\?([^?]+)\?([bq])\?([^?]*)\?=/gi, (_, cs, enc, data) => {
      try {
        const buf = enc.toLowerCase() === 'b' ? Buffer.from(data, 'base64') : Buffer.from(data.replace(/_/g, ' ').replace(/=([0-9a-f]{2})/gi, (_, h) => String.fromCharCode(parseInt(h, 16))), 'latin1')
        return new TextDecoder(/utf-?8/i.test(cs) ? 'utf-8' : 'latin1').decode(buf)
      } catch {
        return data
      }
    })
  const subject = decodeWords(headers.subject)
  const intro = [
    ...(mail.text ? [mail.text, ''] : []),
    '---------- Weitergeleitete Nachricht ---------',
    'Von: ' + decodeWords(headers.from),
    ...(headers.date ? ['Datum: ' + headers.date] : []),
    'Betreff: ' + subject,
    'An: ' + decodeWords(headers.to),
    ...(headers.cc ? ['Cc: ' + decodeWords(headers.cc)] : []),
    '',
  ].join('\r\n')
  const boundary = 'mybot-fwd-' + Math.random().toString(36).slice(2) + Date.now().toString(36)
  const lines = ['To: ' + encodeAddresses(mail.an)]
  if (mail.cc) lines.push('Cc: ' + encodeAddresses(mail.cc))
  lines.push('Subject: ' + encodeWord(String(mail.betreff || (/^(fwd?|wg):/i.test(subject) ? subject : 'Fwd: ' + subject))))
  lines.push('MIME-Version: 1.0', 'Content-Type: multipart/mixed; boundary="' + boundary + '"')
  const inner = ['Content-Type: ' + (headers['content-type'] || 'text/plain; charset=us-ascii')]
  if (headers['content-transfer-encoding']) inner.push('Content-Transfer-Encoding: ' + headers['content-transfer-encoding'])
  const out = [
    lines.join('\r\n'),
    '',
    '--' + boundary,
    'Content-Type: text/plain; charset=UTF-8',
    'Content-Transfer-Encoding: base64',
    '',
    Buffer.from(intro, 'utf8').toString('base64').replace(/.{76}/g, '$&\r\n'),
    '--' + boundary,
    inner.join('\r\n'),
    '',
    '',
  ].join('\r\n')
  // Der Inhalt der Originalmail bleibt Byte für Byte erhalten
  return Buffer.concat([Buffer.from(out, 'utf8'), Buffer.from(body, 'latin1'), Buffer.from('\r\n--' + boundary + '--\r\n', 'utf8')])
}

/** Leitet eine Mail weiter (nur der Server ruft das auf, nach Jonas' Freigabe). Große Mails über den Upload-Weg von Gmail. */
async function forwardMail(token, mail, base) {
  const api = googleApi(token, base)
  const orig = await api('GET', '/gmail/v1/users/me/messages/' + encodeURIComponent(mail.weiterleiten), { query: { format: 'raw' } })
  const raw = fromB64(orig.raw)
  const message = buildForward(raw, mail)
  const sent = await api('POST', '/upload/gmail/v1/users/me/messages/send', { query: { uploadType: 'media' }, body: message, contentType: 'message/rfc822' })
  return sent.id
}

const header = (msg, name) => {
  const h = ((msg.payload && msg.payload.headers) || []).find((x) => x.name.toLowerCase() === name.toLowerCase())
  return h ? h.value : ''
}

/** Angaben für eine Antwort im selben Verlauf (Betreff mit „Re:“, Verweise auf die Originalmail). */
async function replyInfo(api, id) {
  const orig = await api('GET', '/gmail/v1/users/me/messages/' + encodeURIComponent(id), {
    query: { format: 'metadata', metadataHeaders: ['Message-ID', 'References', 'Subject'] },
  })
  const subject = header(orig, 'Subject')
  return {
    threadId: orig.threadId,
    inReplyTo: header(orig, 'Message-ID'),
    references: header(orig, 'References'),
    subject: /^re:/i.test(subject) ? subject : 'Re: ' + subject,
  }
}

async function prepareMail(api, mail) {
  const m = Object.assign({}, mail)
  let threadId
  if (mail.antwort_auf) {
    const info = await replyInfo(api, mail.antwort_auf)
    threadId = info.threadId
    m.inReplyTo = info.inReplyTo
    m.references = info.references
    if (!m.betreff) m.betreff = info.subject
  }
  return { raw: buildMime(m), threadId }
}

/** Sendet eine Mail (nur der Server ruft das auf, nach Jonas' Freigabe). */
async function sendMail(token, mail, base) {
  const api = googleApi(token, base)
  const message = await prepareMail(api, mail)
  const sent = await api('POST', '/gmail/v1/users/me/messages/send', { json: message })
  return sent.id
}

function htmlToText(html) {
  return html
    .replace(/<(style|script)[\s\S]*?<\/\1>/gi, '')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|tr|li|h\d)>/gi, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/[ \t]+/g, ' ')
    .replace(/\n\s*\n\s*\n+/g, '\n\n')
    .trim()
}

/** Text und Anhänge einer Mail. */
function mailContent(msg) {
  const plain = []
  const html = []
  const files = []
  const walk = (part) => {
    if (!part) return
    if (part.filename) files.push({ name: part.filename, id: part.body && part.body.attachmentId, size: (part.body && part.body.size) || 0 })
    else if (part.mimeType === 'text/plain' && part.body && part.body.data) plain.push(fromB64(part.body.data).toString('utf8'))
    else if (part.mimeType === 'text/html' && part.body && part.body.data) html.push(fromB64(part.body.data).toString('utf8'))
    for (const p of part.parts || []) walk(p)
  }
  walk(msg.payload)
  const text = plain.length ? plain.join('\n') : htmlToText(html.join('\n'))
  return { text: text.trim(), files }
}

const kb = (n) => (n >= 1024 * 1024 ? (n / 1024 / 1024).toFixed(1) + ' MB' : Math.max(1, Math.round(n / 1024)) + ' KB')

function mailHead(msg) {
  const unread = (msg.labelIds || []).includes('UNREAD') ? ' [ungelesen]' : ''
  return [
    'id: ' + msg.id + ' · Verlauf: ' + msg.threadId + unread,
    'Von: ' + header(msg, 'From'),
    'An: ' + header(msg, 'To') + (header(msg, 'Cc') ? ' · Cc: ' + header(msg, 'Cc') : ''),
    'Datum: ' + header(msg, 'Date'),
    'Betreff: ' + header(msg, 'Subject'),
  ].join('\n')
}

const gmailTools = (api) => [
  {
    name: 'gmail_suchen',
    description:
      'Sucht Mails in Jonas\' Gmail. Suche wie im Gmail-Suchfeld, z. B. „is:unread“, „from:anna newer_than:7d“, „Rechnung has:attachment“. Leer = neueste Mails im Posteingang.',
    inputSchema: {
      type: 'object',
      properties: { suche: { type: 'string' }, anzahl: { type: 'number', description: 'Höchstens so viele Mails (Standard 10, höchstens 30).' } },
    },
    run: async (a) => {
      const max = Math.min(Math.max(Number(a.anzahl) || 10, 1), 30)
      const list = await api('GET', '/gmail/v1/users/me/messages', { query: { q: a.suche || 'in:inbox', maxResults: max } })
      const ids = (list.messages || []).map((m) => m.id)
      if (!ids.length) return 'Keine Mails gefunden.'
      const msgs = await Promise.all(
        ids.map((id) =>
          api('GET', '/gmail/v1/users/me/messages/' + id, { query: { format: 'metadata', metadataHeaders: ['From', 'To', 'Subject', 'Date'] } }),
        ),
      )
      return msgs.map((m) => mailHead(m) + '\nVorschau: ' + (m.snippet || '')).join('\n\n')
    },
  },
  {
    name: 'gmail_lesen',
    description: 'Liest eine Mail vollständig (Text und Liste der Anhänge).',
    inputSchema: { type: 'object', properties: { id: { type: 'string', description: 'id aus gmail_suchen' } }, required: ['id'] },
    run: async (a) => {
      const msg = await api('GET', '/gmail/v1/users/me/messages/' + encodeURIComponent(a.id), { query: { format: 'full' } })
      const c = mailContent(msg)
      const files = c.files.length ? '\nAnhänge: ' + c.files.map((f) => f.name + ' (' + kb(f.size) + ')').join(', ') : ''
      return mailHead(msg) + files + '\n\n' + cut(c.text || '(kein Text)')
    },
  },
  {
    name: 'gmail_verlauf',
    description: 'Liest einen ganzen Mailverlauf (alle Mails einer Unterhaltung).',
    inputSchema: { type: 'object', properties: { verlauf: { type: 'string', description: 'Verlauf-id aus gmail_suchen' } }, required: ['verlauf'] },
    run: async (a) => {
      const thread = await api('GET', '/gmail/v1/users/me/threads/' + encodeURIComponent(a.verlauf), { query: { format: 'full' } })
      const parts = (thread.messages || []).map((m) => mailHead(m) + '\n\n' + cut(mailContent(m).text || '(kein Text)', 6000))
      return cut(parts.join('\n\n----------\n\n'))
    },
  },
  {
    name: 'gmail_anhang_speichern',
    description: 'Speichert die Anhänge einer Mail in deinem Ordner (Unterordner Gmail-Anhänge), damit du sie öffnen kannst.',
    inputSchema: {
      type: 'object',
      properties: { id: { type: 'string', description: 'id der Mail' }, name: { type: 'string', description: 'Nur diesen Anhang (Dateiname); leer = alle.' } },
      required: ['id'],
    },
    run: async (a) => {
      const msg = await api('GET', '/gmail/v1/users/me/messages/' + encodeURIComponent(a.id), { query: { format: 'full' } })
      const files = mailContent(msg).files.filter((f) => f.id && (!a.name || f.name === a.name))
      if (!files.length) return 'Keine passenden Anhänge.'
      const saved = []
      for (const f of files) {
        const data = await api('GET', '/gmail/v1/users/me/messages/' + encodeURIComponent(a.id) + '/attachments/' + f.id)
        const p = freePath(path.join(process.cwd(), 'Gmail-Anhänge'), safeName(f.name))
        fs.writeFileSync(p, fromB64(data.data))
        saved.push(path.relative(process.cwd(), p))
      }
      return 'Gespeichert: ' + saved.join(', ')
    },
  },
  {
    name: 'gmail_entwurf',
    description:
      'Legt einen Mail-Entwurf in Jonas\' Gmail an (wird NICHT gesendet). Für eine Antwort im selben Verlauf gib antwort_auf an (id der Mail). Zum Senden: mail_senden.',
    inputSchema: {
      type: 'object',
      properties: {
        an: { type: 'string', description: 'Empfänger, mehrere mit Komma' },
        betreff: { type: 'string', description: 'Bei Antworten leer lassen = „Re: …“' },
        text: { type: 'string' },
        cc: { type: 'string' },
        antwort_auf: { type: 'string' },
      },
      required: ['an', 'text'],
    },
    run: async (a) => {
      const message = await prepareMail(api, a)
      const draft = await api('POST', '/gmail/v1/users/me/drafts', { json: { message } })
      return 'Entwurf gespeichert (id ' + draft.id + '). Jonas findet ihn in Gmail unter „Entwürfe“.'
    },
  },
  {
    name: 'gmail_markieren',
    description: 'Markiert Mails als gelesen/ungelesen, archiviert sie (aus dem Posteingang, nicht gelöscht) oder setzt/entfernt den Stern.',
    inputSchema: {
      type: 'object',
      properties: {
        ids: { type: 'string', description: 'Eine oder mehrere Mail-ids, mit Komma getrennt' },
        gelesen: { type: 'boolean' },
        archivieren: { type: 'boolean' },
        stern: { type: 'boolean' },
      },
      required: ['ids'],
    },
    run: async (a) => {
      const add = []
      const remove = []
      if (a.gelesen === true) remove.push('UNREAD')
      if (a.gelesen === false) add.push('UNREAD')
      if (a.archivieren === true) remove.push('INBOX')
      if (a.archivieren === false) add.push('INBOX')
      if (a.stern === true) add.push('STARRED')
      if (a.stern === false) remove.push('STARRED')
      if (!add.length && !remove.length) return 'Nichts zu ändern: gib gelesen, archivieren oder stern an.'
      const ids = String(a.ids).split(/[,\s]+/).filter(Boolean)
      await api('POST', '/gmail/v1/users/me/messages/batchModify', { json: { ids, addLabelIds: add, removeLabelIds: remove } })
      return ids.length + ' Mail(s) geändert.'
    },
  },
]

// ---------- Kalender ----------

/** Abstand einer Zeitzone zu UTC in ms zu einem Zeitpunkt. */
function tzOffset(ms, tz) {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: tz,
    hourCycle: 'h23',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  }).formatToParts(new Date(ms))
  const get = (t) => Number(parts.find((p) => p.type === t).value)
  return Date.UTC(get('year'), get('month') - 1, get('day'), get('hour'), get('minute'), get('second')) - Math.floor(ms / 1000) * 1000
}

const DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/
const LOCAL_RE = /^(\d{4})-(\d{2})-(\d{2})[T ](\d{1,2}):(\d{2})(?::(\d{2}))?$/

/** „2026-10-08T14:00“ (Ortszeit der Zeitzone) oder ISO mit Zeitzone → Zeitpunkt in ms. */
function parseLocal(value, tz) {
  const v = String(value).trim()
  const d = DATE_RE.exec(v)
  const m = LOCAL_RE.exec(v) || (d ? [v, d[1], d[2], d[3], '0', '0', '0'] : null)
  if (!m) {
    const t = Date.parse(v)
    if (Number.isNaN(t)) throw new Error('Unbekanntes Datum „' + v + '“. Bitte wie 2026-10-08 oder 2026-10-08T14:00.')
    return t
  }
  const guess = Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +(m[6] || 0))
  const first = guess - tzOffset(guess, tz)
  return guess - tzOffset(first, tz)
}

const addDays = (date, n) => {
  const d = new Date(date + 'T00:00:00Z')
  d.setUTCDate(d.getUTCDate() + n)
  return d.toISOString().slice(0, 10)
}

function formatWhen(ev, tz) {
  const day = (ms) => new Intl.DateTimeFormat('de-DE', { timeZone: tz, weekday: 'short', day: '2-digit', month: '2-digit', year: 'numeric' }).format(ms)
  const time = (ms) => new Intl.DateTimeFormat('de-DE', { timeZone: tz, hour: '2-digit', minute: '2-digit' }).format(ms)
  if (ev.start.date) {
    const last = addDays(ev.end.date, -1)
    const s = day(Date.parse(ev.start.date + 'T12:00:00Z'))
    return last === ev.start.date ? s + ' (ganztägig)' : s + ' bis ' + day(Date.parse(last + 'T12:00:00Z')) + ' (ganztägig)'
  }
  const s = Date.parse(ev.start.dateTime)
  const e = Date.parse(ev.end.dateTime)
  return day(s) + ' ' + time(s) + '–' + (day(s) === day(e) ? '' : day(e) + ' ') + time(e)
}

const gcalTools = (api) => {
  let zone
  // Zeitzone aus der Kalenderliste: calendars/primary bräuchte eine weitere Berechtigung (calendar.readonly)
  const timeZone = async () =>
    (zone = zone || ((await api('GET', '/calendar/v3/users/me/calendarList', { query: { minAccessRole: 'owner' } })).items || []).find((c) => c.primary)?.timeZone || 'Europe/Berlin')
  const calId = (k) => encodeURIComponent(k || 'primary')

  /** Start/Ende eines Termins aus den Angaben des Bots. */
  async function times(start, ende) {
    const tz = await timeZone()
    if (DATE_RE.test(String(start).trim())) {
      const s = String(start).trim()
      const e = ende && DATE_RE.test(String(ende).trim()) ? String(ende).trim() : s
      return { start: { date: s }, end: { date: addDays(e, 1) } }
    }
    const s = parseLocal(start, tz)
    const e = ende ? parseLocal(ende, tz) : s + 60 * 60_000
    if (e <= s) throw new Error('Das Ende liegt vor dem Anfang.')
    return { start: { dateTime: new Date(s).toISOString(), timeZone: tz }, end: { dateTime: new Date(e).toISOString(), timeZone: tz } }
  }

  const line = (ev, tz, calName, cal) =>
    formatWhen(ev, tz) + ' · ' + (ev.summary || '(ohne Titel)') + (ev.location ? ' · Ort: ' + ev.location : '') + (calName ? ' · Kalender: ' + calName : '') +
    '\n  id: ' + ev.id + (cal && cal !== 'primary' ? ' · kalender: ' + cal : '')

  return [
    {
      name: 'kalender_termine',
      description:
        'Zeigt Jonas\' Termine aus allen seinen Kalendern. Zeiten als Ortszeit, z. B. von „2026-10-08“ bis „2026-10-12“ oder mit Uhrzeit „2026-10-08T14:00“. Ohne Angabe: die nächsten 7 Tage.',
      inputSchema: {
        type: 'object',
        properties: { von: { type: 'string' }, bis: { type: 'string' }, suche: { type: 'string', description: 'Nur Termine mit diesem Text' } },
      },
      run: async (a) => {
        const tz = await timeZone()
        const from = a.von ? parseLocal(a.von, tz) : Date.now()
        const to = a.bis ? (DATE_RE.test(String(a.bis).trim()) ? parseLocal(addDays(String(a.bis).trim(), 1), tz) : parseLocal(a.bis, tz)) : from + 7 * 86_400_000
        const cals = ((await api('GET', '/calendar/v3/users/me/calendarList')).items || []).filter((c) => c.primary || c.selected)
        const found = []
        for (const c of cals) {
          const res = await api('GET', '/calendar/v3/calendars/' + encodeURIComponent(c.id) + '/events', {
            query: { timeMin: new Date(from).toISOString(), timeMax: new Date(to).toISOString(), singleEvents: 'true', orderBy: 'startTime', q: a.suche, maxResults: 100 },
          }).catch(() => ({ items: [] }))
          for (const ev of res.items || []) found.push({ ev, cal: c.primary ? 'primary' : c.id, name: cals.length > 1 ? c.summaryOverride || c.summary : '' })
        }
        if (!found.length) return 'Keine Termine in diesem Zeitraum.'
        const at = (x) => Date.parse(x.ev.start.dateTime || x.ev.start.date + 'T00:00:00Z')
        found.sort((x, y) => at(x) - at(y))
        return 'Zeitzone: ' + tz + '\n' + found.map((x) => line(x.ev, tz, x.name, x.cal)).join('\n')
      },
    },
    {
      name: 'kalender_eintragen',
      description:
        'Trägt einen Termin in Jonas\' Kalender ein (ohne Einladungen an andere). Start als Ortszeit „2026-10-08T14:00“; nur ein Datum = ganztägig (ende dann = letzter Tag). Ohne ende: 1 Stunde.',
      inputSchema: {
        type: 'object',
        properties: {
          titel: { type: 'string' },
          start: { type: 'string' },
          ende: { type: 'string' },
          ort: { type: 'string' },
          beschreibung: { type: 'string' },
          kalender: { type: 'string', description: 'Leer = Hauptkalender' },
        },
        required: ['titel', 'start'],
      },
      run: async (a) => {
        const tz = await timeZone()
        const body = Object.assign({ summary: a.titel, location: a.ort || undefined, description: a.beschreibung || undefined }, await times(a.start, a.ende))
        const ev = await api('POST', '/calendar/v3/calendars/' + calId(a.kalender) + '/events', { query: { sendUpdates: 'none' }, json: body })
        return 'Eingetragen: ' + line(ev, tz, '', a.kalender)
      },
    },
    {
      name: 'kalender_aendern',
      description: 'Ändert einen Termin (nur die angegebenen Felder). Verschiebst du nur den Start, bleibt die Dauer gleich.',
      inputSchema: {
        type: 'object',
        properties: {
          id: { type: 'string' },
          kalender: { type: 'string' },
          titel: { type: 'string' },
          start: { type: 'string' },
          ende: { type: 'string' },
          ort: { type: 'string' },
          beschreibung: { type: 'string' },
        },
        required: ['id'],
      },
      run: async (a) => {
        const tz = await timeZone()
        const url = '/calendar/v3/calendars/' + calId(a.kalender) + '/events/' + encodeURIComponent(a.id)
        const ev = await api('GET', url)
        const patch = {}
        if (a.titel) patch.summary = a.titel
        if (a.ort !== undefined) patch.location = a.ort
        if (a.beschreibung !== undefined) patch.description = a.beschreibung
        if (a.start || a.ende) {
          let ende = a.ende
          if (a.start && !a.ende) {
            // Dauer beibehalten
            if (ev.start.date) ende = addDays(String(a.start).trim().slice(0, 10), Math.round((Date.parse(ev.end.date) - Date.parse(ev.start.date)) / 86_400_000) - 1)
            else ende = new Date(parseLocal(a.start, tz) + (Date.parse(ev.end.dateTime) - Date.parse(ev.start.dateTime))).toISOString()
          }
          Object.assign(patch, await times(a.start || (ev.start.dateTime || ev.start.date), ende))
        }
        const updated = await api('PATCH', url, { query: { sendUpdates: 'none' }, json: patch })
        return 'Geändert: ' + line(updated, tz, '', a.kalender)
      },
    },
  ]
}

// ---------- Drive ----------

const EXPORTS = {
  'application/vnd.google-apps.document': ['text/plain', 'Google-Dokument'],
  'application/vnd.google-apps.spreadsheet': ['text/csv', 'Google-Tabelle (nur erstes Blatt)'],
  'application/vnd.google-apps.presentation': ['text/plain', 'Google-Präsentation'],
}
const TEXTUAL = /^(text\/|application\/(json|xml|csv|javascript|x-yaml))/

const gdriveTools = (api) => [
  {
    name: 'drive_suchen',
    description: 'Sucht Dateien in Jonas\' Google Drive nach Name oder Inhalt. Leer = zuletzt geänderte Dateien.',
    inputSchema: { type: 'object', properties: { suche: { type: 'string' }, anzahl: { type: 'number', description: 'Standard 15, höchstens 50' } } },
    run: async (a) => {
      const term = String(a.suche || '').trim().replace(/\\/g, '\\\\').replace(/'/g, "\\'")
      const res = await api('GET', '/drive/v3/files', {
        query: {
          q: 'trashed = false' + (term ? " and (name contains '" + term + "' or fullText contains '" + term + "')" : ''),
          orderBy: term ? undefined : 'modifiedTime desc',
          pageSize: Math.min(Math.max(Number(a.anzahl) || 15, 1), 50),
          fields: 'files(id,name,mimeType,modifiedTime,size,webViewLink)',
          supportsAllDrives: 'true',
          includeItemsFromAllDrives: 'true',
        },
      })
      const files = res.files || []
      if (!files.length) return 'Keine Dateien gefunden.'
      return files
        .map((f) => f.name + ' · ' + (EXPORTS[f.mimeType] ? EXPORTS[f.mimeType][1] : f.mimeType) + ' · geändert ' + String(f.modifiedTime).slice(0, 10) + (f.size ? ' · ' + kb(Number(f.size)) : '') + '\n  id: ' + f.id + ' · ' + f.webViewLink)
        .join('\n')
    },
  },
  {
    name: 'drive_lesen',
    description:
      'Liest eine Datei aus Drive: Google-Dokumente, -Tabellen und Textdateien kommen als Text zurück; andere Dateien (PDF, Bilder, Word …) werden in deinem Ordner unter Drive/ gespeichert.',
    inputSchema: { type: 'object', properties: { id: { type: 'string' } }, required: ['id'] },
    run: async (a) => {
      const id = encodeURIComponent(a.id)
      const meta = await api('GET', '/drive/v3/files/' + id, { query: { fields: 'id,name,mimeType,size', supportsAllDrives: 'true' } })
      const exp = EXPORTS[meta.mimeType]
      if (exp) return meta.name + ' (' + exp[1] + '):\n\n' + cut((await api('GET', '/drive/v3/files/' + id + '/export', { query: { mimeType: exp[0] }, raw: true })).toString('utf8'))
      if (String(meta.mimeType).startsWith('application/vnd.google-apps.')) return meta.name + ' ist ein Google-Format, das sich nicht als Datei lesen lässt (' + meta.mimeType + ').'
      if (Number(meta.size) > 50 * 1024 * 1024) return meta.name + ' ist zu groß (' + kb(Number(meta.size)) + ').'
      const data = await api('GET', '/drive/v3/files/' + id, { query: { alt: 'media', supportsAllDrives: 'true' }, raw: true })
      if (TEXTUAL.test(meta.mimeType) && data.length < 2 * 1024 * 1024) return meta.name + ':\n\n' + cut(data.toString('utf8'))
      const p = freePath(path.join(process.cwd(), 'Drive'), safeName(meta.name))
      fs.writeFileSync(p, data)
      return meta.name + ' gespeichert unter ' + path.relative(process.cwd(), p) + ' (' + kb(data.length) + '). Öffne sie mit deinen eigenen Werkzeugen.'
    },
  },
  {
    name: 'drive_hochladen',
    description: 'Lädt eine Datei aus deinem Ordner in Jonas\' Google Drive hoch und gibt den Link zurück. als_google_doc wandelt Text/Word in ein Google-Dokument um.',
    inputSchema: {
      type: 'object',
      properties: {
        pfad: { type: 'string', description: 'Pfad der Datei in deinem Ordner' },
        name: { type: 'string', description: 'Name in Drive (Standard: Dateiname)' },
        ordner: { type: 'string', description: 'id eines Drive-Ordners (leer = Hauptordner)' },
        als_google_doc: { type: 'boolean' },
      },
      required: ['pfad'],
    },
    run: async (a) => {
      const file = path.resolve(process.cwd(), String(a.pfad))
      if (!fs.existsSync(file) || !fs.statSync(file).isFile()) return 'Datei nicht gefunden: ' + a.pfad
      const data = fs.readFileSync(file)
      if (data.length > 50 * 1024 * 1024) return 'Die Datei ist zu groß (höchstens 50 MB).'
      const meta = { name: a.name || path.basename(file) }
      if (a.ordner) meta.parents = [a.ordner]
      if (a.als_google_doc) meta.mimeType = 'application/vnd.google-apps.document'
      const boundary = 'mybot' + Date.now().toString(36)
      const body = Buffer.concat([
        Buffer.from('--' + boundary + '\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n' + JSON.stringify(meta) + '\r\n--' + boundary + '\r\nContent-Type: application/octet-stream\r\n\r\n'),
        data,
        Buffer.from('\r\n--' + boundary + '--'),
      ])
      const up = await api('POST', '/upload/drive/v3/files', {
        query: { uploadType: 'multipart', fields: 'id,name,webViewLink', supportsAllDrives: 'true' },
        body,
        contentType: 'multipart/related; boundary=' + boundary,
      })
      return 'Hochgeladen: ' + up.name + ' · ' + up.webViewLink
    },
  },
]

const TOOLS = { gmail: gmailTools, gcal: gcalTools, gdrive: gdriveTools }

/** Die Werkzeuge einer Google-App (für Tests und den MCP-Server). */
function toolsFor(app, token, base) {
  const make = TOOLS[app]
  return make ? make(googleApi(token, base)) : []
}

// ---------- MCP über stdin/stdout ----------

function serve(tokens) {
  // Werkzeuge, die Jonas in My Bot abgeschaltet hat, gibt es hier gar nicht
  let blocked = []
  try {
    blocked = JSON.parse(process.env.MYBOT_BLOCKED || '[]')
  } catch {}
  const tools = Object.entries(tokens)
    .flatMap(([app, token]) => toolsFor(app, token, process.env.GOOGLE_API_BASE))
    .filter((t) => !blocked.includes(t.name))
  const send = (m) => process.stdout.write(JSON.stringify(m) + '\n')
  const handle = async (m) => {
    const ok = (result) => send({ jsonrpc: '2.0', id: m.id, result })
    const text = (t, isError) => ok({ content: [{ type: 'text', text: t }], isError: !!isError })
    if (m.method === 'initialize')
      return ok({ protocolVersion: (m.params && m.params.protocolVersion) || '2025-06-18', capabilities: { tools: {} }, serverInfo: { name: 'google', version: '1' } })
    if (m.method === 'tools/list') return ok({ tools: tools.map((t) => ({ name: t.name, description: t.description, inputSchema: t.inputSchema })) })
    if (m.method === 'ping') return ok({})
    if (m.method !== 'tools/call') return send({ jsonrpc: '2.0', id: m.id, error: { code: -32601, message: 'unbekannt' } })
    const tool = tools.find((t) => t.name === (m.params && m.params.name))
    let args = (m.params && m.params.arguments) || {}
    if (typeof args === 'string') {
      try {
        args = JSON.parse(args)
      } catch {
        args = {}
      }
    }
    if (!tool) return text('Unbekanntes Werkzeug.', true)
    const missing = (tool.inputSchema.required || []).filter((k) => !String(args[k] == null ? '' : args[k]).trim())
    if (missing.length) return text('Es fehlt: ' + missing.join(', '), true)
    try {
      text(await tool.run(args))
    } catch (e) {
      text(e && e.message ? e.message : String(e), true)
    }
  }
  let buf = ''
  process.stdin.on('data', (d) => {
    buf += d
    let i
    while ((i = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, i).trim()
      buf = buf.slice(i + 1)
      if (!line) continue
      let m
      try {
        m = JSON.parse(line)
      } catch {
        continue
      }
      if (m.id !== undefined) handle(m)
    }
  })
}

if (typeof module !== 'undefined') module.exports = { buildMime, buildForward, forwardMail, sendMail, toolsFor, parseLocal, googleApi }
if (process.env.MYBOT_GOOGLE_TOKENS) serve(JSON.parse(process.env.MYBOT_GOOGLE_TOKENS))
