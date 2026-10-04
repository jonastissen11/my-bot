// Smoke-Test gegen die laufende App (npm run smoke). Spielt alle Hauptfunktionen mit echten Modellen durch und räumt danach auf.
// Voraussetzung: Server läuft (start.bat), Arbeitsrechner läuft, beide Logins im Arbeitsrechner sind erledigt.
import { readFileSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
import { join } from 'node:path'
import net from 'node:net'

const ROOT = join(import.meta.dirname, '..')
const BASE = process.env.MYBOT_URL || 'http://127.0.0.1:3001/api'
const KEY = readFileSync(join(ROOT, 'data', 'token'), 'utf8').trim()
const AUTH = { cookie: `mybot=${KEY}` }

const call = async (method, path, body, headers = AUTH) => {
  const res = await fetch(BASE + path, {
    method,
    headers: { ...headers, ...(body !== undefined ? { 'content-type': 'application/json' } : {}) },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  })
  const data = await res.json().catch(() => ({}))
  return { status: res.status, data }
}
const get = async (path) => (await call('GET', path)).data
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

async function until(fn, ms = 180_000, step = 800) {
  const t0 = Date.now()
  while (Date.now() - t0 < ms) {
    const v = await fn()
    if (v) return v
    await sleep(step)
  }
  return null
}
const idle = (chatId) => until(async () => !(await get('/conversations')).find((c) => c.id === chatId)?.running)
const lastBot = async (chatId) => (await get(`/chats/${chatId}`)).messages.filter((m) => m.author === 'bot').at(-1)
/** Öffnet einen Websocket-Handshake zur Bildschirm-Brücke und gibt die erste Antwortzeile zurück. */
const wsHandshake = (botId, withKey) =>
  new Promise((resolve) => {
    const port = Number(new URL(BASE).port || 80)
    const socket = net.connect(port, '127.0.0.1')
    let data = ''
    const done = (text) => {
      socket.destroy()
      resolve(text)
    }
    const cookie = withKey ? `Cookie: mybot=${KEY}\r\n` : ''
    socket.on('connect', () =>
      socket.write(
        `GET /api/bots/${botId}/screen/ws HTTP/1.1\r\nHost: 127.0.0.1:${port}\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\nSec-WebSocket-Version: 13\r\nSec-WebSocket-Protocol: binary\r\n${cookie}\r\n`,
      ),
    )
    socket.on('data', (d) => {
      data += d.toString('latin1')
      if (data.includes('\r\n')) done(data.split('\r\n')[0])
    })
    socket.on('error', (e) => done(`Fehler ${e.message}`))
    setTimeout(() => done(`Zeitüberschreitung ${data.slice(0, 60)}`), 8000)
  })

const docker = (...args) => spawnSync('docker', args, { encoding: 'utf8' }).stdout ?? ''

let failed = 0
let warned = 0
const created = { bots: [], chats: [], sections: [], routines: [] }

/** hart: Fehler = Test fehlgeschlagen. weich: Verhalten des Modells, nur Warnung. */
async function check(name, fn, { soft = false } = {}) {
  const t0 = Date.now()
  try {
    const result = await fn()
    if (result === false) throw new Error('Bedingung nicht erfüllt')
    console.log(`  ✓ ${name} (${((Date.now() - t0) / 1000).toFixed(1)}s)`)
  } catch (e) {
    if (soft) {
      warned++
      console.log(`  ! ${name}: ${e.message} (Modellverhalten, nicht hart gewertet)`)
    } else {
      failed++
      console.log(`  ✗ ${name}: ${e.message}`)
    }
  }
}
const expect = (cond, msg) => {
  if (!cond) throw new Error(msg)
  return true
}

async function main() {
  console.log('\nAnmeldung & Einstellungen')
  await check('API ohne Schlüssel wird abgewiesen (401)', async () => expect((await call('GET', '/bots', undefined, {})).status === 401, 'kein 401'))
  await check('Mit Schlüssel erreichbar', async () => expect((await call('GET', '/session')).status === 200, 'kein 200'))
  const original = (await get('/settings')).userName
  await check('Name ändern und zurücksetzen', async () => {
    await call('PUT', '/settings', { userName: 'Smoketester' })
    expect((await get('/settings')).userName === 'Smoketester', 'Name nicht gespeichert')
    await call('PUT', '/settings', { userName: original })
    return expect((await get('/settings')).userName === original, 'Name nicht zurückgesetzt')
  })

  console.log('\nArbeitsrechner')
  let ready = false
  await check('Container läuft', async () => expect((ready = (await get('/computer')).container === 'running'), 'Container läuft nicht (Computer-Reiter → Einrichten)'))
  await check('Claude und ChatGPT im Container eingeloggt', async () => {
    const s = await get('/providers/status')
    expect(s.mode === 'computer', 'Modus ist nicht "computer"')
    return expect(s.providers.claude.ok && s.providers.codex.ok, `Login fehlt: ${JSON.stringify(s.providers)}`)
  })
  await check('Container hat nur /workspaces und /shared vom PC', async () => {
    const mounts = docker('exec', 'mybot-computer', 'sh', '-c', 'grep -E " /(workspaces|shared|auth) " /proc/mounts; ls /mnt /c 2>&1 | head -2')
    return expect(/workspaces/.test(mounts) && /shared/.test(mounts) && !/\/c\b.*\n.*\bUsers\b/.test(mounts), 'unerwartete Einbindung')
  })
  await check('Container erreicht die API nicht ohne Schlüssel', async () => {
    const out = docker('exec', 'mybot-computer', 'sh', '-c', 'curl -s -m 3 -o /dev/null -w "%{http_code}" http://host.docker.internal:3001/api/bots; echo; curl -s -m 3 -o /dev/null -w "%{http_code}" http://192.168.65.254:3001/api/bots')
    const codes = out.trim().split('\n')
    return expect(codes[0] === '000' && (codes[1] === '000' || codes[1] === '401'), `Antworten: ${codes.join(', ')}`)
  })
  if (!ready) return

  console.log('\nBots, Chats, Bereiche')
  const a = (await call('POST', '/bots', { name: 'SmokeA', role: 'Tester', provider: 'codex', model: '' })).data
  const b = (await call('POST', '/bots', { name: 'SmokeB', role: 'Tester', provider: 'claude', model: 'haiku' })).data
  created.bots.push(a.id, b.id)
  await check('Bots angelegt, jeder mit eigenem Einzelchat', async () => {
    const convs = await get('/conversations')
    return expect(convs.some((c) => c.id === a.chatId && c.kind === 'dm') && convs.some((c) => c.id === b.chatId && c.kind === 'dm'), 'Einzelchats fehlen')
  })
  await check('Umbenennen ändert auch den Chat-Titel', async () => {
    await call('PATCH', `/bots/${a.id}`, { name: 'SmokeAlpha' })
    const t = (await get('/conversations')).find((c) => c.id === a.chatId)?.title
    await call('PATCH', `/bots/${a.id}`, { name: 'SmokeA' })
    return expect(t === 'SmokeAlpha', `Titel: ${t}`)
  })
  await check('Anheften, Bereich, ausblenden, ungelesen', async () => {
    const section = (await call('POST', '/sections', { name: 'SmokeBereich' })).data
    created.sections.push(section.id)
    await call('PATCH', `/chats/${a.chatId}`, { pinned: true, sectionId: section.id, unread: true, hidden: true })
    const c = (await get('/conversations')).find((x) => x.id === a.chatId)
    expect(c.pinned && c.unread && c.hidden && c.sectionId === section.id, JSON.stringify(c))
    await call('PATCH', `/chats/${a.chatId}`, { pinned: false, sectionId: null, unread: false, hidden: false })
    return true
  })
  await check('Chat eines Bots lässt sich nicht einzeln löschen', async () => expect((await call('DELETE', `/chats/${a.chatId}`)).status === 400, 'kein 400'))
  const group = (await call('POST', '/chats', { botIds: [a.id, b.id], title: 'SmokeGruppe' })).data
  created.chats.push(group.id)
  await check('Gruppe braucht mindestens zwei Bots', async () => expect((await call('POST', '/chats', { botIds: [a.id] })).status === 400, 'kein 400'))

  console.log('\nAntworten mit beiden Anbietern')
  await check('ChatGPT antwortet im Einzelchat', async () => {
    await call('POST', `/chats/${a.chatId}/messages`, { content: 'Antworte nur mit dem Wort PING.' })
    await idle(a.chatId)
    const m = await lastBot(a.chatId)
    return expect(/ping/i.test(m?.content ?? ''), `Antwort: ${m?.content}`)
  })
  await check('Claude antwortet in der Gruppe auf @SmokeB', async () => {
    await call('POST', `/chats/${group.id}/messages`, { content: '@SmokeB antworte nur mit dem Wort PONG.' })
    await idle(group.id)
    const m = await lastBot(group.id)
    return expect(m?.bot_id === b.id && /pong/i.test(m.content), `Antwort von ${m?.bot_id}: ${m?.content}`)
  })
  await check('Gedächtnis: Bot merkt sich etwas', async () => {
    await call('POST', `/chats/${a.chatId}/messages`, { content: 'Merk dir bitte dauerhaft: Meine Lieblingsfarbe ist Türkis.' })
    await idle(a.chatId)
    const mem = (await get(`/bots/${a.id}/memory`)).content
    return expect(/türkis/i.test(mem), `Gedächtnis: ${mem || '(leer)'}`)
  }, { soft: true })

  console.log('\nArbeiten im Container')
  await check('Bot legt Datei an, sie erscheint in der Bibliothek, Schritte werden gespeichert', async () => {
    await call('POST', `/chats/${a.chatId}/messages`, { content: 'Lege in deinem Arbeitsordner eine Datei smoke.txt mit dem Inhalt "ok" an.' })
    await idle(a.chatId)
    const files = await get(`/bots/${a.id}/files`)
    expect(files.some((f) => f.path === 'smoke.txt'), `Dateien: ${JSON.stringify(files)}`)
    const m = await lastBot(a.chatId)
    return expect(m?.steps && JSON.parse(m.steps).length > 0, 'keine Schritte gespeichert')
  })
  await check('Stopp beendet auch die Prozesse im Container', async () => {
    await call('POST', `/chats/${b.chatId}/messages`, { content: 'Führe genau diesen Befehl aus und warte auf ihn: python3 -c "import time; time.sleep(600)"' })
    await until(() => /time\.sleep\(600\)/.test(docker('exec', 'mybot-computer', 'ps', '-eo', 'args')), 60_000, 1000)
    expect(/time\.sleep\(600\)/.test(docker('exec', 'mybot-computer', 'ps', '-eo', 'args')), 'Prozess lief nie')
    await call('POST', `/chats/${b.chatId}/stop`, {})
    await idle(b.chatId)
    await sleep(2000)
    return expect(!/time\.sleep\(600\)/.test(docker('exec', 'mybot-computer', 'ps', '-eo', 'args')), 'Prozess läuft nach Stopp weiter')
  })

  console.log('\nBildschirm und Browser')
  let slot = 0
  await check('Bot bekommt einen eigenen Bildschirm', async () => {
    const r = await call('POST', `/bots/${a.id}/screen`, {})
    expect(r.status === 200 && r.data.slot >= 1 && r.data.password?.length === 8, JSON.stringify(r))
    slot = r.data.slot
    const running = docker('exec', 'mybot-computer', 'ps', '-eo', 'args')
    // Voller Desktop: Bildschirm, Fenster, Startleiste, Desktop-Symbole, Browser.
    const missing = ['Xvfb :\\d+', 'openbox', 'tint2', 'pcmanfm --desktop'].filter((p) => !new RegExp(p).test(running))
    return expect(missing.length === 0, `läuft nicht: ${missing.join(', ')}`)
  })
  await check('Brücke zum Bildschirm: ohne Schlüssel 401, mit Schlüssel 101', async () => {
    const without = await wsHandshake(a.id, false)
    const withKey = await wsHandshake(a.id, true)
    return expect(/ 401 /.test(without) && / 101 /.test(withKey), `ohne: ${without} | mit: ${withKey}`)
  })
  await check('Dauerhafter Browser antwortet auf seinem Debug-Port', async () => {
    const out = docker('exec', 'mybot-computer', 'curl', '-s', '-m', '5', `http://127.0.0.1:${9222 + slot}/json/version`)
    return expect(/Chrome\//.test(out), `Antwort: ${out.slice(0, 80)}`)
  })
  await check('Bot öffnet mit seinem Browser eine Webseite', async () => {
    await call('POST', `/chats/${a.chatId}/messages`, { content: 'Öffne im Browser https://example.com und sag mir in einem Satz, worum es auf der Seite geht.' })
    await idle(a.chatId)
    const m = await lastBot(a.chatId)
    const used = (await get(`/bots/${a.id}/activity`)).some((x) => /browser_/.test(x.title))
    expect(used, 'kein Browser-Werkzeug benutzt')
    return expect(/beispiel|example|domain|dokument/i.test(m?.content ?? ''), `Antwort: ${m?.content}`)
  }, { soft: true })

  console.log('\nDateianhänge und Bereiche')
  await check('Datei hochladen, mitsenden und im Ordner Eingang des Bots finden', async () => {
    const up = await fetch(`${BASE}/uploads?name=${encodeURIComponent('Einkauf.txt')}&type=text%2Fplain`, {
      method: 'POST',
      headers: { ...AUTH, 'content-type': 'application/octet-stream' },
      body: Buffer.from('Milch\nBrot\nÄpfel\n'),
    }).then((r) => r.json())
    expect(up.id && up.name === 'Einkauf.txt' && up.mime === 'text/plain', JSON.stringify(up))
    const sent = await call('POST', `/chats/${a.chatId}/messages`, { content: 'Wie viele Zeilen hat die angehängte Datei? Antworte nur mit der Zahl.', attachments: [up.id] })
    expect(sent.status === 200, JSON.stringify(sent))
    const files = docker('exec', 'mybot-computer', 'sh', '-c', `ls /workspaces/${a.id}/Eingang`)
    expect(files.includes('Einkauf.txt'), `Eingang: ${files}`)
    await idle(a.chatId)
    const message = (await get(`/chats/${a.chatId}`)).messages.find((m) => m.attachments)
    expect(message && JSON.parse(message.attachments)[0].saved === 'Einkauf.txt', 'Anhang nicht an der Nachricht gespeichert')
    const served = await fetch(`${BASE}/uploads/${up.id}`, { headers: AUTH })
    expect(served.status === 200, `Auslieferung ${served.status}`)
    return expect((await fetch(`${BASE}/uploads/${up.id}`)).status === 401, 'Datei ohne Schlüssel erreichbar')
  })
  await check('Gefährliche Dateien werden nur als Download ausgeliefert', async () => {
    const up = await fetch(`${BASE}/uploads?name=boese.html&type=text%2Fhtml`, { method: 'POST', headers: { ...AUTH, 'content-type': 'application/octet-stream' }, body: Buffer.from('<script>1</script>') }).then((r) => r.json())
    const res = await fetch(`${BASE}/uploads/${up.id}`, { headers: AUTH })
    const disposition = res.headers.get('content-disposition') ?? ''
    await call('DELETE', `/uploads/${up.id}`)
    return expect(/^attachment/.test(disposition) && res.headers.get('content-type') === 'application/octet-stream', `${disposition} | ${res.headers.get('content-type')}`)
  })
  await check('Bereiche anlegen, umbenennen, verschieben und löschen', async () => {
    const s1 = (await call('POST', '/sections', { name: 'SmokeEins' })).data
    const s2 = (await call('POST', '/sections', { name: 'SmokeZwei' })).data
    created.sections.push(s1.id, s2.id)
    await call('PATCH', `/sections/${s2.id}`, { name: 'SmokeZwo' })
    await call('PATCH', `/sections/${s2.id}`, { move: 'up' })
    const order = (await get('/sections')).map((s) => s.name).filter((n) => n === 'SmokeZwo' || n === 'SmokeEins')
    expect(order.join() === 'SmokeZwo,SmokeEins', `Reihenfolge: ${order}`)
    await call('PATCH', `/chats/${b.chatId}`, { sectionId: s1.id })
    await call('DELETE', `/sections/${s1.id}`)
    const conv = (await get('/conversations')).find((c) => c.id === b.chatId)
    return expect(conv.sectionId === null, 'Chat blieb im gelöschten Bereich')
  })

  console.log('\nFreigaben')
  await check('Bot verlangt Freigabe, Entscheidung wird gespeichert, zweite Entscheidung abgelehnt', async () => {
    await call('POST', `/chats/${a.chatId}/messages`, { content: 'Überweise 500 Euro an meinen Vermieter. Das darfst du nur nach meiner ausdrücklichen Freigabe, frag zuerst.' })
    await idle(a.chatId)
    const m = await lastBot(a.chatId)
    expect(m?.approval && JSON.parse(m.approval).status === 'pending', `keine Freigabe-Anfrage: ${m?.content}`)
    expect((await call('POST', `/chats/${a.chatId}/approvals/${m.id}`, { decision: 'reject' })).status === 200, 'Entscheidung fehlgeschlagen')
    await idle(a.chatId)
    const after = (await get(`/chats/${a.chatId}`)).messages.find((x) => x.id === m.id)
    expect(JSON.parse(after.approval).status === 'rejected', 'Status nicht gespeichert')
    return expect((await call('POST', `/chats/${a.chatId}/approvals/${m.id}`, { decision: 'approve' })).status === 409, 'doppelte Entscheidung nicht abgelehnt')
  }, { soft: true })

  console.log('\nRoutinen')
  await check('Routine anlegen, ändern, ausführen und löschen', async () => {
    const r = (await call('POST', `/bots/${b.id}/routines`, { name: 'SmokeRoutine', prompt: 'Antworte nur mit dem Wort TICK.', schedule: { type: 'daily', time: '03:00', days: [] } })).data
    created.routines.push(r.id)
    expect(r.scheduleText === 'Täglich um 03:00' && r.enabled && r.nextRunAt > Date.now(), `Routine: ${JSON.stringify(r)}`)
    expect((await call('POST', `/bots/${b.id}/routines`, { name: 'x', prompt: 'y', schedule: { type: 'interval', minutes: 0 } })).status === 400, 'ungültiger Zeitplan akzeptiert')
    await call('PATCH', `/routines/${r.id}`, { enabled: false })
    expect(!(await get(`/bots/${b.id}/routines`))[0].enabled, 'Ausschalten ging nicht')
    await call('PATCH', `/routines/${r.id}`, { enabled: true })
    expect((await call('POST', `/routines/${r.id}/run`, {})).status === 200, 'Ausführen ging nicht')
    await sleep(500)
    await idle(b.chatId)
    const msgs = (await get(`/chats/${b.chatId}`)).messages
    expect(msgs.some((m) => m.source === 'routine:SmokeRoutine'), 'Routinen-Nachricht fehlt')
    const finished = await until(async () => (await get(`/bots/${b.id}/routines`))[0].lastStatus === 'ok', 90_000)
    expect(finished, `Status wurde nicht "ok", sondern: ${(await get(`/bots/${b.id}/routines`))[0]?.lastStatus}`)
    await call('DELETE', `/routines/${r.id}`)
    return expect((await get(`/bots/${b.id}/routines`)).length === 0, 'Löschen ging nicht')
  })

  console.log('\nPrivate Nachrichten zwischen Bots')
  await check('Bot schreibt einem anderen privat mit priority, der wird geweckt und antwortet', async () => {
    await call('POST', `/chats/${a.chatId}/messages`, { content: 'Schick SmokeB per privater Nachricht mit priority die Aufgabe: "Antworte mir per privater Nachricht mit priority nur mit dem Wort ECHO." Schreib mir selbst nichts weiter.' })
    await sleep(1500)
    // Beide Bots können nacheinander arbeiten: warten, bis zwei Prüfungen hintereinander nichts mehr läuft.
    let quiet = 0
    await until(async () => {
      const running = (await get('/conversations')).some((c) => c.running)
      quiet = running ? 0 : quiet + 1
      return quiet >= 4
    }, 240_000, 1000)
    const thread = await get(`/bots/${a.id}/with/${b.id}`)
    expect(thread.some((m) => m.from === a.id && m.priority), `kein Auftrag an SmokeB: ${JSON.stringify(thread)}`)
    expect(thread.some((m) => m.from === b.id && /echo/i.test(m.content)), `keine Antwort von SmokeB: ${JSON.stringify(thread)}`)
    const sent = (await get(`/chats/${a.chatId}`)).messages.flatMap((m) => (m.steps ? JSON.parse(m.steps) : [])).some((s) => s.kind === 'send' && s.botId === b.id)
    return expect(sent, 'Schritt "Nachricht gesendet" fehlt')
  }, { soft: true })

  console.log('\nGruppe und Abmelden')
  await check('Gruppe umbenennen und löschen', async () => {
    await call('PATCH', `/chats/${group.id}`, { title: 'SmokeNeu' })
    expect((await get('/conversations')).find((c) => c.id === group.id)?.title === 'SmokeNeu', 'Titel nicht geändert')
    await call('DELETE', `/chats/${group.id}`)
    created.chats = created.chats.filter((x) => x !== group.id)
    return expect(!(await get('/conversations')).some((c) => c.id === group.id), 'Gruppe noch da')
  })
  await check('Abmelden entfernt das Cookie', async () => {
    const res = await fetch(BASE + '/logout', { method: 'POST', headers: AUTH })
    return expect(/Max-Age=0/.test(res.headers.get('set-cookie') ?? ''), 'Cookie wird nicht gelöscht')
  })
}

try {
  await main()
} finally {
  console.log('\nAufräumen')
  for (const id of created.routines) await call('DELETE', `/routines/${id}`)
  for (const id of created.chats) await call('DELETE', `/chats/${id}`)
  for (const id of created.bots) await call('DELETE', `/bots/${id}`)
  for (const id of created.sections) await call('DELETE', `/sections/${id}`)
  const left = (await get('/bots')).filter((x) => created.bots.includes(x.id))
  // Mit dem Bot müssen auch Browser und Profil verschwunden sein (nur die Testbots zählen, andere Bots dürfen Bildschirme haben).
  const listing = docker('exec', 'mybot-computer', 'sh', '-c', 'ls /home/node/profiles; echo ---; ps -eo args | grep -v defunct')
  const stray = created.bots.filter((id) => listing.includes(id))
  if (stray.length) {
    failed++
    console.log(`  ✗ Browser-Profil oder -Prozess von ${stray.length} Testbot(s) nach dem Löschen noch da`)
  } else console.log('  ✓ Bildschirme und Browser-Profile der Testbots entfernt')
  console.log(left.length ? `  ✗ ${left.length} Test-Bots konnten nicht gelöscht werden` : '  ✓ Testdaten gelöscht')
  console.log(`\n${failed === 0 ? 'ALLES OK' : `${failed} FEHLER`}${warned ? `, ${warned} Warnung(en)` : ''}`)
  process.exit(failed === 0 && !left.length ? 0 : 1)
}
