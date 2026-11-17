import Fastify, { type FastifyReply, type FastifyRequest } from 'fastify'
import fastifyStatic from '@fastify/static'
import net from 'node:net'
import { randomUUID } from 'node:crypto'
import { createReadStream, existsSync, mkdirSync, readdirSync, realpathSync, statSync } from 'node:fs'
import { basename, isAbsolute, join, relative, resolve, sep } from 'node:path'
import { db, type Bot, type Chat, type Message, type Routine, type Section } from './db.js'
import { providers } from './providers/index.js'
import { MEMORY_LIMIT, SHARED_DIR, USER_MEMORY_LIMIT, deleteBotFiles, readMemory, readUserMemory, workspaceDir, writeMemory, writeUserMemory } from './memory.js'
import { isRunning, markInterrupted, runningChatIds, snapshot, startRound, stopRun, subscribe } from './runs.js'
import { maintenanceRunning, underMaintenance } from './maintenance.js'
import { createRoutine, publicUrl, rescheduleClockRoutines, routineView, updateRoutine } from './routines.js'
import { runRoutine, startScheduler, triggerRoutine } from './scheduler.js'
import { startTriggers } from './triggers.js'
import { notionTasks, setNotionTasksLink } from './notionTasks.js'
import { primaryBotId, proactiveMinutes, runProactiveRound, setPrimaryBot, setProactiveMinutes, startProactive } from './proactive.js'
import { bus, changed, trackUi, noteDesktopActivity } from './events.js'
import { accentColor, addApprovalRule, TOP_BOT_SIZE, topBotSize, applyTimeZone, approvalRules, suggestMailRule, MAX_APPROVAL_RULES, rememberedModel, setSetting, systemTimeZone, timeZone, userName, validAccentColor, validTimeZone } from './settings.js'
import { answerQuestion, toggleReaction } from './questions.js'
import { fillLogin, inspectLogin, parseLogin, setLoginStatus } from './logins.js'
import { lastUpdate, packageStates, runUpdatesOnce, startUpdates, updateActive } from './updates.js'
import { allSkills, createSkill, deleteSkill, parseSkillCall, skillInstruction, updateSkill } from './skills.js'
import { usageView } from './usage.js'
import { deletePage, getPage, listPages, updatePage } from './pages.js'
import { deleteVaultEntry, importCsv, listVault, loginsFor, saveVaultEntry, valuesFor, vaultLogin, type VaultInput } from './vault.js'
import { deleteMessage, prepareEdit, prepareRetry } from './messageEdits.js'
import { chatMessages } from './chatMessages.js'
import { findMentions, saveFollowUp } from './orchestrator.js'
import { recentTimings } from './timing.js'
import { markDone, today, type TodayNotice } from './today.js'
import { backupNotice, backupStatus } from './backup.js'
import { diskNotice, storageInfo } from './storage.js'
import { linkPreview } from './linkPreview.js'
import { desktopUpdates } from './desktopUpdate.js'
import { onboardingInstruction, readAvatar, removeAvatar, saveAvatar } from './profile.js'
import { demoInstruction, demoOf, startDemo, stopDemo } from './demo.js'
import { plainText, search } from './search.js'
import { appToken, checkAvailability, disconnect, finishConnect, listApps, setAppBots, startConnect, toolsOfApp } from './apps/store.js'
import { setDisabledTools } from './apps/tools.js'
import { gmailAddress, runAction, type ApprovalAction } from './apps/google.js'
import { exportChat, exportFileName } from './chatExport.js'
import { plusAddress, plusQuery } from './mailAddress.js'
import { appIcon } from './apps/icons.js'
import { botsOfChat, dmChatOf, replaceGroupMember, setGroupMember } from './chats.js'
import {
  MAX_FILES_PER_MESSAGE, MAX_UPLOAD_BYTES, cleanupOldUploads, deliver, isAttached, isInline, mimeOf, removeChatUploads,
  removeUpload, resolveBotFile, saveUpload, uploadFile, uploadInfo, type Attachment,
} from './uploads.js'
import { DictationError, MAX_DICTATION_BYTES, MAX_DICTATION_SECONDS, decodePrompt, isWav, transcribe } from './dictation.js'
import { cleanupStaleRuns, computerLimits, computerReady, hostLimits, setComputerLimits, computerStatus, containerExecutor, restartComputer, setupComputer } from './computer.js'
import { hostExecutor } from './providers/cli.js'
import { TOKEN, cookieToken, shareKey, shareKeyOk, tokenOk, vncPassword, webhookKeyOk } from './auth.js'
import { createPairCode, redeemPairCode } from './pairing.js'
import { createSession, listSessions, removeOtherSessions, removeSession, renameSession, sessionOf } from './deviceSessions.js'
import { finishGoogleLogin, googleConfig, startGoogleLogin, type LoginMode } from './google.js'
import { botIconPng } from './botIcon.js'
import { addSubscription, hasSubscription, parseSubscription, removeSubscription, vapidPublicKey } from './push.js'
import { voiceInstruction } from './prompt.js'
import { connectDevice, connectedDevices, finishJob } from './device.js'
import { cleanupOrphanProfiles, ensureScreen, releaseScreen, sleepIdleScreens, slotOf, watchScreen, wsPortOf } from './screens.js'

const PORT = Number(process.env.PORT || 3001)

const app = Fastify({ logger: { level: 'info' } })

const now = () => Date.now()
const one = <T>(sql: string, ...params: any[]) => db.prepare(sql).get(...params) as T | undefined
const all = <T>(sql: string, ...params: any[]) => db.prepare(sql).all(...params) as T[]
const run = (sql: string, ...params: any[]) => db.prepare(sql).run(...params)

// ---------- Anmeldung ----------
// Die Bots laufen in einem Container, der den Server über host.docker.internal erreichen kann. Damit sie die API nicht
// benutzen können, verlangt der Server einen geheimen Schlüssel (data/token, siehe auth.ts), den nur dein Browser per Cookie kennt.

app.addHook('onRequest', async (req, reply) => {
  if (!req.url.startsWith('/api/') || req.url.startsWith('/api/login')) return
  // Rückleitung nach der Anmeldung bei einer App: kommt evtl. aus einem anderen Browser (z. B. aus der Desktop-App heraus geöffnet),
  // abgesichert über den einmaligen state-Wert der Anmeldung
  if (req.url.startsWith('/api/apps/callback')) return
  // Routinen „per Link“: abgesichert über den Schlüssel im Link (siehe webhookKey)
  if (req.url.startsWith('/api/hooks/')) return
  // „An My Bot senden“ aus dem Teilen-Menü des iPhones: abgesichert über den Schlüssel im Link (siehe shareKey)
  if (req.url.startsWith('/api/share?') || req.url === '/api/share') return
  // Die Desktop-App holt ihre Updates ohne Fenster-Cookies (eigene Sitzung von electron-updater): dort gilt derselbe Schlüssel als Bearer
  const bearer = req.url.startsWith('/api/desktop-update/') ? /^Bearer ([0-9a-f]+)$/.exec(req.headers.authorization ?? '')?.[1] : undefined
  if (!signedIn(cookieToken(req.headers.cookie)) && !signedIn(bearer)) return reply.code(401).send({ error: 'Nicht angemeldet' })
})

/** Hauptschlüssel (data/token) oder die Sitzung eines angemeldeten Geräts. */
const signedIn = (value: string | undefined) => tokenOk(value) || !!sessionOf(value)

// Schutz-Kopfzeilen für die App-Seite: nur eigene Skripte, keine Einbettung in fremde Seiten. Die App zeigt Texte von Bots
// und aus dem Internet an; sollte darin je etwas Gefährliches durchrutschen, darf es so wenigstens keine fremden Skripte laden.
const APP_CSP = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob: https:",
  "media-src 'self' data: blob:",
  "font-src 'self' data:",
  "connect-src 'self' ws: wss:",
  "worker-src 'self' blob:",
  "frame-src 'self' blob:",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "frame-ancestors 'none'",
].join('; ')
app.addHook('onSend', async (req, reply, payload) => {
  if (req.url.startsWith('/api/') || !String(reply.getHeader('content-type') ?? '').startsWith('text/html')) return payload
  reply.header('Content-Security-Policy', APP_CSP)
  reply.header('X-Content-Type-Options', 'nosniff')
  reply.header('Referrer-Policy', 'same-origin')
  return payload
})

// Jede ändernde Anfrage meldet der Oberfläche (auch in anderen Tabs), dass sie neu laden soll.
app.addHook('onResponse', async (req) => {
  if (req.method !== 'GET' && req.url.startsWith('/api/') && !req.url.startsWith('/api/login')) changed()
})

/** Hinter `tailscale serve` kommt HTTPS an: dann muss das Cookie "Secure" sein, sonst darf es nicht über das Internet/Tailnet laufen. */
const secureCookie = (req: FastifyRequest) => req.headers['x-forwarded-proto'] === 'https'
const sessionCookie = (req: FastifyRequest, value: string, maxAge: number) =>
  `mybot=${value}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${maxAge}${secureCookie(req) ? '; Secure' : ''}`

app.post<{ Body: { key?: string; code?: string } }>('/api/login', async (req, reply) => {
  if (req.body?.code !== undefined) {
    const result = redeemPairCode(String(req.body.code))
    if (result === 'locked') return reply.code(429).send({ error: 'Zu viele Versuche. Warte kurz und erzeuge einen neuen Code.' })
    if (result !== 'ok') return reply.code(401).send({ error: 'Der Code stimmt nicht oder ist abgelaufen.' })
  } else if (!tokenOk(req.body?.key?.trim())) {
    return reply.code(401).send({ error: 'Falscher Schlüssel' })
  }
  reply.header('Set-Cookie', sessionCookie(req, createSession(req.headers['user-agent']), 31536000))
  return { ok: true }
})

// ---------- Anmeldung mit Google ----------
// Optional (siehe google.ts). Wer sich erfolgreich anmeldet und auf der Erlaubnisliste steht, bekommt dasselbe Sitzungs-Cookie wie
// mit dem Schlüssel. Die Desktop-App kann Google nicht im eigenen Fenster zeigen (Google sperrt eingebettete Browser): Sie öffnet
// den normalen Browser mit ?mode=code, und die Seite nach der Anmeldung zeigt dann den 6-stelligen Kopplungs-Code für die App.

const OAUTH_COOKIE = 'mybot_oauth'
const oauthCookie = (req: FastifyRequest, value: string, maxAge: number) =>
  // Lax statt Strict: Google leitet mit einer fremden Seite zurück, ein Strict-Cookie käme dort nicht mit.
  `${OAUTH_COOKIE}=${value}; Path=/api/login/google; HttpOnly; SameSite=Lax; Max-Age=${maxAge}${secureCookie(req) ? '; Secure' : ''}`

const escapeHtml = (text: string) => text.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!)
const infoPage = (title: string, body: string) =>
  `<!doctype html><html lang="de"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>My Bot</title>` +
  `<style>body{font:16px system-ui,sans-serif;background:#161614;color:#ecebe6;display:grid;place-items:center;min-height:100vh;margin:0;padding:16px;text-align:center}` +
  `h1{font-size:20px}.code{font:700 40px ui-monospace,monospace;letter-spacing:.2em;margin:16px 0}p{color:#a0a0a8;max-width:34ch}a{color:#8ab4ff}</style></head>` +
  `<body><main><h1>${escapeHtml(title)}</h1>${body}</main></body></html>`

app.get('/api/login/google/status', async () => ({ enabled: !!googleConfig() }))

app.get<{ Querystring: { mode?: string } }>('/api/login/google', async (req, reply) => {
  const config = googleConfig()
  if (!config) return reply.code(404).type('text/html').send(infoPage('Google-Anmeldung ist nicht eingerichtet', '<p>Auf dem Server fehlen die Google-Zugangsdaten.</p>'))
  const mode: LoginMode = req.query.mode === 'code' ? 'code' : 'cookie'
  const { url, state } = startGoogleLogin(config, mode)
  reply.header('Set-Cookie', oauthCookie(req, state, 600))
  return reply.redirect(url)
})

