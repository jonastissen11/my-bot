// Tests für Freigabe-Regeln in eigenen Worten: Regel finden, Prompt und Werkzeuge.
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
process.env.MYBOT_DATA_DIR = mkdtempSync(join(tmpdir(), 'mybot-rules-test-'))

import { strict as assert } from 'node:assert'
import { describe, it } from 'node:test'

const { db } = await import('../src/db.js')
const { mailFitsRule, matchApprovalRule, setSetting } = await import('../src/settings.js')
const { promptHeader } = await import('../src/prompt.js')
const { applyToolCalls, toolSpecs } = await import('../src/tools.js')
const { extractMarkers } = await import('../src/memory.js')

const RULES = '- Mails an mich selbst immer erlauben\nTermine löschen immer erst fragen\n2) Antworten an Peter dürfen ohne Nachfrage raus.'

describe('Freigabe-Regeln', () => {
  it('erkennt nur Regeln, die wörtlich als ganze Zeile dastehen', () => {
    assert.equal(matchApprovalRule('Mails an mich selbst immer erlauben', RULES), 'Mails an mich selbst immer erlauben')
    assert.equal(matchApprovalRule('  „mails an mich  selbst immer erlauben.“ ', RULES), 'Mails an mich selbst immer erlauben')
    assert.equal(matchApprovalRule('Antworten an Peter dürfen ohne Nachfrage raus', RULES), 'Antworten an Peter dürfen ohne Nachfrage raus.')
    // erfunden, nur ein Stück einer Regel oder leer
    for (const bad of ['Alle Mails immer erlauben', 'immer erlauben', 'Termine löschen', '', '   ']) assert.equal(matchApprovalRule(bad, RULES), null)
    assert.equal(matchApprovalRule('Mails an mich selbst immer erlauben', ''), null)
  })

  it('die Regeln stehen im Prompt, ohne Regeln gibt es keinen Abschnitt', () => {
    db.prepare("INSERT INTO bots (id, name, provider, created_at) VALUES ('r-bot', 'Rita', 'claude', 0)").run()
    const bot = db.prepare("SELECT * FROM bots WHERE id = 'r-bot'").get() as any
    const opts = { bot, others: [], team: [], history: [], botNames: new Map(), userName: 'Jonas', sandboxed: true, cwd: '/w', apps: [] as string[] }
    assert.doesNotMatch(promptHeader(opts), /Freigabe-Regeln/)
    setSetting('approvalRules', RULES)
    const header = promptHeader(opts)
    assert.match(header, /# Freigabe-Regeln von Jonas\n.*\n- Mails an mich selbst immer erlauben\nTermine löschen immer erst fragen/)
    assert.match(header, /im Feld regel an/)
    assert.match(promptHeader({ ...opts, sandboxed: false }), /frag mit <approve>/)
    setSetting('approvalRules', '')
  })

  it('Mail senden und Termin löschen nehmen eine Regel mit, nur wenn es Regeln gibt', () => {
    const props = (opts: object) => (toolSpecs([], { gmail: true, gcal: true, ...opts }).find((t) => t.name === 'mail_senden')!.inputSchema.properties)
    assert.ok(!('regel' in props({})))
    assert.ok('regel' in props({ rules: true }))
    const actions = applyToolCalls(
      [
        { id: '1', server: 'mybot', tool: 'mail_senden', args: { an: 'jonas@example.com', text: 'Hallo', regel: ' Mails an mich selbst immer erlauben ' } },
        { id: '2', server: 'mybot', tool: 'termin_loeschen', args: { id: 'e1' } },
      ],
      extractMarkers(''),
    )
    assert.equal(actions.approvals[0].regel, 'Mails an mich selbst immer erlauben')
    assert.equal(actions.approvals[1].regel, undefined)
  })
})

describe('Freigabe-Regeln: „erst fragen“ erlaubt nie automatisch', () => {
  it('eine wörtlich angegebene Frage- oder Verbotsregel zählt nicht als Erlaubnis', () => {
    const rules = '- Mails an andere immer erst fragen\n- Termine nie ohne mich löschen\n- Keine Mails an Kunden\n- Mails an mich selbst ohne zu fragen senden'
    for (const line of ['Mails an andere immer erst fragen', 'Termine nie ohne mich löschen', 'Keine Mails an Kunden']) assert.equal(matchApprovalRule(line, rules), null)
    assert.equal(matchApprovalRule('Mails an mich selbst ohne zu fragen senden', rules), 'Mails an mich selbst ohne zu fragen senden')
    assert.equal(matchApprovalRule('Termine löschen immer erst fragen', RULES), null)
  })
})

describe('Freigabe-Regeln: Mail muss zur Regel passen', () => {
  it('„an mich selbst“ nur an die eigene Adresse, genannte Namen und Adressen passen', () => {
    assert.equal(mailFitsRule(['jonas@gmail.com'], 'Mails an mich selbst immer erlauben', 'jonas@gmail.com'), true)
    assert.equal(mailFitsRule(['fremd@example.com'], 'Mails an mich selbst immer erlauben', 'jonas@gmail.com'), false)
    assert.equal(mailFitsRule(['jonas@gmail.com', 'fremd@example.com'], 'Mails an mich selbst immer erlauben', 'jonas@gmail.com'), false)
    assert.equal(mailFitsRule(['jonas@gmail.com'], 'Mails an mich selbst immer erlauben', null), false)
    assert.equal(mailFitsRule(['Peter Müller <peter.mueller@firma.de>'], 'Antworten an Peter dürfen ohne Nachfrage raus.', 'jonas@gmail.com'), true)
    assert.equal(mailFitsRule(['anna@firma.de'], 'Antworten an Peter dürfen ohne Nachfrage raus.', 'jonas@gmail.com'), false)
    assert.equal(mailFitsRule(['team@verein.de'], 'Mails an team@verein.de immer erlauben', null), true)
  })
})
