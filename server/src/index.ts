import Fastify, { type FastifyReply, type FastifyRequest } from 'fastify'
import fastifyStatic from '@fastify/static'
import net from 'node:net'
import { randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, readdirSync, statSync } from 'node:fs'
import { join, relative, resolve } from 'node:path'
import { db, type Bot, type Chat, type Message, type Routine, type Section } from './db.js'
import { providers } from './providers/index.js'
import { SHARED_DIR, deleteBotFiles, readMemory, workspaceDir, writeMemory } from './memory.js'
import { isRunning, runningChatIds, snapshot, startRound, stopRun, subscribe } from './runs.js'
import { createRoutine, routineView, updateRoutine } from './routines.js'
import { runRoutine, startScheduler } from './scheduler.js'
import { bus, changed, trackUi } from './events.js'
import { setSetting, userName } from './settings.js'
import { botsOfChat, dmChatOf } from './chats.js'
import { cleanupStaleRuns, computerReady, computerStatus, containerExecutor, restartComputer, setupComputer } from './computer.js'
import { hostExecutor } from './providers/cli.js'
import type { Step } from './providers/types.js'
import { TOKEN, cookieToken, tokenOk, vncPassword } from './auth.js'
import { cleanupOrphanProfiles, ensureScreen, releaseScreen, slotOf, wsPortOf } from './screens.js'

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
  if (!tokenOk(cookieToken(req.headers.cookie))) return reply.code(401).send({ error: 'Nicht angemeldet' })
})

// Jede ändernde Anfrage meldet der Oberfläche (auch in anderen Tabs), dass sie neu laden soll.
app.addHook('onResponse', async (req) => {
  if (req.method !== 'GET' && req.url.startsWith('/api/') && !req.url.startsWith('/api/login')) changed()
})

app.post<{ Body: { key?: string } }>('/api/login', async (req, reply) => {
  if (!tokenOk(req.body?.key?.trim())) return reply.code(401).send({ error: 'Falscher Schlüssel' })
  reply.header('Set-Cookie', `mybot=${TOKEN}; Path=/; HttpOnly; SameSite=Strict; Max-Age=31536000`)
  return { ok: true }
})

app.get('/api/session', async () => ({ ok: true }))

app.post('/api/logout', async (_req, reply) => {
  reply.header('Set-Cookie', 'mybot=; Path=/; HttpOnly; SameSite=Strict; Max-Age=0')
  return { ok: true }
})

// ---------- Einstellungen ----------

app.get('/api/settings', async () => ({ userName: userName() }))

app.put<{ Body: { userName?: string } }>('/api/settings', async (req, reply) => {
  const name = req.body?.userName?.trim()
  if (name !== undefined) {
    if (!name || name.length > 40) return reply.code(400).send({ error: 'Der Name darf nicht leer und höchstens 40 Zeichen lang sein' })
    setSetting('userName', name)
  }
  return { userName: userName() }
})

// ---------- Anbieter ----------

app.get('/api/providers', async () =>
  Object.values(providers).map((p) => ({ id: p.id, label: p.label, models: p.models })),
)

/** Login-Status der Anbieter dort, wo die Bots tatsächlich laufen (Arbeitsrechner, sonst PC). */
app.get('/api/providers/status', async () => {
  const inComputer = await computerReady()
  const exec = inComputer ? containerExecutor() : hostExecutor(process.cwd())
  const entries = await Promise.all(Object.values(providers).map(async (p) => [p.id, await p.status(exec)] as const))
  return { mode: inComputer ? 'computer' : 'host', providers: Object.fromEntries(entries) }
})

// ---------- Arbeitsrechner (Docker) ----------

app.get('/api/computer', async () => computerStatus())

