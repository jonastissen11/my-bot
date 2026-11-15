// Tests für Seiten: Bot speichert und aktualisiert unter demselben Titel, du bearbeitest, Werkzeug und Prompt.
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
process.env.MYBOT_DATA_DIR = mkdtempSync(join(tmpdir(), 'mybot-pages-test-'))

import { strict as assert } from 'node:assert'
import { describe, it } from 'node:test'

const { db } = await import('../src/db.js')
const pages = await import('../src/pages.js')
const { applyToolCalls, toolSpecs } = await import('../src/tools.js')
const { extractMarkers } = await import('../src/memory.js')

db.prepare("INSERT INTO bots (id, name, provider, created_at) VALUES ('p1', 'Pia', 'claude', 0)").run()

describe('Seiten', () => {
  it('gleicher Titel aktualisiert, statt eine zweite Seite anzulegen', () => {
    const a = pages.savePageFromBot('p1', 'Wochenübersicht', '| Tag | Termin |\n| --- | --- |\n| Mo | Gym |')
    assert.equal(a.created, true)
    const b = pages.savePageFromBot('p1', '  Wochenübersicht ', 'Neu')
    assert.equal(b.created, false)
    assert.equal(b.page.id, a.page.id)
    assert.equal(pages.listPages('p1').length, 1)
    assert.equal(pages.getPage(a.page.id)?.content, 'Neu')
    assert.throws(() => pages.savePageFromBot('p1', '', 'x'), /Titel/)
  })

  it('du bearbeitest, der Bot sieht das in seiner Liste und kann den Inhalt lesen', () => {
    const [p] = pages.listPages('p1')
    pages.updatePage(p.id, { content: 'Von Jonas ergänzt' })
    assert.match(pages.pageList('p1', 'Jonas'), /Wochenübersicht \(zuletzt von Jonas bearbeitet\)/)
    assert.equal(pages.pageContents('p1')['Wochenübersicht'], 'Von Jonas ergänzt')
    assert.equal(pages.pageList('gibt-es-nicht', 'Jonas'), '')
  })

  it('Werkzeug seite_speichern und seite_lesen', () => {
    const specs = toolSpecs([], { pages: { Wochenübersicht: 'x' } })
    assert.ok(specs.some((s) => s.name === 'seite_speichern'))
    assert.deepEqual(specs.find((s) => s.name === 'seite_lesen')?.replies?.map, { Wochenübersicht: 'x' })
    assert.ok(!toolSpecs([], {}).some((s) => s.name === 'seite_lesen'))
    const actions = applyToolCalls([{ id: '1', server: 'mybot', tool: 'seite_speichern', args: { titel: 'Bericht', inhalt: '# Hallo' } }], extractMarkers(''))
    assert.deepEqual(actions.pages, [{ title: 'Bericht', content: '# Hallo' }])
  })
})