app.get<{ Querystring: { code?: string; state?: string; error?: string } }>('/api/login/google/callback', async (req, reply) => {
  const config = googleConfig()
  reply.header('Cache-Control', 'no-store')
  if (!config) return reply.code(404).type('text/html').send(infoPage('Google-Anmeldung ist nicht eingerichtet', ''))
  const stateCookie = new RegExp(`(?:^|;\\s*)${OAUTH_COOKIE}=([\\w-]+)`).exec(req.headers.cookie ?? '')?.[1]
  const clearState = oauthCookie(req, '', 0)
  const fail = (status: number, title: string, text: string) =>
    reply.code(status).header('Set-Cookie', clearState).type('text/html').send(infoPage(title, `<p>${escapeHtml(text)}</p><p><a href="/">Zurück zu My Bot</a></p>`))

  if (req.query.error) return fail(400, 'Anmeldung abgebrochen', 'Die Anmeldung mit Google wurde nicht abgeschlossen.')
  const result = await finishGoogleLogin(config, { code: req.query.code, state: req.query.state, stateCookie })
  if (!result.ok) {
    if (result.reason === 'forbidden') {
      req.log.warn({ email: result.email }, 'Google-Anmeldung abgelehnt (nicht auf der Erlaubnisliste)')
      return fail(403, 'Kein Zugriff', 'Dieses Google-Konto darf My Bot nicht benutzen.')
    }
    return fail(400, 'Anmeldung fehlgeschlagen', result.reason === 'state' ? 'Die Anmeldung ist abgelaufen. Bitte noch einmal versuchen.' : 'Google hat die Anmeldung nicht bestätigt.')
  }

  req.log.info({ email: result.email }, 'Google-Anmeldung')
  if (result.mode === 'code') {
    const { code } = createPairCode()
    reply.header('Set-Cookie', clearState)
    return reply.type('text/html').send(infoPage('Fast geschafft', `<p>Gib diesen Code in der My-Bot-App ein (5 Minuten gültig):</p><div class="code">${code}</div>`))
  }
  reply.header('Set-Cookie', [clearState, sessionCookie(req, createSession(req.headers['user-agent']), 31536000)])
  return reply.redirect('/')
})

// ---------- Push-Hinweise aufs Handy ----------

app.get('/api/push/key', async () => ({ key: vapidPublicKey }))

app.get<{ Querystring: { endpoint?: string } }>('/api/push/status', async (req) => ({ subscribed: !!req.query.endpoint && hasSubscription(req.query.endpoint) }))

app.post<{ Body: { subscription?: unknown } }>('/api/push/subscribe', async (req, reply) => {
  const sub = parseSubscription(req.body?.subscription)
  if (!sub) return reply.code(400).send({ error: 'Ungültige Push-Anmeldung' })
  addSubscription(sub)
  return { ok: true }
})

app.post<{ Body: { endpoint?: string } }>('/api/push/unsubscribe', async (req) => {
  if (req.body?.endpoint) removeSubscription(req.body.endpoint)
  return { ok: true }
})

/** Erzeugt einen Kopplungs-Code für ein neues Gerät (nur für angemeldete Geräte erreichbar). */
app.post('/api/pair', async () => createPairCode())

app.get('/api/session', async (req, reply) => {
  // Noch mit dem Hauptschlüssel angemeldet (ältere Geräte): auf eine eigene Sitzung umstellen, damit es sich einzeln abmelden lässt
  if (tokenOk(cookieToken(req.headers.cookie)) && /Mozilla/.test(req.headers['user-agent'] ?? '')) {
    reply.header('Set-Cookie', sessionCookie(req, createSession(req.headers['user-agent']), 31536000))
  }
  return { ok: true }
})

app.post('/api/logout', async (req, reply) => {
  const id = sessionOf(cookieToken(req.headers.cookie))
  if (id) removeSession(id)
  reply.header('Set-Cookie', sessionCookie(req, '', 0))
  return { ok: true }
})

/** Angemeldete Geräte (Einstellungen): mit „dieses Gerät“-Kennzeichen. */
app.get('/api/sessions', async (req) => {
  const current = sessionOf(cookieToken(req.headers.cookie))
  return listSessions().map((s) => ({ ...s, current: s.id === current }))
})

app.delete<{ Params: { id: string } }>('/api/sessions/:id', async (req, reply) => {
  if (!removeSession(req.params.id)) return reply.code(404).send({ error: 'Gerät nicht gefunden' })
  return { ok: true }
})

app.patch<{ Params: { id: string }; Body: { name?: string } }>('/api/sessions/:id', async (req, reply) => {
  if (!renameSession(req.params.id, String(req.body?.name ?? ''))) return reply.code(404).send({ error: 'Gerät nicht gefunden' })
  return { ok: true }
})

/** Alle anderen Geräte abmelden (z. B. nach einem verlorenen Handy). */
app.post('/api/sessions/others/logout', async (req) => ({ removed: removeOtherSessions(sessionOf(cookieToken(req.headers.cookie))) }))

// ---------- Einstellungen ----------

const settingsView = () => ({
  userName: userName(),
  primaryBotId: primaryBotId(),
  proactiveMinutes: proactiveMinutes(),
  accentColor: accentColor(),
  timeZone: timeZone(),
  systemTimeZone,
  approvalRules: approvalRules(),
  topBotSize: topBotSize(),
})

app.get('/api/settings', async () => settingsView())

app.put<{ Body: { userName?: string; primaryBotId?: string | null; proactiveMinutes?: number; accentColor?: string; timeZone?: string; approvalRules?: string; topBotSize?: number } }>('/api/settings', async (req, reply) => {
  // Erst alles prüfen, dann speichern: bei einem Fehler bleibt nichts halb übernommen
  const { approvalRules: rules, accentColor: accent, timeZone: tz, primaryBotId: primary, proactiveMinutes, topBotSize: botSize } = req.body ?? {}
  const name = req.body?.userName?.trim()
  if (rules !== undefined && (typeof rules !== 'string' || rules.length > MAX_APPROVAL_RULES)) return reply.code(400).send({ error: `Die Regeln dürfen höchstens ${MAX_APPROVAL_RULES} Zeichen lang sein` })
  if (accent !== undefined && (typeof accent !== 'string' || !validAccentColor(accent))) return reply.code(400).send({ error: 'Unbekannte Farbe' })
  if (tz !== undefined && (typeof tz !== 'string' || !validTimeZone(tz))) return reply.code(400).send({ error: 'Unbekannte Zeitzone' })
  if (name !== undefined && (!name || name.length > 40)) return reply.code(400).send({ error: 'Der Name darf nicht leer und höchstens 40 Zeichen lang sein' })
  if (botSize !== undefined && !(Number.isInteger(botSize) && botSize >= TOP_BOT_SIZE.min && botSize <= TOP_BOT_SIZE.max))
    return reply.code(400).send({ error: `Die Größe muss zwischen ${TOP_BOT_SIZE.min} und ${TOP_BOT_SIZE.max} liegen` })
  if (primary && !one('SELECT id FROM bots WHERE id = ?', primary)) return reply.code(400).send({ error: 'Bot nicht gefunden' })
  if (proactiveMinutes !== undefined) {
    try {
      setProactiveMinutes(Number(proactiveMinutes))
    } catch (e) {
      return reply.code(400).send({ error: e instanceof Error ? e.message : String(e) })
    }
  }
  if (rules !== undefined) setSetting('approvalRules', rules.trim())
  if (accent !== undefined) setSetting('accentColor', accent.toLowerCase())
  if (tz !== undefined && tz !== timeZone()) {
    setSetting('timeZone', tz)
    applyTimeZone()
    rescheduleClockRoutines()
  }
  if (name !== undefined) setSetting('userName', name)
  if (botSize !== undefined) setSetting('topBotSize', String(botSize))
  if (primary !== undefined) setPrimaryBot(primary || null)
  return settingsView()
})

// ---------- Aufgaben aus Notion (Seite „Aufgaben“) ----------

app.get<{ Querystring: { fresh?: string } }>('/api/notion/tasks', async (req) => notionTasks(req.query.fresh === '1'))

app.put<{ Body: { link?: string } }>('/api/notion/tasks', async (req, reply) => {
  const link = req.body?.link
  if (typeof link !== 'string' || link.length > 500) return reply.code(400).send({ error: 'Ungültiger Link' })
  try {
    return await setNotionTasksLink(link)
  } catch (e) {
    return reply.code(400).send({ error: e instanceof Error ? e.message : String(e) })
  }
})

/** Rundgang des Hauptbots sofort starten (zum Ausprobieren). */
app.post('/api/proactive/run', async (_req, reply) => {
  if (!primaryBotId()) return reply.code(400).send({ error: 'Es ist kein Hauptbot ausgewählt' })
  return { started: await runProactiveRound() }
})

/** Routine „per Link“ starten, z. B. aus einem iPhone-Kurzbefehl. Text im Inhalt (oder ?text=) geht an den Bot. */
/** Vorschau-Abrufe von Messengern und Chat-Apps (WhatsApp, Telegram, iMessage, Slack, Discord …). */
const isLinkPreview = (ua = '') =>
  /WhatsApp|TelegramBot|Slackbot|Slack-ImgProxy|Discordbot|facebookexternalhit|Facebot|Twitterbot|LinkedInBot|SkypeUriPreview|Teams|Iframely|Embedly|redditbot|Applebot|bingbot|Googlebot|Signal|Mattermost|Pinterest|vkShare/i.test(ua) ||
  // iMessage/Mail laden die Vorschau mit einem eigenen Safari-Kennzeichen
  /\bFacebot\b|\bCFNetwork\b.*\bMessages\b|com\.apple\.(messages|mobilenotes)/i.test(ua)

app.route<{ Params: { id: string }; Querystring: { key?: string; text?: string } }>({
  method: ['GET', 'POST'],
  url: '/api/hooks/:id',
  handler: async (req, reply) => {
    if (!webhookKeyOk(req.params.id, req.query.key)) return reply.code(404).send({ error: 'Unbekannter Link' })
    // Messenger und Chat-Apps rufen Links für die Vorschau selbst auf: das darf die Routine nicht starten
    if (req.method === 'GET' && isLinkPreview(req.headers['user-agent'])) return reply.type('text/html').send(infoPage('My Bot', '<p>Link einer Routine. Aufrufen startet sie.</p>'))
    const routine = one<Routine>('SELECT * FROM routines WHERE id = ?', req.params.id)
    if (!routine || !routine.enabled) return reply.code(404).send({ error: 'Routine nicht gefunden oder pausiert' })
    const body = typeof req.body === 'string' ? req.body : req.body ? JSON.stringify(req.body) : ''
    const text = (req.query.text ?? body).trim().slice(0, 4000)
    triggerRoutine(routine, userName, text ? `Auslöser: Link aufgerufen, mit diesem Inhalt:\n${text}` : 'Auslöser: Link aufgerufen')
    return { ok: true }
  },
})

// ---------- An My Bot senden (iPhone-Kurzbefehl) ----------
// Aus jeder App über das Teilen-Menü: Text, Links, Bilder oder PDFs gehen als deine Nachricht an den Hauptbot (oder ?bot=Name).

app.addContentTypeParser(/^(image\/|application\/pdf)/, { parseAs: 'buffer', bodyLimit: MAX_UPLOAD_BYTES + 1024 }, (_req, body, done) => done(null, body))

/** Link für den Kurzbefehl (mit Schlüssel). */
app.get('/api/share-link', async () => ({ url: `${publicUrl()}/api/share?key=${shareKey()}` }))

app.post<{ Querystring: { key?: string; bot?: string; text?: string } }>('/api/share', async (req, reply) => {
  if (!shareKeyOk(req.query.key)) return reply.code(404).send({ error: 'Unbekannter Link' })
  const wanted = req.query.bot?.trim().toLowerCase()
  const botId = wanted ? all<Bot>('SELECT * FROM bots').find((b) => b.name.toLowerCase() === wanted)?.id : primaryBotId()
  const chat = botId ? dmChatOf(botId) : null
  if (!chat) return reply.code(400).send({ error: wanted ? `Es gibt keinen Bot „${req.query.bot}“` : 'Es ist kein Hauptbot ausgewählt' })
  const type = String(req.headers['content-type'] ?? '')
  const attachments: string[] = []
  let text = req.query.text ?? ''
  if (Buffer.isBuffer(req.body) && /^(image\/|application\/pdf)/.test(type)) {
    if (!req.body.length) return reply.code(400).send({ error: 'Leere Datei' })
    const ext = type.startsWith('application/pdf') ? 'pdf' : (type.split('/')[1]?.split(';')[0] ?? 'jpg').replace('jpeg', 'jpg')
    attachments.push(saveUpload(`Geteilt ${new Date().toISOString().slice(0, 16).replace('T', ' ').replace(':', '-')}.${ext}`, req.body, type).id)
  } else if (Buffer.isBuffer(req.body)) {
    // Kurzbefehle schicken Text oder Links manchmal als „Datei“ ohne passenden Typ: als Text lesen, wenn es Text ist
    const raw = req.body.subarray(0, 64 * 1024).toString('utf8')
    if (!/[\u0000-\u0008\u000e-\u001f]/.test(raw)) text = text || raw
  } else if (typeof req.body === 'string') text = text || req.body
  else if (req.body && typeof req.body === 'object') {
    const b = req.body as Record<string, unknown>
    text = text || String(b.text ?? b.url ?? b.inhalt ?? '')
  }
  text = text.trim().slice(0, 8000)
  if (!text && !attachments.length) return reply.code(400).send({ error: 'Nichts zum Senden' })
  // Wie eine Nachricht aus der App, damit alles gleich läuft (Dateien, Nachtrag, wenn der Bot gerade arbeitet)
  const res = await app.inject({
    method: 'POST',
    url: `/api/chats/${chat.id}/messages`,
    headers: { cookie: `mybot=${TOKEN}`, 'content-type': 'application/json' },
    payload: JSON.stringify({ content: text, attachments }),
  })
  return reply.code(res.statusCode).send(res.json())
})