app.post<{ Body: { rebuild?: boolean } }>('/api/computer/setup', async (req) => {
  void setupComputer(!!req.body?.rebuild) // läuft im Hintergrund, Fortschritt über GET /api/computer
  return { ok: true }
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

app.post('/api/computer/restart', async () => {
  await restartComputer()
  return { ok: true }
})

// ---------- Bots ----------

interface BotInput {
  name?: string
  role?: string
  instructions?: string
  provider?: string
  model?: string
  color?: string
}

function validateBot(input: BotInput, partial: boolean): string | null {
  if (!partial || input.name !== undefined) {
    if (!input.name?.trim()) return 'Name fehlt'
    if (input.name.length > 40) return 'Name ist zu lang'
  }
  if (!partial || input.provider !== undefined) {
    if (!input.provider || !providers[input.provider]) return 'Unbekannter Anbieter'
  }
  return null
}

app.get('/api/bots', async () => all<Bot>('SELECT * FROM bots ORDER BY created_at'))

app.post<{ Body: BotInput }>('/api/bots', async (req, reply) => {
  const err = validateBot(req.body ?? {}, false)
  if (err) return reply.code(400).send({ error: err })
  const b = req.body
  const id = randomUUID()
  const name = b.name!.trim()
  run(
    'INSERT INTO bots (id, name, role, instructions, provider, model, color, created_at) VALUES (?,?,?,?,?,?,?,?)',
    id, name, b.role ?? '', b.instructions ?? '', b.provider!, b.model ?? '', b.color ?? '', now(),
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
    'UPDATE bots SET name=?, role=?, instructions=?, provider=?, model=?, color=? WHERE id=?',
    b.name.trim(), b.role, b.instructions, b.provider, b.model, b.color, bot.id,
  )
  run(
    "UPDATE chats SET title = ? WHERE kind = 'dm' AND id IN (SELECT chat_id FROM chat_bots WHERE bot_id = ?)",
    b.name.trim(), bot.id,
  )
  return one<Bot>('SELECT * FROM bots WHERE id = ?', bot.id)
})

app.delete<{ Params: { id: string } }>('/api/bots/:id', async (req) => {
  await releaseScreen(req.params.id).catch(() => {}) // vor dem Löschen, solange der Slot noch bekannt ist
  run("DELETE FROM chats WHERE kind = 'dm' AND id IN (SELECT chat_id FROM chat_bots WHERE bot_id = ?)", req.params.id)
  run('DELETE FROM bots WHERE id = ?', req.params.id)
  deleteBotFiles(req.params.id)
  return { ok: true }
})

/** Die letzten Arbeitsschritte eines Bots (für den Reiter „Computer"). */
/** Das private Gespräch zweier Bots: alle Nachrichten, die sie sich gegenseitig geschickt haben, in zeitlicher Reihenfolge. */
app.get<{ Params: { a: string; b: string } }>('/api/bots/:a/with/:b', async (req) => {
  const out: { id: string; from: string; to: string; content: string; priority: boolean; created_at: number }[] = []
  for (const [to, from] of [[req.params.a, req.params.b], [req.params.b, req.params.a]]) {
    const dm = dmChatOf(to)
    if (!dm) continue
    const rows = all<Message>("SELECT * FROM messages WHERE chat_id = ? AND source LIKE ? ORDER BY created_at, rowid", dm.id, `from-bot:${from}:%`)
    for (const r of rows) out.push({ id: r.id, from, to, content: r.content, priority: r.source?.endsWith(':1') ?? false, created_at: r.created_at })
  }
  return out.sort((x, y) => x.created_at - y.created_at)
})

app.get<{ Params: { id: string } }>('/api/bots/:id/activity', async (req) => {
  const rows = all<{ steps: string; created_at: number }>(
    "SELECT steps, created_at FROM messages WHERE bot_id = ? AND steps IS NOT NULL ORDER BY created_at DESC, rowid DESC LIMIT 15",
    req.params.id,
  )
  return rows
    .flatMap((r) => (JSON.parse(r.steps) as Step[]).filter((s) => s.kind !== 'note').map((s) => ({ ...s, at: r.created_at })))
    .slice(0, 60)
})

app.get<{ Params: { id: string } }>('/api/bots/:id/memory', async (req) => ({
  content: readMemory(req.params.id),
}))

app.put<{ Params: { id: string }; Body: { content: string } }>('/api/bots/:id/memory', async (req, reply) => {
  if (!one('SELECT id FROM bots WHERE id = ?', req.params.id)) return reply.code(404).send({ error: 'Bot nicht gefunden' })
  writeMemory(req.params.id, req.body?.content ?? '')
  return { ok: true }
})

/** Alle Dateien unter einem Ordner, neueste zuerst (für den Reiter „Bibliothek"). */
function listFiles(root: string) {
  const files: { path: string; size: number; modified: number }[] = []
  const walk = (dir: string) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const full = join(dir, entry.name)
      if (entry.isDirectory()) walk(full)
      else if (entry.isFile() && files.length < 500) {
        const st = statSync(full)
        files.push({ path: relative(root, full).replaceAll('\\', '/'), size: st.size, modified: st.mtimeMs })
      }
    }
  }
  walk(root)
  return files.sort((a, b) => b.modified - a.modified)
}

