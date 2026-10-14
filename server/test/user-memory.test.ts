// Gemeinsames Gedächtnis: was alle Bots über den Nutzer wissen (wie Grok Bots Nutzer-Gedächtnis).
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
process.env.MYBOT_DATA_DIR = mkdtempSync(join(tmpdir(), 'mybot-test-'))

import { strict as assert } from 'node:assert'
import { describe, it } from 'node:test'

const { appendMemory, appendUserMemory, extractMarkers, forgetMemory, readMemory, readUserMemory, writeUserMemory } = await import('../src/memory.js')
const { applyToolCalls } = await import('../src/tools.js')

describe('Gemeinsames Gedächtnis', () => {
  it('merken landet ohne Angabe im gemeinsamen Gedächtnis, mit fuer „mich“ im eigenen', () => {
    const markers = extractMarkers('')
    applyToolCalls(
      [
        { id: '1', server: 'mybot', tool: 'merken', args: { notiz: 'Trinkt Kaffee ohne Zucker' } },
        { id: '2', server: 'mybot', tool: 'merken', args: { notiz: 'Wohnungssuche läuft', fuer: 'mich' } },
      ],
      markers,
    )
    assert.deepEqual(markers.sharedNotes, ['Trinkt Kaffee ohne Zucker'])
    assert.deepEqual(markers.notes, ['Wohnungssuche läuft'])
  })

  it('Text-Marker mit for="alle" gehen ins gemeinsame Gedächtnis und verschwinden aus der Antwort', () => {
    const m = extractMarkers('Klar.\n<remember for="alle">Mag Katzen</remember>\n<remember>Eigenes</remember>')
    assert.equal(m.text, 'Klar.')
    assert.deepEqual(m.sharedNotes, ['Mag Katzen'])
    assert.deepEqual(m.notes, ['Eigenes'])
  })

  it('vergessen streicht passende Zeilen im gemeinsamen oder im eigenen Gedächtnis', () => {
    writeUserMemory('')
    appendUserMemory('Trinkt Kaffee ohne Zucker')
    appendUserMemory('Wohnt in Köln')
    appendMemory('bot1', 'Kaffee-Notiz nur für mich')
    const actions = applyToolCalls(
      [
        { id: '1', server: 'mybot', tool: 'vergessen', args: { text: 'kaffee' } },
        { id: '2', server: 'mybot', tool: 'vergessen', args: { text: 'Köln', aus: 'mich' } },
      ],
      extractMarkers(''),
    )
    assert.deepEqual(actions.forgets, [
      { text: 'kaffee', shared: true },
      { text: 'Köln', shared: false },
    ])
    assert.equal(forgetMemory('kaffee'), 1)
    assert.doesNotMatch(readUserMemory(), /Kaffee/)
    assert.match(readUserMemory(), /Wohnt in Köln/)
    // Das eigene Gedächtnis des Bots bleibt dabei unberührt
    assert.match(readMemory('bot1'), /Kaffee-Notiz/)
    assert.equal(forgetMemory('Köln', 'bot1'), 0)
    assert.equal(forgetMemory('   '), 0)
  })

  it('vergessen mit zu kurzem Stück streicht nichts (jede Zeile beginnt mit „- (Datum)“)', () => {
    writeUserMemory('- (2026-10-14) mag Tee\n- (2026-10-14) wohnt in Köln\n')
    for (const bad of ['-', '(', '20', ' - ( ']) assert.equal(forgetMemory(bad), 0)
    assert.equal(forgetMemory('Tee'), 1)
  })
})