// ---------- Anbieter ----------

/** Ausführung dort, wo die Bots tatsächlich laufen (Arbeitsrechner, sonst PC). */
const providerExecutor = async () => ((await computerReady()) ? containerExecutor() : hostExecutor(process.cwd()))

/** Updates der KI-Programme im Arbeitsrechner: Stand und „Jetzt aktualisieren“ (siehe updates.ts). */
app.get('/api/usage', async () => usageView())

app.get('/api/updates', async () => ({
  packages: (await computerReady()) ? await packageStates() : [],
  last: lastUpdate(),
  running: updateActive(),
}))

app.post('/api/updates/run', async () => {
  void runUpdatesOnce().catch((e) => console.warn('Update des Arbeitsrechners:', e instanceof Error ? e.message : e))
  return { started: true }
})

// Updates der Windows-App (siehe desktopUpdate.ts): latest.yml und Installer des neuesten Windows-Releases
app.get<{ Params: { name: string } }>('/api/desktop-update/:name', async (req, reply) => {
  const file = await desktopUpdates.file(req.params.name)
  if (!file) return reply.code(404).send({ error: 'Kein Update verfügbar' })
  reply.header('Cache-Control', 'no-store')
  reply.header('Content-Length', statSync(file).size)
  return reply.type(file.endsWith('.yml') ? 'text/yaml; charset=utf-8' : 'application/octet-stream').send(createReadStream(file))
})

app.get('/api/providers', async () => {
  const exec = await providerExecutor()
  return Promise.all(
    Object.values(providers).map(async (p) => {
      const models = await p.models(exec).catch(() => [])
      // Bei Aliassen und „Standard“ dazuschreiben, welches Modell zuletzt wirklich geantwortet hat.
      const withActual = models.map((m) => {
        const actual = rememberedModel(p.id, m.id)
        return actual && actual !== m.label && !m.label.includes(actual) ? { ...m, label: `${m.label} (zurzeit ${actual})` } : m
      })
      return { id: p.id, label: p.label, models: withActual }
    }),
  )
})

/** Login-Status der Anbieter dort, wo die Bots tatsächlich laufen (Arbeitsrechner, sonst PC). */
app.get('/api/providers/status', async () => {
  const inComputer = await computerReady()
  const exec = inComputer ? containerExecutor() : hostExecutor(process.cwd())
  const entries = await Promise.all(Object.values(providers).map(async (p) => [p.id, await p.status(exec)] as const))
  return { mode: inComputer ? 'computer' : 'host', providers: Object.fromEntries(entries) }
})

// ---------- Apps (Notion …), für die Bots aller Anbieter ----------

/** Adresse, an die eine App nach der Anmeldung zurückleitet; muss im Browser erreichbar sein, in dem du dich anmeldest. */
const appsRedirectUri = () => `${(process.env.PUBLIC_URL?.trim() || `http://127.0.0.1:${PORT}`).replace(/\/+$/, '')}/api/apps/callback`

app.get('/api/apps', async () => {
  // Beim ersten Mal kurz auf die Prüfung warten, welche Apps sich verbinden lassen; danach läuft sie im Hintergrund weiter.
  await Promise.race([checkAvailability(), new Promise((r) => setTimeout(r, 4000))])
  return listApps()
})

app.get<{ Params: { id: string } }>('/api/apps/:id/icon', async (req, reply) => {
  const icon = await appIcon(req.params.id)
  if (!icon) return reply.code(404).send({ error: 'Kein Symbol' })
  return reply.type('image/png').header('Cache-Control', 'private, max-age=604800').send(icon)
})

app.post<{ Params: { id: string } }>('/api/apps/:id/connect', async (req, reply) => {
  try {
    return { url: await startConnect(req.params.id, appsRedirectUri()) }
  } catch (e) {
    return reply.code(400).send({ error: e instanceof Error ? e.message : String(e) })
  }
})

app.get<{ Querystring: { code?: string; state?: string; error?: string; error_description?: string } }>('/api/apps/callback', async (req, reply) => {
  reply.header('Cache-Control', 'no-store').type('text/html')
  const back = '<p><a href="/">Zurück zu My Bot</a></p>'
  if (req.query.error || !req.query.code || !req.query.state) {
    return reply.code(400).send(infoPage('Verbindung abgebrochen', `<p>${escapeHtml(req.query.error_description || 'Die Anmeldung wurde nicht abgeschlossen.')}</p>${back}`))
  }
  try {
    const def = await finishConnect(req.query.state, req.query.code)
    changed()
    return reply.send(infoPage(`${def.label} ist verbunden`, `<p>Du kannst dieses Fenster schließen. In My Bot wählst du jetzt, welche Bots ${escapeHtml(def.label)} benutzen dürfen.</p>${back}`))
  } catch (e) {
    req.log.warn({ err: e }, 'App-Verbindung fehlgeschlagen')
    return reply.code(400).send(infoPage('Verbindung fehlgeschlagen', `<p>${escapeHtml(e instanceof Error ? e.message : String(e))}</p>${back}`))
  }
})

app.delete<{ Params: { id: string } }>('/api/apps/:id', async (req) => {
  disconnect(req.params.id)
  return { ok: true }
})

app.put<{ Params: { id: string }; Body: { botIds?: string[] } }>('/api/apps/:id/bots', async (req, reply) => {
  try {
    setAppBots(req.params.id, Array.isArray(req.body?.botIds) ? req.body.botIds.map(String) : [])
    return { ok: true }
  } catch (e) {
    return reply.code(400).send({ error: e instanceof Error ? e.message : String(e) })
  }
})

/** Werkzeuge einer App mit Schalter (Grok-Bot-Ansicht „N von M aktiviert“). Abgeschaltete sieht kein Bot. */
app.get<{ Params: { id: string } }>('/api/apps/:id/tools', async (req, reply) => {
  try {
    return await toolsOfApp(req.params.id)
  } catch (e) {
    return reply.code(400).send({ error: `Die Werkzeuge ließen sich nicht abrufen: ${e instanceof Error ? e.message : e}` })
  }
})

app.put<{ Params: { id: string }; Body: { disabled?: string[] } }>('/api/apps/:id/tools', async (req, reply) => {
  if (!listApps().some((a) => a.id === req.params.id)) return reply.code(404).send({ error: 'Unbekannte App' })
  setDisabledTools(req.params.id, Array.isArray(req.body?.disabled) ? req.body.disabled.map(String) : [])
  return { ok: true }
})

// ---------- Arbeitsrechner (Docker) ----------

app.get('/api/computer', async () => computerStatus())

app.post<{ Body: { rebuild?: boolean } }>('/api/computer/setup', async (req) => {
  void setupComputer(!!req.body?.rebuild) // läuft im Hintergrund, Fortschritt über GET /api/computer
  return { ok: true }
})

// ---------- Diktieren ----------

// Die Aufnahme kommt als WAV (16 kHz, mono), die Oberfläche wandelt sie vorher um.
app.addContentTypeParser('audio/wav', { parseAs: 'buffer', bodyLimit: MAX_DICTATION_BYTES }, (_req, body, done) => done(null, body))

// Kopf X-Dictation-Prompt (URL-kodiert): Vorwort für die Erkennung (Namen im Chat und der Text davor), siehe cleanPrompt
app.post('/api/dictation', async (req, reply) => {
  const data = req.body as unknown
  if (!Buffer.isBuffer(data) || !isWav(data)) return reply.code(400).send({ error: 'Die Aufnahme ist leer oder kaputt.' })
  if (data.length > MAX_DICTATION_BYTES) return reply.code(413).send({ error: `Die Aufnahme ist zu lang (höchstens ${MAX_DICTATION_SECONDS / 60} Minuten).` })
  try {
    return { text: await transcribe(data, decodePrompt(req.headers['x-dictation-prompt'])) }
  } catch (e) {
    if (e instanceof DictationError) return reply.code(e.status).send({ error: e.message })
    throw e
  }
})

/** Stellt sicher, dass der Bildschirm des Bots läuft, und gibt die Zugangsdaten für den Viewer zurück. */
app.post<{ Params: { id: string } }>('/api/bots/:id/screen', async (req, reply) => {
  if (!one('SELECT id FROM bots WHERE id = ?', req.params.id)) return reply.code(404).send({ error: 'Bot nicht gefunden' })
  try {
    const { slot } = await ensureScreen(req.params.id)
    return { slot, password: vncPassword(req.params.id), width: 1280, height: 800 }
  } catch (e) {
    return reply.code(503).send({ error: e instanceof Error ? e.message : String(e) })
  }
})

/**
 * Arbeitsrechner zurücksetzen (Container sauber neu aus dem Image) oder mit update komplett neu bauen, wie bei Grok Bot.
 * Nur, wenn kein Bot arbeitet; neue Läufe warten währenddessen. Danach holt My Bot die neuesten KI-Programme wieder herein.
 */
app.post<{ Body: { update?: boolean } }>('/api/computer/reset', async (req, reply) => {
  if (runningChatIds().length > 0) return reply.code(409).send({ error: 'Gerade arbeitet ein Bot. Bitte warte, bis er fertig ist.' })
  if ((await computerStatus()).busy || maintenanceRunning()) return reply.code(409).send({ error: 'Am Arbeitsrechner läuft schon etwas. Bitte kurz warten.' })
  const update = !!req.body?.update
  void underMaintenance(() => setupComputer(update, update ? { fresh: true } : { reset: true }))
    .then(() => runUpdatesOnce({ quiet: true }))
    .catch((e) => console.warn('Arbeitsrechner zurücksetzen:', e instanceof Error ? e.message : e))
  return { ok: true }
})

app.get('/api/computer/limits', async () => ({ ...computerLimits(), host: hostLimits() }))

app.put<{ Body: { memoryGb?: number; cpus?: number } }>('/api/computer/limits', async (req, reply) => {
  try {
    return { ...(await setComputerLimits(req.body ?? {})), host: hostLimits() }
  } catch (e) {
    return reply.code(400).send({ error: e instanceof Error ? e.message : String(e) })
  }
})

app.post('/api/computer/restart', async () => {
  await restartComputer()
  return { ok: true }
})

// ---------- Dateien (Uploads und Download aus der Bibliothek) ----------

// Dateien kommen als rohe Bytes (kein Multipart), der Name steht in der Adresse.
app.addContentTypeParser('application/octet-stream', { parseAs: 'buffer', bodyLimit: MAX_UPLOAD_BYTES + 1024 }, (_req, body, done) => done(null, body))

/**
 * Liefert eine Datei sicher aus: Nur Bilder, PDF und reiner Text dürfen direkt im Browser erscheinen, alles andere ist ein Download.
 * Dazu kein Mime-Sniffing und eine Sandbox-Richtlinie, damit hochgeladene Inhalte (z. B. HTML) nie Skripte in der App ausführen.
 */
function sendFile(reply: FastifyReply, file: string, name: string, mime: string) {
  const inline = isInline(mime)
  return reply
    .header('Content-Type', inline ? mime : 'application/octet-stream')
    .header('Content-Disposition', `${inline ? 'inline' : 'attachment'}; filename*=UTF-8''${encodeURIComponent(name).replace(/'/g, '%27')}`)
    .header('X-Content-Type-Options', 'nosniff')
    .header('Content-Security-Policy', "sandbox; default-src 'none'; img-src 'self' data:; style-src 'unsafe-inline'")
    .header('Cache-Control', 'private, max-age=3600')
    .send(createReadStream(file))
}