app.get<{ Params: { id: string } }>('/api/bots/:id/files', async (req, reply) => {
  if (!one('SELECT id FROM bots WHERE id = ?', req.params.id)) return reply.code(404).send({ error: 'Bot nicht gefunden' })
  return listFiles(workspaceDir(req.params.id))
})

/** Der Ordner /shared, den alle Bots sehen. */
app.get('/api/shared/files', async () => {
  mkdirSync(SHARED_DIR, { recursive: true })
  return listFiles(SHARED_DIR)
})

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

app.patch<{ Params: { id: string }; Body: { name?: string } }>('/api/sections/:id', async (req) => {
  if (req.body?.name?.trim()) run('UPDATE sections SET name = ? WHERE id = ?', req.body.name.trim(), req.params.id)
  return { ok: true }
})

app.delete<{ Params: { id: string } }>('/api/sections/:id', async (req) => {
  run('UPDATE chats SET section_id = NULL WHERE section_id = ?', req.params.id)
  run('DELETE FROM sections WHERE id = ?', req.params.id)
  return { ok: true }
})

// ---------- Unterhaltungen ----------

/** Alle Unterhaltungen für die Seitenleiste, neueste Aktivität zuerst. */
app.get('/api/conversations', async () => {
  const rows = all<Chat & { preview: string | null; last_at: number | null }>(`
    SELECT c.*,
      (SELECT content FROM messages m WHERE m.chat_id = c.id AND m.content != '' ORDER BY m.created_at DESC, m.rowid DESC LIMIT 1) AS preview,
      (SELECT created_at FROM messages m WHERE m.chat_id = c.id ORDER BY m.created_at DESC, m.rowid DESC LIMIT 1) AS last_at
    FROM chats c`)
  const running = new Set(runningChatIds())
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
      preview: c.preview ?? '',
      lastAt: c.last_at ?? c.created_at,
      botIds: botsOfChat(c.id).map((b) => b.id),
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
  if (b.sectionId !== undefined) run('UPDATE chats SET section_id = ? WHERE id = ?', b.sectionId, chat.id)
  return { ok: true }
})

app.delete<{ Params: { id: string } }>('/api/chats/:id', async (req, reply) => {
  const chat = one<Chat>('SELECT * FROM chats WHERE id = ?', req.params.id)
  if (chat?.kind === 'dm') return reply.code(400).send({ error: 'Der Chat eines Bots lässt sich nur mit dem Bot löschen' })
  run('DELETE FROM chats WHERE id = ?', req.params.id)
  return { ok: true }
})

app.get<{ Params: { id: string } }>('/api/chats/:id', async (req, reply) => {
  const chat = one<Chat>('SELECT * FROM chats WHERE id = ?', req.params.id)
  if (!chat) return reply.code(404).send({ error: 'Chat nicht gefunden' })
  return {
    ...chat,
    bots: botsOfChat(chat.id),
    messages: all<Message>('SELECT * FROM messages WHERE chat_id = ? ORDER BY created_at, rowid', chat.id),
  }
})

// ---------- Nachrichten, Live-Stream, Freigaben ----------

