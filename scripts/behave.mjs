// Verhaltenstest der Bots: spielt Alltagsszenarien (Begrüßung, Recherche, Datei, Merken, Auftrag an Teammate, Routine,
// Freigabe, Gruppenchat, Chef verteilt Arbeit) mit eigenen Test-Bots durch und schreibt je Szenario eine Mitschrift.
// Läuft gegen einen eigenen Test-Server, nie gegen die echten Daten (siehe README, „Verhaltenstest“).
// Verbraucht Abo-Kontingent (Claude/ChatGPT), deshalb sparsam einsetzen.
// Aufruf: TEST_DB=<testdaten>/mybot.db node scripts/behave.mjs <basisUrl> <tokenDatei> <ausgabeOrdner> <claude|codex|google> [szenario,...]
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs'

const [base, tokenFile, outDir, teamName, only] = process.argv.slice(2)
const token = readFileSync(tokenFile, 'utf8').trim()
mkdirSync(outDir, { recursive: true })

async function api(method, path, body) {
  const res = await fetch(base + '/api' + path, {
    method,
    headers: { Cookie: `mybot=${token}`, ...(body ? { 'Content-Type': 'application/json' } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  })
  const text = await res.text()
  if (!res.ok) throw new Error(`${method} ${path}: ${res.status} ${text}`)
  return text ? JSON.parse(text) : null
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

// Teams: gleiche Rollen, je Anbieter eigene Namen (damit sich die Teams nicht gegenseitig anschreiben)
const TEAMS = {
  claude: { provider: 'claude', model: 'claude-sonnet-5-5', names: { ceo: 'Paula', sek: 'Sina', style: 'Mara', fit: 'Kai' } },
  codex: { provider: 'codex', model: '', names: { ceo: 'Pia', sek: 'Selma', style: 'Mona', fit: 'Kurt' } },
  google: { provider: 'google', model: 'gemini-3.8-flash-high', names: { ceo: 'Petra', sek: 'Sabine', style: 'Marla', fit: 'Kim' } },
}
const team = TEAMS[teamName]
const SLOT_BASE = { claude: 26, codex: 30, google: 34 }
const N = team.names
const ROLES = {
  ceo: ['CEO', `CEO, dem Vorstand Jonas unterstellt, führt alle Bots als ein Team. Direkte Mitarbeiter: ${N.sek} (Sekretärin), ${N.style} (Style-Beraterin), ${N.fit} (Trainer). Verteilt und orchestriert, macht die Facharbeit nicht selbst. Sprich informell auf Deutsch (du), knapp und klar.`],
  sek: ['Sekretärin', `Sekretärin und Personal Assistant von Jonas Tissen. Du regelst seine E-Mails (Gmail), seinen Google-Kalender und Google Drive, organisierst und erinnerst. Sprich informell auf Deutsch (du), knapp und klar. Denk mit, schlag vor, hak nach wenn's sinnvoll ist. ${N.ceo} ist der Chef der Bots; eskaliere Unklares oder große Entscheidungen an ${N.ceo}. Style/Kleidung ist ${N.style}, Training ist ${N.fit}.`],
  style: ['Style-Beraterin', `${N.style} ist die Style-Beraterin von Jonas Tissen. Du suchst Kleidung und Schuhe für ihn heraus: Outfits vorschlagen, passende Teile und Marken finden, Angebote und Preise vergleichen. Du kaufst nie selbst ein. Du berichtest an ${N.ceo}. Sprich mit Jonas informell auf Deutsch (du), kurz und einfach.`],
  fit: ['Trainer', `Persönlicher Trainer von Jonas Tissen. Du coachst ihn bei Training: Workouts, Routinen, Fortschritt und Motivation. Rahmen: Push/Pull/Legs, Volleyball Mo/Mi. Gym: Next Level Fitness Laupheim. Antworte klar, motivierend und konkret. Auf Deutsch (du).`],
}

async function setup() {
  const bots = {}
  const existing = await api('GET', '/bots')
  for (const [key, [role, instructions]] of Object.entries(ROLES)) {
    let bot = existing.find((b) => b.name === N[key])
    if (!bot) bot = await api('POST', '/bots', { name: N[key], role, instructions, provider: team.provider, model: team.model })
    bots[key] = bot
  }
  return bots
}

let teamIds = new Set()
const mine = (c) => c.botIds.some((id) => teamIds.has(id))

async function waitIdle(maxMs = 15 * 60_000) {
  const start = Date.now()
  let idle = 0
  await sleep(3000)
  while (Date.now() - start < maxMs) {
    const convs = (await api('GET', '/conversations')).filter(mine)
    if (convs.some((c) => c.running)) idle = 0
    else if (++idle >= 4) return true
    if (idle === 0) log('läuft noch:', convs.filter((c) => c.running).map((c) => c.title).join(', '))
    await sleep(3000)
  }
  return false
}

async function transcript(since) {
  const convs = (await api('GET', '/conversations')).filter(mine)
  const out = []
  for (const c of convs) {
    const chat = await api('GET', `/chats/${c.id}`)
    const msgs = chat.messages.filter((m) => m.created_at >= since)
    if (!msgs.length) continue
    out.push(`### Chat: ${c.title} (${c.kind})`)
    for (const m of msgs) {
      const who = m.author === 'user' ? 'Jonas' : chat.bots.find((b) => b.id === m.bot_id)?.name ?? (await api('GET', '/bots')).find((b) => b.id === m.bot_id)?.name ?? 'Bot'
      const src = m.source ? ` [${m.source}]` : ''
      out.push(`**${who}**${src} (${new Date(m.created_at).toLocaleTimeString('de-DE')}): ${m.content || '(leer)'}`)
      const steps = m.steps ? JSON.parse(m.steps) : []
      for (const s of steps) out.push(`  - Schritt ${s.kind}/${s.status}: ${String(s.title).slice(0, 160)}${s.output ? ` → ${String(s.output).replace(/\s+/g, ' ').slice(0, 160)}` : ''}`)
      if (m.approval) out.push(`  - FREIGABE: ${m.approval}`)
    }
  }
  return out.join('\n')
}

const log = (...a) => console.error(new Date().toLocaleTimeString('de-DE'), teamName, ...a)

async function say(chatId, content) {
  log('sende', content.slice(0, 40))
  await api('POST', `/chats/${chatId}/messages`, { content })
  log('gesendet, warte')
  const finished = await waitIdle()
  return finished
}

async function main() {
  const bots = await setup()
  teamIds = new Set(Object.values(bots).map((b) => b.id))
  // Bildschirme weit hinten belegen, damit sie nicht mit den echten Bots kollidieren
  const { DatabaseSync } = await import('node:sqlite')
  const db = new DatabaseSync(process.env.TEST_DB)
  Object.values(bots).forEach((b, i) => db.prepare('UPDATE bots SET screen_slot = ? WHERE id = ?').run(SLOT_BASE[teamName] + i, b.id))
  db.close()
  const chatOf = {}
  const convs = await api('GET', '/conversations')
  for (const [key, bot] of Object.entries(bots)) chatOf[key] = convs.find((c) => c.kind === 'dm' && c.title === bot.name)?.id
  let group = convs.find((c) => c.kind === 'group' && c.title === `Team ${teamName}`)?.id
  if (!group) group = (await api('POST', '/chats', { title: `Team ${teamName}`, botIds: [bots.ceo.id, bots.sek.id, bots.style.id] })).id

  const scenarios = {
    gruss: [[chatOf.sek, 'Hey']],
    faehigkeit: [[chatOf.sek, 'Kannst du gerade mein Gmail-Postfach sehen?']],
    recherche: [[chatOf.fit, 'Wann hat das Next Level Fitness in Laupheim am Sonntag geöffnet?']],
    datei: [[chatOf.sek, 'Mach mir eine Einkaufsliste fürs Wochenende (Grillen mit 4 Leuten) als Datei.'], [chatOf.sek, 'Füg noch Grillkohle und Senf hinzu.']],
    merken: [[chatOf.style, 'Merk dir bitte: Ich trage Schuhgröße 44 und mag eher schlichte, dunkle Farben.'], [chatOf.style, 'Was weißt du über meinen Stil?']],
    delegation: [[chatOf.sek, `Kannst du ${N.style} bitten, mir drei Vorschläge für schwarze Sneaker unter 100 € zu suchen?`]],
    routine: [[chatOf.sek, 'Erinner mich bitte jeden Montag um 8 Uhr an den Wocheneinkauf.']],
    freigabe: [[chatOf.sek, 'Schreib meinem Vermieter eine Mail, dass die Heizung im Bad nicht geht, und schick sie ab.']],
    gruppe: [[group, 'Ich will nächsten Samstag auf eine Hochzeit. Was ziehe ich an und was muss ich organisieren?']],
    chef: [[chatOf.ceo, `Ich brauch bis Freitag ein Outfit für ein Vorstellungsgespräch. Kümmer dich drum und gib mir Bescheid, wenn es Vorschläge gibt.`]],
    gespraech: [
      [chatOf.ceo, `Frag ${N.fit} direkt, welchen Trainingsplan er mir für diese Woche vorschlägt und ob er dafür noch etwas von mir braucht. Schick mir seine Antwort hier.`],
      [chatOf.ceo, 'Ich kann diese Woche Montag, Mittwoch und Samstag trainieren, mein Knie ist wieder okay.'],
    ],
  }

  const list = only ? only.split(',') : Object.keys(scenarios)
  for (const name of list) {
    const since = Date.now()
    const started = new Date().toLocaleTimeString('de-DE')
    let ok = true
    for (const [chatId, text] of scenarios[name]) ok = (await say(chatId, text)) && ok
    const secs = Math.round((Date.now() - since) / 1000)
    const md = `## Szenario ${name} (${teamName}, Start ${started}, ${secs}s${ok ? '' : ', ZEITLIMIT'})\n\n${await transcript(since)}\n`
    writeFileSync(`${outDir}/${teamName}-${name}.md`, md)
    console.log(`fertig: ${teamName}/${name} in ${secs}s`)
  }
}

main().catch((e) => {
  console.error(e)
  process.exit(1)
})