app.post<{ Querystring: { name?: string; type?: string } }>('/api/uploads', async (req, reply) => {
  const data = req.body as unknown
  if (!Buffer.isBuffer(data) || data.length === 0) return reply.code(400).send({ error: 'Die Datei ist leer' })
  if (data.length > MAX_UPLOAD_BYTES) return reply.code(413).send({ error: `Die Datei ist zu groß (höchstens ${Math.round(MAX_UPLOAD_BYTES / 1024 / 1024)} MB)` })
  return saveUpload(req.query.name ?? 'datei', data, req.query.type)
})

app.get<{ Params: { id: string } }>('/api/uploads/:id', async (req, reply) => {
  const info = uploadInfo(req.params.id)
  if (!info) return reply.code(404).send({ error: 'Datei nicht gefunden' })
  return sendFile(reply, uploadFile(info.id), info.name, info.mime)
})

app.delete<{ Params: { id: string } }>('/api/uploads/:id', async (req, reply) => {
  if (isAttached(req.params.id)) return reply.code(409).send({ error: 'Die Datei gehört schon zu einer Nachricht' })
  removeUpload(req.params.id)
  return { ok: true }
})

/** Eine Datei aus dem Arbeitsordner eines Bots herunterladen (Reiter „Bibliothek“). */
app.get<{ Params: { id: string }; Querystring: { path?: string } }>('/api/bots/:id/file', async (req, reply) => {
  if (!one('SELECT id FROM bots WHERE id = ?', req.params.id)) return reply.code(404).send({ error: 'Bot nicht gefunden' })
  // Nie aus dem Arbeitsordner hinauslesen (auch nicht über ../, Laufwerksnamen oder Verknüpfungen)
  const full = req.query.path && !isAbsolute(req.query.path) ? resolveBotFile(req.params.id, req.query.path) : null
  if (!full || !full.startsWith(realpathSync(workspaceDir(req.params.id)) + sep)) return reply.code(404).send({ error: 'Datei nicht gefunden' })
  return sendFile(reply, full, basename(full), mimeOf(basename(full)))
})

/**
 * Bibliothek: Dateien, die Bots im Chat gezeigt haben, neueste zuerst. Mit bot= alle Dateien dieses Bots (aus allen Chats),
 * mit chat= alle Dateien, die Bots in diesem Chat gezeigt haben.
 */
app.get<{ Querystring: { bot?: string; chat?: string } }>('/api/library', async (req) => {
  const { bot, chat } = req.query
  if (!bot && !chat) return []
  const rows = all<Message>(
    `SELECT * FROM messages WHERE author = 'bot' AND attachments IS NOT NULL AND ${bot ? 'bot_id' : 'chat_id'} = ? ORDER BY created_at DESC, rowid DESC LIMIT 500`,
    bot ?? chat,
  )
  return rows.flatMap((m) => {
    try {
      return (JSON.parse(m.attachments!) as Attachment[]).map((a) => ({ ...a, messageId: m.id, chatId: m.chat_id, botId: m.bot_id, created_at: m.created_at }))
    } catch {
      return []
    }
  })
})

// ---------- Bots ----------

interface BotInput {
  name?: string
  role?: string
  instructions?: string
  provider?: string
  model?: string
  color?: string
  shape?: string
}

/** Formen der Avatare (siehe web/src/Avatar.tsx); leer = aus der ID. */
const SHAPES = ['', 'blob', 'rund', 'eckig', 'tropfen', 'wolke', 'blume', 'stern', 'geist']

