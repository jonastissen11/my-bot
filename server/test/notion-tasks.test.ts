// Tests für „Aufgaben aus Notion“: Datenbank auf einer Seite finden, Zeilen übersetzen, sortieren, ohne Verbindung.
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
process.env.MYBOT_DATA_DIR = mkdtempSync(join(tmpdir(), 'mybot-notion-tasks-test-'))

import { strict as assert } from 'node:assert'
import { describe, it } from 'node:test'

const { errorText, findDataSource, findView, isQuotaError, notionTasks, setNotionTasksLink, sortTasks, toTask } = await import('../src/notionTasks.js')

describe('Aufgaben aus Notion', () => {
  it('findet die Datenbank auf einer Seite (Antwort von notion-fetch)', () => {
    const fetched = JSON.stringify({
      title: 'Zentrale',
      text: '<page url="x"><content>Gemeinsames Ticketsystem <database url="https://app.notion.com/p/9c42" data-source-url="collection://ef5cffb1-1ecc-4b8c-b58e-33ac43430d21" inline="false">Aufgaben</database></content></page>',
    })
    assert.deepEqual(findDataSource(fetched), { source: 'collection://ef5cffb1-1ecc-4b8c-b58e-33ac43430d21', name: 'Aufgaben', url: 'https://app.notion.com/p/9c42' })
    assert.equal(findDataSource('{"text":"<page>nur Text</page>"}'), null)
  })

  it('übersetzt Zeilen aus beiden Abfragearten', () => {
    const rows = toTask({ Aufgabe: 'Vault einrichten', Status: 'In Arbeit', Priorität: 'Niedrig', Zuständig: 'Jonas', 'Ticket-Nr.': '26', 'date:Fällig:start': null, url: 'https://app.notion.com/p/403' })
    assert.equal(rows.number, 'TK-26')
    assert.equal(rows.title, 'Vault einrichten')
    assert.equal(rows.owner, 'Jonas')
    assert.equal(rows.due, '')
    const sql = toTask({ id: 'abc', Aufgabe: 'Türklingel', Status: 'Wartet', 'Ticket-Nr.': 8, 'date:Fällig:start': '2026-10-17', 'Zuletzt aktualisiert': '2026-10-03 19:23:57Z' })
    assert.equal(sql.id, 'abc')
    assert.equal(sql.number, 'TK-8')
    assert.equal(sql.due, '2026-10-17')
    assert.equal(sql.updated, '2026-10-03T19:23:57Z')
  })

  it('zeigt nur Offenes, In Arbeit zuerst, dann nach Priorität', () => {
    const t = (n: number, status: string, priority = '') => toTask({ Aufgabe: `T${n}`, Status: status, Priorität: priority, 'Ticket-Nr.': n })
    const sorted = sortTasks([t(1, 'Erledigt'), t(2, 'Offen', 'Hoch'), t(3, 'Wartet'), t(4, 'In Arbeit', 'Niedrig'), t(5, 'In Arbeit', 'Hoch')])
    assert.deepEqual(sorted.map((x) => x.title), ['T5', 'T4', 'T3', 'T2'])
  })

  it('ohne Notion-Verbindung: nicht verbunden, keine Aufgaben, Einstellen schlägt verständlich fehl', async () => {
    const view = await notionTasks()
    assert.equal(view.connected, false)
    assert.equal(view.tasks.length, 0)
    await assert.rejects(setNotionTasksLink('https://app.notion.com/p/Zentrale-3e89'), /nicht verbunden/)
    await assert.rejects(setNotionTasksLink('https://example.com'), /Notion-Seite/)
  })

  it('Kontingent aufgebraucht: kurze deutsche Meldung mit Uhrzeit des letzten Stands statt englischem Rohtext', () => {
    const raw = 'Your workspace has used up its Query Data Source allowance for SQL and rows-mode queries. Retrying now will fail the same way.'
    assert.equal(isQuotaError(raw), true)
    assert.equal(isQuotaError('fetch failed'), false)
    const text = errorText(raw, { at: Date.UTC(2026, 10, 16, 8, 5), source: 's', tasks: [] })
    assert.match(text, /Stundenkontingent/)
    assert.match(text, /Du siehst den Stand von \d\d:\d\d Uhr/)
    assert.doesNotMatch(text, /allowance/)
    assert.equal(errorText('fetch failed', null), 'Notion ist gerade nicht erreichbar.')
  })

  it('findet die Ansicht „Offen“ einer Datenbank (Format wie von notion-fetch, URL in {{ }})', () => {
    const text =
      'Here are the Database\'s Views:\n<views>\n' +
      '<view url="{{view://3e895a59-0812-812a-802f-000c54bf7427}}">\n{"name":"Offen – Board","type":"board"}\n</view>\n' +
      '<view url="{{view://0ec43ccc-3a39-4367-987a-7b232b4ffb83}}">\n{"advancedFilter":{"filters":[{"operator":"enum_is_not","property":"Status","propertyType":"select","type":"property","value":{"type":"exact","value":"Erledigt"}}]},"name":"Offen","type":"table"}\n</view>\n' +
      '<view url="{{view://3e895a59-0812-8118-93ab-000ccd59dbba}}">\n{"advancedFilter":{"filters":[{"operator":"enum_is","property":"Status"}]},"name":"Erledigt","type":"table"}\n</view>\n</views>'
    assert.equal(findView(JSON.stringify({ text })), 'view://0ec43ccc-3a39-4367-987a-7b232b4ffb83')
    assert.equal(findView('<view url="{{view://11111111-2222-3333-4444-555555555555}}">{"type":"board"}</view>'), 'view://11111111-2222-3333-4444-555555555555')
    assert.equal(findView('{"text":"keine"}'), '')
  })

  it('übersetzt Zeilen aus dem Ansichts-Modus (ohne id, leere Felder fehlen)', () => {
    const t = toTask({ Zuständig: 'Rüdiger', 'date:Fällig:is_datetime': 0, Priorität: 'Mittel', Status: 'In Arbeit', 'Ticket-Nr.': '3', Aufgabe: 'Wohnungssuche', url: 'https://app.notion.com/p/3e89' })
    assert.equal(t.id, 'https://app.notion.com/p/3e89')
    assert.equal(t.number, 'TK-3')
    assert.equal(t.due, '')
  })
})