/** Startet die Antwort im Hintergrund. Der Fortschritt kommt über GET /api/chats/:id/stream. */
app.post<{ Params: { id: string }; Body: { content: string } }>('/api/chats/:id/messages', async (req, reply) => {
  const chat = one<Chat>('SELECT * FROM chats WHERE id = ?', req.params.id)
  if (!chat) return reply.code(404).send({ error: 'Chat nicht gefunden' })
  const content = req.body?.content?.trim()
  if (!content) return reply.code(400).send({ error: 'Nachricht ist leer' })

  const bots = botsOfChat(chat.id)
  if (bots.length === 0) return reply.code(400).send({ error: 'Dieser Chat hat keine Bots mehr' })
  if (isRunning(chat.id)) return reply.code(409).send({ error: 'Die Bots antworten noch' })

  startRound({ chat, bots, content, userName: userName() })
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
  req.raw.on('close', () => {
    clearInterval(heartbeat)
    cleanup()
  })
}

app.get<{ Params: { id: string } }>('/api/chats/:id/stream', (req, reply) =>
  openStream(req, reply, (send) => {
    send('snapshot', snapshot(req.params.id))
    return subscribe(req.params.id, ({ type, ...data }) => send(type, data))
  }),
)

app.post<{ Params: { id: string; messageId: string }; Body: { decision?: 'approve' | 'reject' } }>(
  '/api/chats/:id/approvals/:messageId',
  async (req, reply) => {
    const chat = one<Chat>('SELECT * FROM chats WHERE id = ?', req.params.id)
    const message = one<Message>('SELECT * FROM messages WHERE id = ? AND chat_id = ?', req.params.messageId, req.params.id)
    if (!chat || !message?.approval) return reply.code(404).send({ error: 'Freigabe nicht gefunden' })
    const approval = JSON.parse(message.approval) as { text: string; status: string }
    if (approval.status !== 'pending') return reply.code(409).send({ error: 'Über diese Freigabe wurde schon entschieden' })
    const decision = req.body?.decision
    if (decision !== 'approve' && decision !== 'reject') return reply.code(400).send({ error: 'Entscheidung fehlt' })
    if (isRunning(chat.id)) return reply.code(409).send({ error: 'Die Bots antworten noch' })

    run('UPDATE messages SET approval = ? WHERE id = ?', JSON.stringify({ ...approval, status: decision === 'approve' ? 'approved' : 'rejected' }), message.id)
    const content =
      decision === 'approve'
        ? `Freigabe erteilt: ${approval.text}\nBitte mach jetzt weiter.`
        : `Freigabe abgelehnt: ${approval.text}\nFühre das nicht aus. Schlage bei Bedarf eine Alternative vor.`
    startRound({ chat, bots: botsOfChat(chat.id), content, userName: userName(), to: message.bot_id ?? undefined })
    return { ok: true }
  },
)

// ---------- Globale Ereignisse (Seitenleiste, Benachrichtigungen) ----------

app.get('/api/events', (req, reply) =>
  openStream(req, reply, (send) => {
    trackUi(1)
    const onChanged = () => send('changed', {})
    const onNotify = (n: unknown) => send('notify', n)
    bus.on('changed', onChanged)
    bus.on('notify', onNotify)
    return () => {
      trackUi(-1)
      bus.off('changed', onChanged)
      bus.off('notify', onNotify)
    }
  }),
)

// ---------- Routinen ----------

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
  await app.register(fastifyStatic, { root: webDist })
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
  if (!tokenOk(cookieToken(req.headers.cookie))) return reject('401 Unauthorized')
  const slot = slotOf(m[1])
  if (!slot) return reject('404 Not Found')

  const port = wsPortOf(slot)
  const upstream = net.connect(port, '127.0.0.1')
  const close = () => {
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
startScheduler(userName)
// Aufräumen nach einem Absturz. Für Tests mit fremdem Datenordner abschaltbar (MYBOT_NO_CLEANUP=1), damit nichts gelöscht wird,
// was zu den echten Daten gehört.
if (process.env.MYBOT_NO_CLEANUP !== '1') {
  cleanupStaleRuns()
    .then(cleanupOrphanProfiles)
    .catch(() => {})
}
