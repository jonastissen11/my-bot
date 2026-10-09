// Tests für Apps mit Skills und Werkzeug-Schaltern: Der Vermittler filtert gesperrte Werkzeuge einer entfernten App (gegen einen
// nachgebauten MCP-Server mit JSON- und SSE-Antworten), der Google-Server ebenso, und App-Skills erscheinen nur mit verbundener App.
import { mkdtempSync } from 'node:fs'
import { createServer, type Server } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
process.env.MYBOT_DATA_DIR = mkdtempSync(join(tmpdir(), 'mybot-plugins-test-'))

import { strict as assert } from 'node:assert'
import { spawn } from 'node:child_process'
import { after, before, describe, it } from 'node:test'

const { db } = await import('../src/db.js')
const store = await import('../src/apps/store.js')
const { disabledTools, fetchMcpTools, gatedServer, setDisabledTools } = await import('../src/apps/tools.js')
const { googleServer } = await import('../src/apps/google.js')
const { allSkills, createSkill, parseSkillCall } = await import('../src/skills.js')

type McpStdio = { type: 'stdio'; command: string; args: string[]; env: Record<string, string> }

/** Startet einen MCP-Server über stdio und schickt ihm Nachrichten; liefert die Antworten nach ID. */
async function talk(server: McpStdio, messages: object[], wait = 1500): Promise<Map<number, any>> {
  const child = spawn(server.command === 'node' ? process.execPath : server.command, server.args, { env: { ...process.env, ...server.env } })
  let out = ''
  child.stdout.on('data', (d) => (out += d))
  for (const m of messages) child.stdin.write(JSON.stringify(m) + '\n')
  await new Promise((r) => setTimeout(r, wait))
  child.kill()
  const replies = new Map<number, any>()
  for (const line of out.trim().split('\n').filter(Boolean)) {
    const m = JSON.parse(line)
    if (m.id !== undefined) replies.set(m.id, m)
  }
  return replies
}

const TOOLS = [
  { name: 'suchen', title: 'Suchen', annotations: { readOnlyHint: true } },
  { name: 'anlegen', title: 'Anlegen' },
  { name: 'loeschen', title: 'Löschen' },
]

let server: Server
let base = ''
const seen: { calls: string[]; sessions: (string | undefined)[] } = { calls: [], sessions: [] }

before(async () => {
  // Nachgebaute App: initialize als JSON (mit Sitzung), tools/list als SSE, tools/call als JSON
  server = createServer(async (req, res) => {
    const chunks: Buffer[] = []
    for await (const c of req) chunks.push(c as Buffer)
    const m = JSON.parse(Buffer.concat(chunks).toString())
    seen.sessions.push(req.headers['mcp-session-id'] as string | undefined)
    if (req.headers.authorization !== 'Bearer geheim') {
      res.writeHead(401)
      return res.end()
    }
    if (m.id === undefined) {
      res.writeHead(202)
      return res.end()
    }
    if (m.method === 'initialize') {
      res.writeHead(200, { 'Content-Type': 'application/json', 'Mcp-Session-Id': 'sitzung-1' })
      return res.end(JSON.stringify({ jsonrpc: '2.0', id: m.id, result: { protocolVersion: '2025-06-18', capabilities: { tools: {} }, serverInfo: { name: 'Testapp' } } }))
    }
    if (m.method === 'tools/list') {
      res.writeHead(200, { 'Content-Type': 'text/event-stream' })
      return res.end(`event: message\ndata: ${JSON.stringify({ jsonrpc: '2.0', id: m.id, result: { tools: TOOLS } })}\n\n`)
    }
    if (m.method === 'tools/call') {
      seen.calls.push(m.params.name)
      res.writeHead(200, { 'Content-Type': 'application/json' })
      return res.end(JSON.stringify({ jsonrpc: '2.0', id: m.id, result: { content: [{ type: 'text', text: `${m.params.name} ok` }] } }))
    }
    res.writeHead(404)
    res.end()
  })
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', () => r()))
  base = `http://127.0.0.1:${(server.address() as { port: number }).port}`
})
after(() => server.close())

const init = { jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 't', version: '1' } } }