function validateBot(input: BotInput, partial: boolean): string | null {
  if (!partial || input.name !== undefined) {
    if (!input.name?.trim()) return 'Name fehlt'
    if (input.name.length > 40) return 'Name ist zu lang'
  }
  if (!partial || input.provider !== undefined) {
    if (!input.provider || !providers[input.provider]) return 'Unbekannter Anbieter'
  }
  if (input.color !== undefined && input.color !== '' && !/^#[0-9a-f]{6}$/i.test(input.color)) return 'Ungültige Farbe'
  if (input.shape !== undefined && !SHAPES.includes(input.shape)) return 'Unbekannte Form'
  return null
}

app.get('/api/bots', async () => {
  const primary = primaryBotId()
  return all<Bot>('SELECT * FROM bots ORDER BY created_at').map((b) => ({ ...b, primary: b.id === primary }))
})

app.post<{ Body: BotInput }>('/api/bots', async (req, reply) => {
  const err = validateBot(req.body ?? {}, false)
  if (err) return reply.code(400).send({ error: err })
  const b = req.body
  const id = randomUUID()
  const name = b.name!.trim()
  run(
    'INSERT INTO bots (id, name, role, instructions, provider, model, color, shape, created_at) VALUES (?,?,?,?,?,?,?,?,?)',
    id, name, b.role ?? '', b.instructions ?? '', b.provider!, b.model ?? '', b.color ?? '', b.shape ?? '', now(),
  )
  workspaceDir(id)
  // Jeder Bot hat genau einen dauerhaften Chat.
  const chatId = randomUUID()
  run("INSERT INTO chats (id, title, kind, created_at) VALUES (?,?,'dm',?)", chatId, name, now())
  run('INSERT INTO chat_bots (chat_id, bot_id) VALUES (?,?)', chatId, id)
  return { ...one<Bot>('SELECT * FROM bots WHERE id = ?', id)!, chatId }
})

app.patch<{ Params: { id: string }; Body: BotInput }>('/api/bots/:id', async (req, reply) => {
  const bot = one<Bot>('SELECT * FROM bots WHERE id = ?', req.params.id)
  if (!bot) return reply.code(404).send({ error: 'Bot nicht gefunden' })
  const err = validateBot(req.body ?? {}, true)
  if (err) return reply.code(400).send({ error: err })
  const b = { ...bot, ...Object.fromEntries(Object.entries(req.body).filter(([, v]) => v !== undefined)) }
  run(
    'UPDATE bots SET name=?, role=?, instructions=?, provider=?, model=?, color=?, shape=? WHERE id=?',
    b.name.trim(), b.role, b.instructions, b.provider, b.model, b.color, b.shape, bot.id,
  )
  run(
    "UPDATE chats SET title = ? WHERE kind = 'dm' AND id IN (SELECT chat_id FROM chat_bots WHERE bot_id = ?)",
    b.name.trim(), bot.id,
  )
  return one<Bot>('SELECT * FROM bots WHERE id = ?', bot.id)
})

app.delete<{ Params: { id: string } }>('/api/bots/:id', async (req, reply) => {
  // Arbeitet der Bot gerade (eigener Chat oder Gruppe), erst stoppen: sonst liefe er ohne Bot und Ordner weiter
  const chats = all<{ chat_id: string }>('SELECT chat_id FROM chat_bots WHERE bot_id = ?', req.params.id)
  if (chats.some((c) => isRunning(c.chat_id))) return reply.code(409).send({ error: 'Der Bot arbeitet gerade. Stopp ihn zuerst oder warte, bis er fertig ist.' })
  await releaseScreen(req.params.id).catch(() => {}) // vor dem Löschen, solange der Slot noch bekannt ist
  const dm = dmChatOf(req.params.id)
  if (dm) removeChatUploads(dm.id)
  run("DELETE FROM chats WHERE kind = 'dm' AND id IN (SELECT chat_id FROM chat_bots WHERE bot_id = ?)", req.params.id)
  run('DELETE FROM bots WHERE id = ?', req.params.id)
  deleteBotFiles(req.params.id)
  removeAvatar(req.params.id)
  return { ok: true }
})

// ---------- Profilbild und Kennenlernen ----------

app.get<{ Params: { id: string } }>('/api/bots/:id/avatar', async (req, reply) => {
  const img = readAvatar(req.params.id)
  if (!img) return reply.code(404).send({ error: 'Kein Profilbild' })
  return reply
    .header('Content-Type', img.mime)
    .header('X-Content-Type-Options', 'nosniff')
    .header('Content-Security-Policy', "sandbox; default-src 'none'")
    .header('Cache-Control', 'private, max-age=86400')
    .send(img.data)
})

/** Symbol für die Hinweise der Windows- und Mac-App: eigenes Profilbild (PNG/JPEG), sonst die Figur als PNG. */
app.get<{ Params: { id: string } }>('/api/bots/:id/icon', async (req, reply) => {
  const bot = one<Bot>('SELECT * FROM bots WHERE id = ?', req.params.id)
  if (!bot) return reply.code(404).send({ error: 'Bot nicht gefunden' })
  const img = bot.avatar ? readAvatar(bot.id) : null
  const usePhoto = img && img.mime !== 'image/webp' // WebP können die Hinweise von Windows/Mac nicht anzeigen
  return reply
    .header('Content-Type', usePhoto ? img.mime : 'image/png')
    .header('X-Content-Type-Options', 'nosniff')
    .header('Cache-Control', 'private, no-cache')
    .send(usePhoto ? img.data : botIconPng(bot))
})

app.put<{ Params: { id: string } }>('/api/bots/:id/avatar', async (req, reply) => {
  if (!one('SELECT id FROM bots WHERE id = ?', req.params.id)) return reply.code(404).send({ error: 'Bot nicht gefunden' })
  const data = req.body as unknown
  if (!Buffer.isBuffer(data) || data.length === 0) return reply.code(400).send({ error: 'Das Bild ist leer' })
  try {
    saveAvatar(req.params.id, data)
  } catch (e) {
    return reply.code(400).send({ error: e instanceof Error ? e.message : String(e) })
  }
  return one<Bot>('SELECT * FROM bots WHERE id = ?', req.params.id)
})

app.delete<{ Params: { id: string } }>('/api/bots/:id/avatar', async (req, reply) => {
  if (!one('SELECT id FROM bots WHERE id = ?', req.params.id)) return reply.code(404).send({ error: 'Bot nicht gefunden' })
  removeAvatar(req.params.id)
  return one<Bot>('SELECT * FROM bots WHERE id = ?', req.params.id)
})

/** Neuer Bot sofort: Der Bot stellt sich vor und lernt den Nutzer im Chat kennen (Einsatzbereich, Name, Label). */
app.post<{ Params: { id: string } }>('/api/bots/:id/onboarding', async (req, reply) => {
  const dm = dmChatOf(req.params.id)
  if (!dm) return reply.code(404).send({ error: 'Bot nicht gefunden' })
  if (isRunning(dm.id)) return reply.code(409).send({ error: 'Der Bot arbeitet gerade' })
  startRound({ chat: dm, bots: botsOfChat(dm.id), userName: userName(), to: req.params.id, source: 'onboarding', instruction: onboardingInstruction(userName()) })
  return { ok: true }
})

/** Das private Gespräch zweier Bots: alle Nachrichten, die sie sich gegenseitig geschickt haben, in zeitlicher Reihenfolge. */
app.get<{ Params: { a: string; b: string } }>('/api/bots/:a/with/:b', async (req) => {
  const out: { id: string; from: string; to: string; content: string; priority: boolean; created_at: number }[] = []
  for (const [to, from] of [[req.params.a, req.params.b], [req.params.b, req.params.a]]) {
    const dm = dmChatOf(to)
    if (!dm) continue
    // Private Nachrichten und Aufträge von „from“, die im Chat von „to“ liegen
    const rows = all<Message>(
      'SELECT * FROM messages WHERE chat_id = ? AND (source LIKE ? OR source = ?) ORDER BY created_at, rowid',
      dm.id,
      `from-bot:${from}:%`,
      `task:${from}`,
    )
    for (const r of rows) out.push({ id: r.id, from, to, content: r.content, priority: r.source === `task:${from}` || (r.source?.endsWith(':1') ?? false), created_at: r.created_at })
    // Antworten von „to“ auf Aufträge von „from“ (liegen im Chat von „to“)
    for (const r of all<Message>('SELECT * FROM messages WHERE chat_id = ? AND source = ? ORDER BY created_at, rowid', dm.id, `reply:${from}`)) {
      out.push({ id: r.id, from: to, to: from, content: r.content, priority: false, created_at: r.created_at })
    }
  }
  return out.sort((x, y) => x.created_at - y.created_at)
})

app.get<{ Params: { id: string } }>('/api/bots/:id/memory', async (req) => ({
  content: readMemory(req.params.id),
}))

app.put<{ Params: { id: string }; Body: { content: string } }>('/api/bots/:id/memory', async (req, reply) => {
  if (!one('SELECT id FROM bots WHERE id = ?', req.params.id)) return reply.code(404).send({ error: 'Bot nicht gefunden' })
  writeMemory(req.params.id, req.body?.content ?? '')
  return { ok: true }
})

/** Gemeinsames Gedächtnis über den Nutzer, das alle Bots kennen. */
app.get('/api/memory', async () => ({ content: readUserMemory() }))

app.put<{ Body: { content: string } }>('/api/memory', async (req) => {
  writeUserMemory(req.body?.content ?? '')
  return { ok: true }
})

/** Ordner, die nur Programmteile enthalten (Pakete, Zwischenspeicher): nicht in der Bibliothek, und sie machen sie langsam. */
const SKIP_DIRS = new Set(['node_modules', '__pycache__', 'venv', '.venv', 'site-packages', '.git', '.cache', '.npm', '.local', '.config', '.mozilla', '.pki'])

/** Dateien unter einem Ordner, neueste zuerst (für den Reiter „Bibliothek"): höchstens 500, ohne Programmordner. */
function listFiles(root: string) {
  const files: { path: string; size: number; modified: number }[] = []
  let seen = 0
  const walk = (dir: string, depth: number) => {
    let entries
    try {
      entries = readdirSync(dir, { withFileTypes: true })
    } catch {
      return // keine Rechte oder gerade gelöscht
    }
    for (const entry of entries) {
      if (++seen > 20_000) return
      const full = join(dir, entry.name)
      if (entry.isDirectory()) {
        if (depth < 8 && !SKIP_DIRS.has(entry.name)) walk(full, depth + 1)
      } else if (entry.isFile()) {
        try {
          const st = statSync(full)
          files.push({ path: relative(root, full).replaceAll('\\', '/'), size: st.size, modified: st.mtimeMs })
        } catch {
          // gerade gelöscht
        }
      }
    }
  }
  walk(root, 0)
  return files.sort((a, b) => b.modified - a.modified).slice(0, 500)
}

app.get<{ Params: { id: string } }>('/api/bots/:id/files', async (req, reply) => {
  if (!one('SELECT id FROM bots WHERE id = ?', req.params.id)) return reply.code(404).send({ error: 'Bot nicht gefunden' })
  return listFiles(workspaceDir(req.params.id))
})

/** Eine Datei aus dem gemeinsamen Ordner /shared (Bibliothek einer Gruppe). */
app.get<{ Querystring: { path?: string } }>('/api/shared/file', async (req, reply) => {
  mkdirSync(SHARED_DIR, { recursive: true })
  let full: string | null = null
  try {
    const real = req.query.path && !isAbsolute(req.query.path) ? realpathSync(join(SHARED_DIR, req.query.path)) : ''
    if (real.startsWith(realpathSync(SHARED_DIR) + sep) && statSync(real).isFile()) full = real
  } catch {
    // gibt es nicht
  }
  if (!full) return reply.code(404).send({ error: 'Datei nicht gefunden' })
  return sendFile(reply, full, basename(full), mimeOf(basename(full)))
})

/** Der Ordner /shared, den alle Bots sehen. */
app.get('/api/shared/files', async () => {
  mkdirSync(SHARED_DIR, { recursive: true })
  return listFiles(SHARED_DIR)
})

/** Link-Vorschau für Karten im Chat (Titel, Text, Bild); null, wenn die Seite nichts hergibt oder im eigenen Netz liegt. */
app.get<{ Querystring: { url?: string } }>('/api/link-preview', async (req, reply) => {
  const preview = req.query.url ? await linkPreview(req.query.url) : null
  return reply.header('Cache-Control', 'private, max-age=3600').send(preview ?? { url: req.query.url ?? '', title: '' })
})

/** Startseite „Heute“: `start`/`end` ist der heutige Tag in der Zeitzone des Geräts. */
app.get<{ Querystring: { start?: string; end?: string } }>('/api/today', async (req) => {
  const start = Number(req.query.start) || new Date().setHours(0, 0, 0, 0)
  const end = Number(req.query.end) || start + 24 * 60 * 60 * 1000
  return { ...today(start, end), notices: notices() }
})

/** „Erledigt“ unter Aufgaben: eine Rückfrage im Text wartet nicht mehr auf dich. */
app.post<{ Body: { messageId?: string } }>('/api/today/done', async (req, reply) => {
  const id = req.body?.messageId
  if (!id || !db.prepare("SELECT 1 FROM messages WHERE id = ? AND author = 'bot'").get(id)) return reply.code(404).send({ error: 'Nachricht nicht gefunden' })
  markDone(id)
  changed()
  return { ok: true }
})

/** Hinweise unter „Heute“: Backup, volle Platte, volles Gedächtnis. */
function notices(): TodayNotice[] {
  const list: TodayNotice[] = []
  const backup = backupNotice(backupStatus())
  if (backup) list.push({ id: 'backup', text: backup })
  const disk = diskNotice()
  if (disk) list.push({ id: 'disk', text: disk, action: { kind: 'settings', label: 'Speicher ansehen' } })
  for (const b of all<{ id: string; name: string }>('SELECT id, name FROM bots ORDER BY name')) {
    if (readMemory(b.id).trim().length > MEMORY_LIMIT)
      list.push({ id: `memory-${b.id}`, text: `Das Gedächtnis von ${b.name} ist voll; ältere Einträge sieht ${b.name} gerade nicht mehr.`, action: { kind: 'cleanup', label: 'Aufräumen lassen', botId: b.id } })
  }
  if (readUserMemory().trim().length > USER_MEMORY_LIMIT)
    list.push({ id: 'memory-user', text: 'Das gemeinsame Gedächtnis über dich ist voll; die ältesten Einträge sehen die Bots gerade nicht mehr.', action: { kind: 'settings', label: 'Gedächtnis öffnen' } })
  return list
}

/** Speicher: Platz pro Bot, Uploads, Datenbank und freie Platte (Einstellungen → Speicher). */
app.get<{ Querystring: { neu?: string } }>('/api/storage', async (req) => storageInfo(req.query.neu === '1'))

/** Tempo der letzten Antworten (Vorbereitung, erste Ausgabe, Dauer), neueste zuerst. */
app.get('/api/timings', async () => recentTimings())

// ---------- Bereiche der Seitenleiste ----------

app.get('/api/sections', async () => all<Section>('SELECT * FROM sections ORDER BY position'))

app.post<{ Body: { name?: string } }>('/api/sections', async (req, reply) => {
  const name = req.body?.name?.trim()
  if (!name) return reply.code(400).send({ error: 'Name fehlt' })
  const id = randomUUID()
  const next = (one<{ p: number | null }>('SELECT MAX(position) AS p FROM sections')?.p ?? -1) + 1
  run('INSERT INTO sections (id, name, position) VALUES (?,?,?)', id, name, next)
  return one<Section>('SELECT * FROM sections WHERE id = ?', id)
})

/** Bereich umbenennen oder in der Reihenfolge nach oben/unten schieben. */
app.patch<{ Params: { id: string }; Body: { name?: string; move?: 'up' | 'down' } }>('/api/sections/:id', async (req, reply) => {
  if (!one('SELECT id FROM sections WHERE id = ?', req.params.id)) return reply.code(404).send({ error: 'Bereich nicht gefunden' })
  if (req.body?.name?.trim()) run('UPDATE sections SET name = ? WHERE id = ?', req.body.name.trim().slice(0, 40), req.params.id)
  const move = req.body?.move
  if (move === 'up' || move === 'down') {
    const list = all<Section>('SELECT * FROM sections ORDER BY position')
    const i = list.findIndex((s) => s.id === req.params.id)
    const other = list[move === 'up' ? i - 1 : i + 1]
    if (other) {
      run('UPDATE sections SET position = ? WHERE id = ?', other.position, list[i].id)
      run('UPDATE sections SET position = ? WHERE id = ?', list[i].position, other.id)
    }
  }
  return { ok: true }
})

app.delete<{ Params: { id: string } }>('/api/sections/:id', async (req) => {
  run('UPDATE chats SET section_id = NULL WHERE section_id = ?', req.params.id)
  run('DELETE FROM sections WHERE id = ?', req.params.id)
  return { ok: true }
})

// ---------- Unterhaltungen ----------

/** Alle Unterhaltungen für die Seitenleiste, neueste Aktivität zuerst. */
/** Vorschau in der Seitenleiste; Gespräche zwischen Bots als kurze Zeile statt ihres Inhalts. */
function previewText(content: string, source: string | null, author: string | null = null): string {
  // Routinen zeigen im Chat nur einen Hinweis, nicht ihren Auftragstext
  if (source?.startsWith('routine:')) return `Routine „${source.slice(8)}“`
  if (source?.startsWith('answer:')) return `Du: ${content.replace(/^- /gm, '').replace(/\n/g, ', ')}`
  if (source?.startsWith('login:')) return 'Du: Anmeldedaten eingetragen'
  if (source?.startsWith('auto:')) return 'Automatisch erlaubt'
  if (source?.startsWith('lookup:')) return 'Im Verlauf gesucht'
  if (source?.startsWith('demo:')) return 'Du: Aus Demonstration lernen'
  const call = parseSkillCall(content)
  if (call) return `Skill ${call.skill.name}${call.rest ? `: ${call.rest}` : ''}`
  const m = /^(task|reply|result|from-bot):([^:]+)/.exec(source ?? '')
  if (!m) return author === 'user' && !source ? `Du: ${plainText(content)}` : plainText(content)
  const name = one<Bot>('SELECT * FROM bots WHERE id = ?', m[2])?.name ?? 'Teammate'
  return m[1] === 'reply' ? `Antwort an ${name}` : m[1] === 'result' ? 'Antwort von Teammate erhalten' : `Nachricht von ${name}`
}

app.get('/api/conversations', async () => {
  const rows = all<Chat & { preview: string | null; preview_source: string | null; preview_author: string | null; last_at: number | null }>(`
    SELECT c.*, p.content AS preview, p.source AS preview_source, p.author AS preview_author,
      (SELECT max(created_at) FROM messages m WHERE m.chat_id = c.id) AS last_at
    FROM chats c
    LEFT JOIN messages p ON p.rowid = (SELECT rowid FROM messages m WHERE m.chat_id = c.id AND m.content != '' ORDER BY m.created_at DESC, m.rowid DESC LIMIT 1)`)
  const running = new Set(runningChatIds())
  // Bots aller Chats in einer Abfrage statt einer pro Chat
  const members = new Map<string, string[]>()
  for (const r of all<{ chat_id: string; bot_id: string }>('SELECT cb.chat_id, cb.bot_id FROM chat_bots cb JOIN bots b ON b.id = cb.bot_id ORDER BY b.created_at')) {
    members.set(r.chat_id, [...(members.get(r.chat_id) ?? []), r.bot_id])
  }
  return rows
    .map((c) => ({
      id: c.id,
      kind: c.kind,
      title: c.title,
      pinned: !!c.pinned,
      pinnedAt: c.pinned_at,
      hidden: !!c.hidden,
      unread: !!c.unread,
      running: running.has(c.id),
      sectionId: c.section_id,
      preview: previewText(c.preview ?? '', c.preview_source, c.preview_author),
      lastAt: c.last_at ?? c.created_at,
      botIds: members.get(c.id) ?? [],
    }))
    .sort((a, b) => b.lastAt - a.lastAt)
})

/** Gruppenchat anlegen. Einzelchats entstehen automatisch mit dem Bot. */
app.post<{ Body: { botIds?: string[]; title?: string } }>('/api/chats', async (req, reply) => {
  const botIds = [...new Set(req.body?.botIds ?? [])]
  if (botIds.length < 2) return reply.code(400).send({ error: 'Ein Gruppenchat braucht mindestens zwei Bots' })
  for (const id of botIds) {
    if (!one('SELECT id FROM bots WHERE id = ?', id)) return reply.code(400).send({ error: 'Bot nicht gefunden' })
  }
  const names = botIds.map((id) => one<Bot>('SELECT * FROM bots WHERE id = ?', id)!.name)
  const id = randomUUID()
  run("INSERT INTO chats (id, title, kind, created_at) VALUES (?,?,'group',?)", id, req.body?.title?.trim() || names.join(', '), now())
  for (const botId of botIds) run('INSERT INTO chat_bots (chat_id, bot_id) VALUES (?,?)', id, botId)
  return { id }
})

app.patch<{
  Params: { id: string }
  Body: { title?: string; pinned?: boolean; hidden?: boolean; unread?: boolean; sectionId?: string | null }
}>('/api/chats/:id', async (req, reply) => {
  const chat = one<Chat>('SELECT * FROM chats WHERE id = ?', req.params.id)
  if (!chat) return reply.code(404).send({ error: 'Chat nicht gefunden' })
  const b = req.body ?? {}
  if (b.title?.trim() && chat.kind === 'group') run('UPDATE chats SET title = ? WHERE id = ?', b.title.trim(), chat.id)
  if (b.pinned !== undefined) run('UPDATE chats SET pinned = ?, pinned_at = ? WHERE id = ?', b.pinned ? 1 : 0, b.pinned ? now() : 0, chat.id)
  if (b.hidden !== undefined) run('UPDATE chats SET hidden = ? WHERE id = ?', b.hidden ? 1 : 0, chat.id)
  if (b.unread !== undefined) run('UPDATE chats SET unread = ? WHERE id = ?', b.unread ? 1 : 0, chat.id)
  // Gelesen: Zeitpunkt merken, damit beim nächsten Öffnen der „NEU“-Trenner an der richtigen Stelle steht
  if (b.unread === false) run('UPDATE chats SET read_at = ? WHERE id = ?', Date.now(), chat.id)
  if (b.sectionId !== undefined) run('UPDATE chats SET section_id = ? WHERE id = ?', b.sectionId, chat.id)
  return { ok: true }
})

/** Teammate in eine Gruppe aufnehmen. */
app.post<{ Params: { id: string }; Body: { botId?: string } }>('/api/chats/:id/bots', async (req, reply) => {
  if (isRunning(req.params.id)) return reply.code(409).send({ error: 'Die Bots antworten noch. Bitte kurz warten.' })
  const error = setGroupMember(req.params.id, req.body?.botId ?? '', true)
  if (error) return reply.code(400).send({ error })
  return { ok: true }
})

/** Teammate aus einer Gruppe entfernen. Sein eigener Chat und seine Dateien bleiben. */
app.delete<{ Params: { id: string; botId: string } }>('/api/chats/:id/bots/:botId', async (req, reply) => {
  if (isRunning(req.params.id)) return reply.code(409).send({ error: 'Die Bots antworten noch. Bitte kurz warten.' })
  const error = setGroupMember(req.params.id, req.params.botId, false)
  if (error) return reply.code(400).send({ error })
  return { ok: true }
})

/** Teammate einer Gruppe durch einen anderen ersetzen (Rechtsklick → „Durch anderen Bot ersetzen“). */
app.put<{ Params: { id: string; botId: string }; Body: { botId?: string } }>('/api/chats/:id/bots/:botId', async (req, reply) => {
  if (isRunning(req.params.id)) return reply.code(409).send({ error: 'Die Bots antworten noch. Bitte kurz warten.' })
  const error = replaceGroupMember(req.params.id, req.params.botId, req.body?.botId ?? '')
  if (error) return reply.code(400).send({ error })
  return { ok: true }
})

app.delete<{ Params: { id: string } }>('/api/chats/:id', async (req, reply) => {
  const chat = one<Chat>('SELECT * FROM chats WHERE id = ?', req.params.id)
  if (chat?.kind === 'dm') return reply.code(400).send({ error: 'Der Chat eines Bots lässt sich nur mit dem Bot löschen' })
  removeChatUploads(req.params.id)
  run('DELETE FROM chats WHERE id = ?', req.params.id)
  return { ok: true }
})

app.get<{ Params: { id: string }; Querystring: { limit?: string; from?: string } }>('/api/chats/:id', async (req, reply) => {
  const chat = one<Chat>('SELECT * FROM chats WHERE id = ?', req.params.id)
  if (!chat) return reply.code(404).send({ error: 'Chat nicht gefunden' })
  return { ...chat, bots: botsOfChat(chat.id), ...chatMessages(chat.id, { limit: Number(req.query.limit) || undefined, from: req.query.from }) }
})

/** Ganzer Chat als Markdown-Datei zum Speichern. */
app.get<{ Params: { id: string } }>('/api/chats/:id/export', async (req, reply) => {
  const result = exportChat(req.params.id, userName())
  if (!result) return reply.code(404).send({ error: 'Chat nicht gefunden' })
  const name = exportFileName(result.title)
  return reply
    .header('Content-Type', 'text/markdown; charset=utf-8')
    .header('Content-Disposition', `attachment; filename="${name.replace(/[^\x20-\x7e]/g, '_')}"; filename*=UTF-8''${encodeURIComponent(name)}`)
    .send(result.markdown)
})

// ---------- Nachrichten, Live-Stream, Freigaben ----------

/** Startet die Antwort im Hintergrund. Der Fortschritt kommt über GET /api/chats/:id/stream. */
app.post<{ Params: { id: string }; Body: { content?: string; attachments?: string[]; replyTo?: string; voice?: boolean } }>('/api/chats/:id/messages', async (req, reply) => {
  const chat = one<Chat>('SELECT * FROM chats WHERE id = ?', req.params.id)
  if (!chat) return reply.code(404).send({ error: 'Chat nicht gefunden' })
  const content = req.body?.content?.trim() ?? ''
  const ids = [...new Set(req.body?.attachments ?? [])]
  if (ids.length > MAX_FILES_PER_MESSAGE) return reply.code(400).send({ error: `Höchstens ${MAX_FILES_PER_MESSAGE} Dateien pro Nachricht` })
  const uploads = ids.map((id) => uploadInfo(id))
  if (uploads.some((u) => !u)) return reply.code(400).send({ error: 'Eine angehängte Datei wurde nicht gefunden. Bitte nochmal hochladen.' })
  if (!content && uploads.length === 0) return reply.code(400).send({ error: 'Nachricht ist leer' })

  const bots = botsOfChat(chat.id)
  if (bots.length === 0) return reply.code(400).send({ error: 'Dieser Chat hat keine Bots mehr' })

  // Die Dateien kommen in den Ordner „Eingang“ aller Bots dieses Chats, damit jeder sie öffnen kann.
  const attachments = deliver(bots.map((b) => b.id), uploads as NonNullable<(typeof uploads)[number]>[])
  // Antwort auf eine bestimmte Nachricht: nur aus diesem Chat
  const replyTo = req.body?.replyTo && one('SELECT id FROM messages WHERE id = ? AND chat_id = ?', req.body.replyTo, chat.id) ? req.body.replyTo : undefined
  // „/skillname …“: Der Bot bekommt einmalig die Anweisungen des Skills
  const call = parseSkillCall(content)
  const instruction = [call ? skillInstruction(call.skill, call.rest, userName()) : '', req.body?.voice ? voiceInstruction(userName()) : ''].filter(Boolean).join('\n\n') || undefined
  // Arbeitet ein Bot gerade, ist es ein Nachtrag: steht sofort im Chat, die Antwort kommt, sobald er fertig ist
  if (isRunning(chat.id)) {
    saveFollowUp(chat.id, content, { attachments, replyTo })
    const to = findMentions(content, bots)[0]?.id
    startRound({ chat, bots, userName: userName(), to, instruction, followUp: [content || '(nur Dateien)'] })
    return { ok: true, followUp: true }
  }
  startRound({ chat, bots, content, attachments, userName: userName(), replyTo, instruction })
  return { ok: true }
})

/** Eine Nachricht löschen (Menü der Nachricht). */
app.delete<{ Params: { id: string } }>('/api/messages/:id', async (req, reply) => {
  const m = one<Message>('SELECT * FROM messages WHERE id = ?', req.params.id)
  if (!m) return reply.code(404).send({ error: 'Nachricht nicht gefunden' })
  if (isRunning(m.chat_id)) return reply.code(409).send({ error: 'Die Bots antworten noch. Bitte kurz warten.' })
  const result = deleteMessage(m.id)
  if ('error' in result) return reply.code(400).send(result)
  return { ok: true }
})

/** „Noch einmal“: Die letzte Antwort eines Bots (oder „Keine Antwort erhalten“) wird neu erzeugt. */
app.post<{ Params: { id: string }; Body: { messageId?: string } }>('/api/chats/:id/retry', async (req, reply) => {
  const chat = one<Chat>('SELECT * FROM chats WHERE id = ?', req.params.id)
  if (!chat) return reply.code(404).send({ error: 'Chat nicht gefunden' })
  if (isRunning(chat.id)) return reply.code(409).send({ error: 'Die Bots antworten noch. Bitte kurz warten.' })
  const result = prepareRetry(chat.id, req.body?.messageId ?? '')
  if ('error' in result) return reply.code(400).send(result)
  const bots = botsOfChat(chat.id)
  if (!bots.some((b) => b.id === result.botId)) return reply.code(400).send({ error: 'Dieser Bot ist nicht mehr im Chat' })
  startRound({ chat, bots, userName: userName(), to: result.botId, retry: true })
  return { ok: true }
})

/** Deine letzte Nachricht bearbeiten: Antworten darauf verschwinden, der neue Text geht noch einmal an die Bots. */
app.post<{ Params: { id: string }; Body: { messageId?: string; content?: string } }>('/api/chats/:id/edit', async (req, reply) => {
  const chat = one<Chat>('SELECT * FROM chats WHERE id = ?', req.params.id)
  if (!chat) return reply.code(404).send({ error: 'Chat nicht gefunden' })
  const content = req.body?.content?.trim() ?? ''
  if (isRunning(chat.id)) return reply.code(409).send({ error: 'Die Bots antworten noch. Bitte kurz warten.' })
  const before = one<Message>('SELECT * FROM messages WHERE id = ? AND chat_id = ?', req.body?.messageId ?? '', chat.id)
  if (!content && !before?.attachments) return reply.code(400).send({ error: 'Nachricht ist leer' })
  const result = prepareEdit(chat.id, req.body?.messageId ?? '')
  if ('error' in result) return reply.code(400).send(result)
  const call = parseSkillCall(content)
  const instruction = call ? skillInstruction(call.skill, call.rest, userName()) : undefined
  startRound({ chat, bots: botsOfChat(chat.id), content, attachments: result.attachments, userName: userName(), replyTo: result.replyTo, instruction })
  return { ok: true }
})

// ---------- Aufgabe beibringen (Aufnahme im Browser des Bots, siehe demo.ts) ----------

app.get<{ Params: { id: string } }>('/api/bots/:id/demo', async (req) => ({ demo: demoOf(req.params.id) }))

app.post<{ Params: { id: string } }>('/api/bots/:id/demo/start', async (req, reply) => {
  const dm = dmChatOf(req.params.id)
  if (!dm) return reply.code(404).send({ error: 'Bot nicht gefunden' })
  if (isRunning(dm.id)) return reply.code(409).send({ error: 'Der Bot arbeitet gerade. Warte kurz, bis er fertig ist.' })
  try {
    return await startDemo(req.params.id, dm.id)
  } catch (e) {
    return reply.code(400).send({ error: e instanceof Error ? e.message : String(e) })
  }
})

/** Aufnahme beenden: abbrechen (alles gelöscht) oder auswerten lassen (Lernauftrag an den Bot). */
app.post<{ Params: { id: string }; Body: { cancel?: boolean } }>('/api/bots/:id/demo/stop', async (req, reply) => {
  let result
  try {
    result = await stopDemo(req.params.id, { cancel: !!req.body?.cancel })
  } catch (e) {
    return reply.code(400).send({ error: e instanceof Error ? e.message : String(e) })
  }
  if (!result) return { cancelled: true }
  const chat = one<Chat>('SELECT * FROM chats WHERE id = ?', result.chatId)
  if (!chat) return reply.code(404).send({ error: 'Chat nicht gefunden' })
  if (isRunning(chat.id)) return reply.code(409).send({ error: 'Der Bot arbeitet gerade. Die Aufnahme liegt in seinem Ordner unter ' + result.dir })
  startRound({
    chat,
    bots: botsOfChat(chat.id),
    content: 'Die Aufnahme ist abgeschlossen. Lerne die Aufgabe daraus.',
    source: `demo:${result.dir}`,
    userName: userName(),
    to: req.params.id,
    instruction: demoInstruction(result, userName()),
  })
  return { steps: result.events.length }
})

// ---------- Globale Suche (Strg+K, siehe search.ts) ----------

app.get<{ Querystring: { q?: string } }>('/api/search', async (req) => search(String(req.query.q ?? '')))

// ---------- Private Skills ----------

app.get('/api/skills', async () => allSkills())

app.post<{ Body: { name?: string; description?: string; instructions?: string } }>('/api/skills', async (req, reply) => {
  try {
    return createSkill(req.body ?? {})
  } catch (e) {
    return reply.code(400).send({ error: e instanceof Error ? e.message : String(e) })
  }
})

app.patch<{ Params: { id: string }; Body: { name?: string; description?: string; instructions?: string } }>('/api/skills/:id', async (req, reply) => {
  try {
    return updateSkill(req.params.id, req.body ?? {}) ?? reply.code(404).send({ error: 'Skill nicht gefunden' })
  } catch (e) {
    return reply.code(400).send({ error: e instanceof Error ? e.message : String(e) })
  }
})

app.delete<{ Params: { id: string } }>('/api/skills/:id', async (req) => {
  deleteSkill(req.params.id)
  return { ok: true }
})

app.post<{ Params: { id: string } }>('/api/chats/:id/stop', async (req) => ({ stopped: stopRun(req.params.id) }))

/** Server-Sent Events: erst der aktuelle Stand (wer gerade antwortet), dann alle weiteren Ereignisse dieses Chats. */
function openStream(req: FastifyRequest, reply: FastifyReply, setup: (send: (event: string, data: unknown) => void) => () => void): void {
  reply.hijack()
  const res = reply.raw
  res.writeHead(200, {
    'Content-Type': 'text/event-stream; charset=utf-8',
    'Cache-Control': 'no-cache, no-transform',
    Connection: 'keep-alive',
  })
  const send = (event: string, data: unknown) => res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`)
  const cleanup = setup(send)
  const heartbeat = setInterval(() => res.write(': ping\n\n'), 20_000)
  // Aufräumen genau einmal, sobald die Verbindung weg ist. Die Antwort meldet das zuverlässiger als die Anfrage;
  // vorher blieben so evtl. Zuhörer am Ereignis-Bus hängen (Warnung „MaxListenersExceeded“ im Server-Protokoll).
  let closed = false
  const close = () => {
    if (closed) return
    closed = true
    clearInterval(heartbeat)
    cleanup()
  }
  req.raw.on('close', close)
  res.on('close', close)
  res.on('error', close)
}

app.get<{ Params: { id: string } }>('/api/chats/:id/stream', (req, reply) =>
  openStream(req, reply, (send) => {
    send('snapshot', snapshot(req.params.id))
    return subscribe(req.params.id, ({ type, ...data }) => send(type, data))
  }),
)

// ---------- Dein Rechner (Windows-/Mac-App als Arbeitsrechner, siehe device.ts) ----------

app.get<{ Querystring: { id?: string; name?: string; platform?: string; folders?: string } }>('/api/device/stream', (req, reply) => {
  const { id, name, platform } = req.query
  let folders: string[] = []
  try {
    folders = (JSON.parse(req.query.folders ?? '[]') as unknown[]).filter((f): f is string => typeof f === 'string').slice(0, 20)
  } catch {
    // ohne Ordner
  }
  if (!id || !/^[\w-]{8,64}$/.test(id) || !folders.length) return reply.code(400).send({ error: 'Rechner oder Ordner fehlen' })
  openStream(req, reply, (send) => {
    const disconnect = connectDevice({ id, name: (name || 'Mein Rechner').slice(0, 60), platform: platform || '', folders }, (job) => send('job', job))
    changed()
    return () => {
      disconnect()
      changed()
    }
  })
})

app.post<{ Params: { id: string }; Body: { ok?: boolean; text?: string } }>('/api/device/jobs/:id', async (req, reply) => {
  if (!finishJob(req.params.id, req.body ?? {})) return reply.code(404).send({ error: 'Auftrag nicht (mehr) offen' })
  return { ok: true }
})

app.get('/api/devices', async () => connectedDevices())

app.post<{ Params: { id: string; messageId: string }; Body: { decision?: 'approve' | 'reject' } }>(
  '/api/chats/:id/approvals/:messageId',
  async (req, reply) => {
    const chat = one<Chat>('SELECT * FROM chats WHERE id = ?', req.params.id)
    const message = one<Message>('SELECT * FROM messages WHERE id = ? AND chat_id = ?', req.params.messageId, req.params.id)
    if (!chat || !message?.approval) return reply.code(404).send({ error: 'Freigabe nicht gefunden' })
    const approval = JSON.parse(message.approval) as { text: string; status: string; actions?: ApprovalAction[]; result?: string }
    if (approval.status !== 'pending') return reply.code(409).send({ error: 'Über diese Freigabe wurde schon entschieden' })
    const decision = req.body?.decision
    if (decision !== 'approve' && decision !== 'reject') return reply.code(400).send({ error: 'Entscheidung fehlt' })
    if (isRunning(chat.id)) return reply.code(409).send({ error: 'Die Bots antworten noch' })

    // Gleich als entschieden markieren, damit ein zweiter Klick nichts doppelt sendet
    run('UPDATE messages SET approval = ? WHERE id = ?', JSON.stringify({ ...approval, status: decision === 'approve' ? 'approved' : 'rejected' }), message.id)
    // Hinweise zu dieser Freigabe (in der App und in Windows) sind damit erledigt und sollen sofort verschwinden.
    bus.emit('dismiss', { approvalMessageId: message.id })
    // Freigegebene Mails und Löschungen führt My Bot selbst aus; der Bot erfährt danach das Ergebnis.
    let results = ''
    if (decision === 'approve' && approval.actions?.length) {
      const done = []
      for (const action of approval.actions) done.push(await runAction(action, appToken))
      results = done.map((r) => r.text).join('\n')
      const result = done.every((r) => r.ok) ? (done.length === 1 ? done[0].text : 'Alles erledigt') : results
      // „Soll ich das künftig immer dürfen?“: nach einer gesendeten Mail eine passende Regel vorschlagen
      const mails = approval.actions.filter((a) => a.type === 'mail')
      const suggest = done.every((r) => r.ok) && mails.length === approval.actions.length
        ? suggestMailRule(mails.flatMap((a) => (a.type === 'mail' ? [a.mail.an, a.mail.cc ?? ''].join(',').split(',') : [])).filter((r) => r.trim()))
        : null
      run('UPDATE messages SET approval = ? WHERE id = ?', JSON.stringify({ ...approval, status: 'approved', result, ...(suggest ? { suggest } : {}) }), message.id)
      changed()
    }
    const content =
      decision === 'approve'
        ? results
          ? `Freigabe erteilt: ${approval.text}\n\nErgebnis (von My Bot ausgeführt): ${results}\nBestätige es kurz oder mach mit dem Rest weiter.`
          : `Freigabe erteilt: ${approval.text}\nBitte mach jetzt weiter.`
        : `Freigabe abgelehnt: ${approval.text}\nFühre das nicht aus. Schlage bei Bedarf eine Alternative vor.`
    startRound({ chat, bots: botsOfChat(chat.id), content, source: `decision:${message.id}`, userName: userName(), to: message.bot_id ?? undefined })
    return { ok: true }
  },
)

/** Regel-Vorschlag an einer Freigabe annehmen („Ja, immer erlauben“) oder ablehnen. */
app.post<{ Params: { id: string }; Body: { accept?: boolean } }>('/api/messages/:id/rule', async (req, reply) => {
  const message = one<Message>('SELECT * FROM messages WHERE id = ?', req.params.id)
  if (!message?.approval) return reply.code(404).send({ error: 'Freigabe nicht gefunden' })
  const approval = JSON.parse(message.approval) as { suggest?: string; ruleSaved?: string }
  if (!approval.suggest) return reply.code(409).send({ error: 'Dazu gibt es keinen Vorschlag mehr' })
  const { suggest, ...rest } = approval
  if (req.body?.accept) {
    try {
      addApprovalRule(suggest)
    } catch (e) {
      return reply.code(400).send({ error: e instanceof Error ? e.message : String(e) })
    }
  }
  run('UPDATE messages SET approval = ? WHERE id = ?', JSON.stringify({ ...rest, ...(req.body?.accept ? { ruleSaved: suggest } : {}) }), message.id)
  return { ok: true }
})

/** Antwort auf eine Rückfrage (Antwortknöpfe) eines Bots; der Bot macht dann weiter. „dismiss“ schließt die Karte ohne Antwort. */
app.post<{ Params: { id: string; messageId: string }; Body: { answers?: string[]; custom?: string; dismiss?: boolean } }>(
  '/api/chats/:id/questions/:messageId',
  async (req, reply) => {
    const chat = one<Chat>('SELECT * FROM chats WHERE id = ?', req.params.id)
    const message = one<Message>('SELECT * FROM messages WHERE id = ? AND chat_id = ?', req.params.messageId, req.params.id)
    if (!chat || !message?.question) return reply.code(404).send({ error: 'Frage nicht gefunden' })
    if (!req.body?.dismiss && isRunning(chat.id)) return reply.code(409).send({ error: 'Die Bots antworten noch' })
    let q
    try {
      q = answerQuestion(message.id, req.body ?? {})
    } catch (e) {
      return reply.code(400).send({ error: e instanceof Error ? e.message : String(e) })
    }
    changed()
    if (q.status === 'answered') {
      const content = q.answers!.length === 1 ? q.answers![0] : q.answers!.map((a) => `- ${a}`).join('\n')
      startRound({ chat, bots: botsOfChat(chat.id), content, source: `answer:${message.id}`, userName: userName(), to: message.bot_id ?? undefined })
    }
    return q
  },
)

/**
 * Sicheres Formular (Anmeldung im Browser eines Bots): GET liest die Felder der Seite, die gerade offen ist;
 * POST trägt deine Eingaben dort ein, schickt sie ab und weckt den Bot. Die Werte werden nirgends gespeichert.
 */
app.get<{ Params: { id: string } }>('/api/messages/:id/login', async (req, reply) => {
  const message = one<Message>('SELECT * FROM messages WHERE id = ?', req.params.id)
  const login = message && parseLogin(message)
  if (!message?.bot_id || !login) return reply.code(404).send({ error: 'Anmeldung nicht gefunden' })
  if (login.status !== 'open') return reply.code(409).send({ error: 'Diese Anmeldung ist schon erledigt' })
  try {
    const form = await inspectLogin(message.bot_id)
    if (form.fields.length === 0) return reply.code(409).send({ error: 'Auf der Seite im Browser des Bots ist kein Anmeldeformular zu sehen. Sag ihm, er soll die Anmeldeseite wieder öffnen.' })
    // Passende Logins aus dem Tresor zum Antippen (ohne Passwort)
    const vault = loginsFor(form.host).filter((l) => valuesFor(l, form.fields)).map((l) => ({ id: l.id, title: l.title, username: l.username }))
    return { ...form, vault }
  } catch (e) {
    return reply.code(502).send({ error: e instanceof Error ? e.message : String(e) })
  }
})

/** Anmeldungen, deren Daten gerade in den Browser des Bots getippt werden. */
const fillingLogins = new Set<string>()

app.post<{ Params: { id: string }; Body: { host?: string; values?: Record<string, string>; vaultId?: string; dismiss?: boolean; done?: boolean } }>('/api/messages/:id/login', async (req, reply) => {
  const message = one<Message>('SELECT * FROM messages WHERE id = ?', req.params.id)
  const login = message && parseLogin(message)
  const chat = message && one<Chat>('SELECT * FROM chats WHERE id = ?', message.chat_id)
  if (!message?.bot_id || !login || !chat) return reply.code(404).send({ error: 'Anmeldung nicht gefunden' })
  if (login.status !== 'open') return reply.code(409).send({ error: 'Diese Anmeldung ist schon erledigt' })
  if (req.body?.dismiss) {
    setLoginStatus(message.id, 'dismissed')
    changed()
    return { status: 'dismissed' }
  }
  if (isRunning(chat.id)) return reply.code(409).send({ error: 'Der Bot arbeitet gerade noch' })
  // Bildschirm übernommen und „Fertig“ getippt: Bot wecken, er schaut selbst nach
  if (login.mode === 'screen') {
    if (!req.body?.done) return reply.code(400).send({ error: 'Unbekannte Aktion' })
    setLoginStatus(message.id, 'done')
    changed()
    const content = `Ich bin an deinem Bildschirm fertig („${login.service}“). Schau nach, ob es geklappt hat, und mach weiter.`
    startRound({ chat, bots: botsOfChat(chat.id), content, source: `login:${message.id}`, userName: userName(), to: message.bot_id })
    return { status: 'done' }
  }
  const host = String(req.body?.host ?? '')
  // Doppeltipp: die Zugangsdaten nur einmal eintragen
  if (fillingLogins.has(message.id)) return reply.code(409).send({ error: 'Die Anmeldung wird gerade eingetragen' })
  fillingLogins.add(message.id)
  try {
    let values = req.body?.values ?? {}
    // Login aus dem Tresor: Die Felder der Seite werden frisch gelesen und das Passwort erst hier eingesetzt
    if (req.body?.vaultId) {
      const entry = vaultLogin(req.body.vaultId)
      const form = entry && (await inspectLogin(message.bot_id))
      if (!entry || !form || !loginsFor(form.host).some((l) => l.id === entry.id)) return reply.code(400).send({ error: 'Dieses Login passt nicht zur offenen Seite' })
      values = valuesFor(entry, form.fields) ?? {}
    }
    await fillLogin(message.bot_id, host, values)
  } catch (e) {
    return reply.code(400).send({ error: e instanceof Error ? e.message : String(e) })
  } finally {
    fillingLogins.delete(message.id)
  }
  setLoginStatus(message.id, 'done')
  changed()
  const content = `Ich habe meine Zugangsdaten für ${host} im sicheren Formular eingetragen und abgeschickt. Prüf, ob die Anmeldung geklappt hat, und mach weiter.`
  startRound({ chat, bots: botsOfChat(chat.id), content, source: `login:${message.id}`, userName: userName(), to: message.bot_id })
  return { status: 'done' }
})

// ---------- Seiten (Berichte und Dashboards der Bots, siehe pages.ts) ----------

app.get<{ Querystring: { bot?: string } }>('/api/pages', async (req) => listPages(req.query.bot || undefined))

app.get<{ Params: { id: string } }>('/api/pages/:id', async (req, reply) => getPage(req.params.id) ?? reply.code(404).send({ error: 'Seite nicht gefunden' }))

app.patch<{ Params: { id: string }; Body: { title?: string; content?: string } }>('/api/pages/:id', { bodyLimit: 1024 * 1024 }, async (req, reply) => {
  try {
    return updatePage(req.params.id, { title: req.body?.title, content: req.body?.content }) ?? reply.code(404).send({ error: 'Seite nicht gefunden' })
  } catch (e) {
    return reply.code(400).send({ error: e instanceof Error ? e.message : String(e) })
  }
})

app.delete<{ Params: { id: string } }>('/api/pages/:id', async (req) => {
  deletePage(req.params.id)
  return { ok: true }
})

// ---------- Tresor (Logins und Daten, siehe vault.ts) ----------

app.get('/api/vault', async () => listVault())

app.post<{ Body: VaultInput }>('/api/vault', async (req, reply) => {
  try {
    return saveVaultEntry(req.body ?? {})
  } catch (e) {
    return reply.code(400).send({ error: e instanceof Error ? e.message : String(e) })
  }
})

app.put<{ Params: { id: string }; Body: VaultInput }>('/api/vault/:id', async (req, reply) => {
  try {
    return saveVaultEntry(req.body ?? {}, req.params.id)
  } catch (e) {
    return reply.code(400).send({ error: e instanceof Error ? e.message : String(e) })
  }
})

app.delete<{ Params: { id: string } }>('/api/vault/:id', async (req) => {
  deleteVaultEntry(req.params.id)
  return { ok: true }
})

/** Passwort-Liste (CSV) importieren, z. B. aus Chrome, Edge, Firefox oder Bitwarden. */
app.post<{ Body: { csv?: string } }>('/api/vault/import', { bodyLimit: 5 * 1024 * 1024 }, async (req, reply) => {
  try {
    return importCsv(String(req.body?.csv ?? ''))
  } catch (e) {
    return reply.code(400).send({ error: e instanceof Error ? e.message : String(e) })
  }
})

/** Emoji-Reaktion auf eine Nachricht an- oder ausschalten (startet keinen Bot). */
app.post<{ Params: { id: string }; Body: { emoji?: string } }>('/api/messages/:id/reactions', async (req, reply) => {
  try {
    return { reactions: toggleReaction(req.params.id, String(req.body?.emoji ?? '')) }
  } catch (e) {
    return reply.code(400).send({ error: e instanceof Error ? e.message : String(e) })
  }
})

// ---------- Globale Ereignisse (Seitenleiste, Benachrichtigungen) ----------

/** Du arbeitest gerade am Computer (getippt oder geklickt): Das Handy piepst dann erst später (events.ts). */
app.post('/api/activity', async () => {
  noteDesktopActivity()
  return { ok: true }
})

app.get<{ Querystring: { push?: string } }>('/api/events', (req, reply) =>
  openStream(req, reply, (send) => {
    // Die Handy-App sagt, unter welcher Push-Adresse sie angemeldet ist: Solange sie offen ist, bekommt sie keinen Push.
    const pushEndpoint = typeof req.query.push === 'string' && req.query.push ? req.query.push : undefined
    trackUi(1, pushEndpoint)
    const onChanged = () => send('changed', {})
    const onNotify = (n: unknown) => send('notify', n)
    const onDismiss = (d: unknown) => send('dismiss', d)
    bus.on('changed', onChanged)
    bus.on('notify', onNotify)
    bus.on('dismiss', onDismiss)
    return () => {
      trackUi(-1, pushEndpoint)
      bus.off('changed', onChanged)
      bus.off('notify', onNotify)
      bus.off('dismiss', onDismiss)
    }
  }),
)

// ---------- Routinen ----------

/** Alle Routinen aller Bots (Wochenplan in der Oberfläche). */
app.get('/api/routines', async () => all<Routine>('SELECT * FROM routines ORDER BY created_at').map(routineView))

/** Eigene Mail-Adresse des Bots (Gmail-Zusatzadresse) und ob schon eine Routine darauf hört. */
app.get<{ Params: { id: string } }>('/api/bots/:id/mail-address', async (req, reply) => {
  const bot = one<Bot>('SELECT * FROM bots WHERE id = ?', req.params.id)
  if (!bot) return reply.code(404).send({ error: 'Bot nicht gefunden' })
  const token = await appToken('gmail')
  const own = token ? await gmailAddress(token) : null
  const address = own ? plusAddress(own, bot.name) : null
  if (!address) return { address: null }
  const query = plusQuery(address)
  const routine = all<Routine>('SELECT * FROM routines WHERE bot_id = ?', bot.id).find((r) => {
    const s = JSON.parse(r.schedule) as { type: string; query?: string }
    return s.type === 'mail' && s.query?.toLowerCase() === query
  })
  return { address, routineId: routine?.id ?? null }
})

/** Routine anlegen, die bei jeder Mail an die Adresse des Bots startet. */
app.post<{ Params: { id: string } }>('/api/bots/:id/mail-address/routine', async (req, reply) => {
  const bot = one<Bot>('SELECT * FROM bots WHERE id = ?', req.params.id)
  if (!bot) return reply.code(404).send({ error: 'Bot nicht gefunden' })
  const token = await appToken('gmail')
  const own = token ? await gmailAddress(token) : null
  const address = own ? plusAddress(own, bot.name) : null
  if (!address) return reply.code(400).send({ error: 'Gmail ist nicht verbunden. Verbinde es unter Apps.' })
  const prompt = `Eine neue Mail ist an deine eigene Adresse ${address} gekommen. Lies sie (gmail_lesen) und kümmere dich darum, wie Jonas es dort verlangt oder wie es zu deiner Aufgabe passt. Sag Jonas kurz, was du gemacht hast.`
  return routineView(createRoutine(bot.id, 'Mails an meine Adresse', prompt, { type: 'mail', query: plusQuery(address) }))
})

app.get<{ Params: { id: string } }>('/api/bots/:id/routines', async (req) =>
  all<Routine>('SELECT * FROM routines WHERE bot_id = ? ORDER BY created_at', req.params.id).map(routineView),
)

app.post<{ Params: { id: string }; Body: { name?: string; prompt?: string; schedule?: unknown } }>('/api/bots/:id/routines', async (req, reply) => {
  if (!one('SELECT id FROM bots WHERE id = ?', req.params.id)) return reply.code(404).send({ error: 'Bot nicht gefunden' })
  try {
    return routineView(createRoutine(req.params.id, req.body?.name ?? '', req.body?.prompt ?? '', req.body?.schedule))
  } catch (e) {
    return reply.code(400).send({ error: e instanceof Error ? e.message : String(e) })
  }
})

app.patch<{ Params: { id: string }; Body: { name?: string; prompt?: string; schedule?: unknown; enabled?: boolean } }>('/api/routines/:id', async (req, reply) => {
  try {
    const updated = updateRoutine(req.params.id, req.body ?? {})
    return updated ? routineView(updated) : reply.code(404).send({ error: 'Routine nicht gefunden' })
  } catch (e) {
    return reply.code(400).send({ error: e instanceof Error ? e.message : String(e) })
  }
})

app.delete<{ Params: { id: string } }>('/api/routines/:id', async (req) => {
  run('DELETE FROM routines WHERE id = ?', req.params.id)
  return { ok: true }
})

app.post<{ Params: { id: string } }>('/api/routines/:id/run', async (req, reply) => {
  const routine = one<Routine>('SELECT * FROM routines WHERE id = ?', req.params.id)
  if (!routine) return reply.code(404).send({ error: 'Routine nicht gefunden' })
  const result = runRoutine(routine, userName)
  return result.started ? { ok: true } : reply.code(409).send({ error: result.reason })
})

// ---------- Frontend (nach "npm run build") ----------

// Pfade lassen sich für die Desktop-App umleiten (MYBOT_WEB_DIR), sonst gilt die Ordnerstruktur des Projekts.
const webDist = resolve(process.env.MYBOT_WEB_DIR || join(import.meta.dirname, '..', '..', 'web', 'dist'))
if (existsSync(webDist)) {
  await app.register(fastifyStatic, {
    root: webDist,
    // Dateien unter /assets/ tragen ihren Inhalt im Namen (index-ab12.js): Sie dürfen ein Jahr im Browser bleiben.
    // Alles andere (index.html, sw.js) immer frisch, damit Updates sofort ankommen.
    setHeaders: (res: { header: (k: string, v: string) => unknown }, path: string) => {
      res.header('Cache-Control', /[\\/]assets[\\/]/.test(path) ? 'public, max-age=31536000, immutable' : 'no-cache')
    },
  })
  app.setNotFoundHandler((req, reply) => {
    if (req.url.startsWith('/api/')) return reply.code(404).send({ error: 'Nicht gefunden' })
    return reply.sendFile('index.html')
  })
}

/**
 * Websocket-Brücke zum Bildschirm eines Bots (noVNC im Browser → websockify im Container). Der Container veröffentlicht
 * seine Ports nur auf 127.0.0.1; hier wird zusätzlich der Schlüssel geprüft, und der Cookie wird nicht weitergegeben.
 */
app.server.on('upgrade', (req, socket, head) => {
  const reject = (status: string) => {
    socket.write(`HTTP/1.1 ${status}\r\nConnection: close\r\n\r\n`)
    socket.destroy()
  }
  const m = /^\/api\/bots\/([0-9a-f-]{36})\/screen\/ws(?:\?.*)?$/.exec(req.url ?? '')
  if (!m) return reject('404 Not Found')
  if (!signedIn(cookieToken(req.headers.cookie))) return reject('401 Unauthorized')
  const slot = slotOf(m[1])
  if (!slot) return reject('404 Not Found')

  const port = wsPortOf(slot)
  const upstream = net.connect(port, '127.0.0.1')
  const unwatch = watchScreen(slot)
  const close = () => {
    unwatch()
    socket.destroy()
    upstream.destroy()
  }
  upstream.on('connect', () => {
    const headers = Object.entries(req.headers)
      .filter(([name]) => name !== 'cookie' && name !== 'host')
      .map(([name, value]) => `${name}: ${Array.isArray(value) ? value.join(', ') : value}`)
    upstream.write(`GET /websockify HTTP/1.1\r\nHost: 127.0.0.1:${port}\r\n${headers.join('\r\n')}\r\n\r\n`)
    if (head.length) upstream.write(head)
    socket.pipe(upstream)
    upstream.pipe(socket)
  })
  upstream.on('error', close)
  upstream.on('close', close)
  socket.on('error', close)
  socket.on('close', close)
})

await app.listen({ port: PORT, host: '127.0.0.1' })
// Antworten, die beim letzten Beenden noch liefen, als unterbrochen markieren (mit „Noch einmal“ im Chat)
const interrupted = markInterrupted()
if (interrupted.length) app.log.info(`Durch Neustart unterbrochen: ${interrupted.length} Chat(s)`)
startScheduler(userName)
startTriggers()
startProactive()
startUpdates()
// Unbenutzte Bildschirme schlafen legen (siehe screens.ts)
setInterval(() => void sleepIdleScreens().catch(() => {}), 5 * 60_000).unref()
// Aufräumen nach einem Absturz. Für Tests mit fremdem Datenordner abschaltbar (MYBOT_NO_CLEANUP=1), damit nichts gelöscht wird,
// was zu den echten Daten gehört.
if (process.env.MYBOT_NO_CLEANUP !== '1') {
  cleanupOldUploads()
  cleanupStaleRuns()
    .then(cleanupOrphanProfiles)
    .catch(() => {})
}
