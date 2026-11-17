// Tests fürs Mitdenken bei Änderungen: Der Hauptbot sieht Inhalt seiner Routinen und die offenen Notion-Tickets im Auftrag.
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
process.env.MYBOT_DATA_DIR = mkdtempSync(join(tmpdir(), 'mybot-mitdenken-test-'))

import { strict as assert } from 'node:assert'
import { describe, it } from 'node:test'

const { db } = await import('../src/db.js')
const { setSetting } = await import('../src/settings.js')
const { ticketsForPrompt } = await import('../src/notionTasks.js')
const { buildFollowUp, promptHeader } = await import('../src/prompt.js')

const bot = { id: 'b1', name: 'Claudi', role: '', instructions: '', provider: 'claude', model: '', created_at: 0, color: '', shape: '', avatar: '', screen_slot: null }
db.prepare('INSERT INTO bots (id, name, provider, created_at) VALUES (?,?,?,?)').run(bot.id, bot.name, 'claude', 0)
db.prepare('INSERT INTO routines (id, bot_id, name, prompt, schedule, enabled, created_at) VALUES (?,?,?,?,?,1,0)').run(
  'r1',
  bot.id,
  'Wohnungssuche wöchentlich',
  'Suche aktuelle Mietwohnungen für Jonas: Laupheim oder Ulm samt Umland, max. 950 € warm, Schlaf- und Wohnbereich getrennt, nur Portale ImmoScout24, Immowelt und Kleinanzeigen',
  JSON.stringify({ type: 'daily', time: '09:10', days: [1] }),
)
const follow = () => buildFollowUp({ bot: bot as never, botNames: new Map([[bot.id, bot.name]]), userName: 'Jonas', messages: [], memoryChanged: false })

describe('Mitdenken bei Änderungen', () => {
  it('zeigt die Routinen mit dem Anfang ihrer Aufgabe', () => {
    const text = follow()
    assert.match(text, /- Wohnungssuche wöchentlich: .* · Suche aktuelle Mietwohnungen für Jonas: Laupheim/)
    assert.match(text, /…/)
  })

  it('zeigt dem Hauptbot die offenen Tickets aus dem gemerkten Stand, ohne Notion zu fragen', () => {
    assert.equal(ticketsForPrompt(), '')
    setSetting('notionTasksSource', 'collection://abc')
    setSetting('notionTasksName', 'Aufgaben')
    setSetting(
      'notionTasksLast',
      JSON.stringify({
        at: Date.now(),
        source: 'collection://abc',
        tasks: [{ id: 'x', number: 'TK-3', title: 'Wohnungssuche Laupheim/Ulm', status: 'In Arbeit', priority: '', area: '', owner: '', due: '', next: '', url: 'https://app.notion.com/p/3e89', updated: '' }],
      }),
    )
    assert.match(ticketsForPrompt(), /- TK-3 Wohnungssuche Laupheim\/Ulm · In Arbeit \(https:\/\/app\.notion\.com\/p\/3e89\)/)
    // Nur der Hauptbot bekommt die Tickets
    assert.doesNotMatch(follow(), /TK-3/)
    setSetting('primaryBot', bot.id)
    assert.match(follow(), /Offene Tickets in Notion/)
  })

  it('hat die Regel fürs Mitdenken und löscht Routinen nicht ungefragt', () => {
    const header = promptHeader({ bot: bot as never, others: [], team: [], botNames: new Map(), userName: 'Jonas', sandboxed: true, cwd: '/w', primary: true })
    assert.match(header, /# Mitdenken, wenn sich etwas ändert/)
    assert.match(header, /Routinen löschst du nur, wenn er ausdrücklich „löschen“ sagt/)
  })
})