describe('Werkzeug-Schalter', () => {
  it('liest die Werkzeuge einer App über MCP (mit „liest nur“)', async () => {
    const tools = await fetchMcpTools(`${base}/mcp`, 'geheim')
    assert.deepEqual(tools.map((t) => [t.name, t.readOnly]), [['suchen', true], ['anlegen', false], ['loeschen', false]])
  })

  it('der Vermittler blendet gesperrte Werkzeuge aus und weist ihre Aufrufe ab', async () => {
    seen.calls = []
    seen.sessions = []
    const gate = gatedServer(`${base}/mcp`, { Authorization: 'Bearer geheim' }, ['loeschen']) as McpStdio
    const replies = await talk(gate, [
      init,
      { jsonrpc: '2.0', method: 'notifications/initialized' },
      { jsonrpc: '2.0', id: 2, method: 'tools/list' },
      { jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'loeschen', arguments: {} } },
      { jsonrpc: '2.0', id: 4, method: 'tools/call', params: { name: 'suchen', arguments: {} } },
    ])
    assert.equal(replies.get(1).result.serverInfo.name, 'Testapp')
    assert.deepEqual(replies.get(2).result.tools.map((t: { name: string }) => t.name), ['suchen', 'anlegen'])
    assert.equal(replies.get(3).result.isError, true)
    assert.match(replies.get(3).result.content[0].text, /abgeschaltet/)
    assert.equal(replies.get(4).result.content[0].text, 'suchen ok')
    // Der gesperrte Aufruf kam nie bei der App an; nach initialize wurde die Sitzung mitgeschickt
    assert.deepEqual(seen.calls, ['suchen'])
    assert.equal(seen.sessions[0], undefined)
    assert.ok(seen.sessions.slice(1).every((s) => s === 'sitzung-1'))
  })

  it('der Google-Server kennt gesperrte Werkzeuge gar nicht', async () => {
    const google = googleServer({ gmail: 'token' }, ['gmail_markieren', 'gmail_entwurf']) as McpStdio
    const replies = await talk(google, [init, { jsonrpc: '2.0', id: 2, method: 'tools/list' }, { jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'gmail_markieren', arguments: { id: 'x' } } }], 800)
    const names = replies.get(2).result.tools.map((t: { name: string }) => t.name)
    assert.ok(names.includes('gmail_suchen'))
    assert.ok(!names.includes('gmail_markieren') && !names.includes('gmail_entwurf'))
    assert.equal(replies.get(3).result.isError, true)
  })

  it('gesperrte Werkzeuge gelten für jeden Bot mit der App', async () => {
    db.prepare("INSERT INTO bots (id, name, provider, created_at) VALUES ('p-bot', 'Sören', 'claude', 0)").run()
    db.prepare("INSERT INTO apps (id, client, tokens, connected_at) VALUES (?, '{}', ?, 1)").run('notion', JSON.stringify({ accessToken: 'geheim', expiresAt: Date.now() + 3_600_000 }))
    store.setAppBots('notion', ['p-bot'])
    assert.deepEqual((await store.appServersFor('p-bot')).servers.notion, { type: 'http', url: 'https://mcp.notion.com/mcp', headers: { Authorization: 'Bearer geheim' } })
    setDisabledTools('notion', ['notion-create-pages', 'notion-create-pages'])
    assert.deepEqual(disabledTools('notion'), ['notion-create-pages'])
    const { servers, blocked } = await store.appServersFor('p-bot')
    assert.equal(servers.notion.type, 'stdio')
    assert.equal((servers.notion as McpStdio).env.MYBOT_BLOCKED, '["notion-create-pages"]')
    assert.deepEqual(blocked, ['notion-create-pages'])
  })
})

describe('Skills der Apps', () => {
  it('erscheinen nur mit verbundener App und nur für Bots mit Zugriff', () => {
    const slugs = (botId?: string) => allSkills(botId).filter((s) => s.app).map((s) => s.slug)
    assert.ok(slugs().includes('notion-seite-anlegen'))
    assert.ok(slugs('p-bot').includes('notion-suchen'))
    assert.ok(!slugs('p-bot').includes('gmail-antwort-entwerfen')) // Gmail ist nicht verbunden
    db.prepare("INSERT INTO bots (id, name, provider, created_at) VALUES ('ohne', 'Coach', 'claude', 0)").run()
    assert.deepEqual(slugs('ohne'), [])
  })

  it('lassen sich mit / aufrufen, aber nicht als privater Skill überschreiben', () => {
    const call = parseSkillCall('/notion-suchen Wo steht der Urlaubsplan?')!
    assert.equal(call.skill.app, 'notion')
    assert.equal(call.rest, 'Wo steht der Urlaubsplan?')
    assert.throws(() => createSkill({ name: 'Notion suchen', instructions: 'x' }), /schon einen Skill/)
  })
})
