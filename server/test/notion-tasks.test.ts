// Tests für „Aufgaben aus Notion“: Datenbank auf einer Seite finden, Zeilen übersetzen, sortieren, ohne Verbindung.
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
process.env.MYBOT_DATA_DIR = mkdtempSync(join(tmpdir(), 'mybot-notion-tasks-test-'))

import { strict as assert } from 'node:assert'
import { describe, it } from 'node:test'

const { findDataSource, notionTasks, setNotionTasksLink, sortTasks, toTask } = await import('../src/notionTasks.js')

describe('Aufgaben aus Notion', () => {
  it('findet die Datenbank auf einer Seite (Antwort von notion-fetch)', () => {
    const fetched = JSON.stringify({
      title: 'Zentrale',
      text: '<page url="x"><content>Gemeinsames Ticketsystem <database url="https://app.notion.com/p/9c42" data-source-url="collection://ef5cffb1-1ecc-4b8c-b58e-33ac43430d21" inline="false">Aufgaben</database></content></page>',
    })
    assert.deepEqual(findDataSource(fetched), { source: 'collection://ef5cffb1-1ecc-4b8c-b58e-33ac43430d21', name: 'Aufgaben' })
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
})
