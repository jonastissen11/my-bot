// Tests für das Aussehen oben: Größe des Hauptbots (Einstellung) und Bildausschnitt beim eigenen Profilbild.
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
process.env.MYBOT_DATA_DIR = mkdtempSync(join(tmpdir(), 'mybot-aussehen-test-'))

import { strict as assert } from 'node:assert'
import { describe, it } from 'node:test'

const { setSetting, topBotSize, TOP_BOT_SIZE } = await import('../src/settings.js')
const { clampPos, cropRect: rawRect, VIEW } = await import('../../web/src/cropMath.js')
// auf ganze Pixel runden (Gleitkomma)
const cropRect = (...a: Parameters<typeof rawRect>) => Object.fromEntries(Object.entries(rawRect(...a)).map(([k, v]) => [k, Math.round(v) + 0]))

describe('Aussehen oben', () => {
  it('Größe des Hauptbots: Standard 64, nur gültige Werte zählen', () => {
    assert.equal(topBotSize(), TOP_BOT_SIZE.standard)
    setSetting('topBotSize', '96')
    assert.equal(topBotSize(), 96)
    setSetting('topBotSize', '500')
    assert.equal(topBotSize(), 64)
    setSetting('topBotSize', 'abc')
    assert.equal(topBotSize(), 64)
  })

  it('Bildausschnitt: ohne Zoom die Mitte, verschoben und gezoomt richtig, nie über den Rand', () => {
    // Querformat 1000×500: ohne Zoom das mittlere Quadrat 500×500
    assert.deepEqual(cropRect({ zoom: 1, x: 0, y: 0 }, 1000, 500), { sx: 250, sy: 0, side: 500 })
    // ganz nach rechts geschoben (Bild wandert nach rechts): linker Rand des Originals
    const left = clampPos({ zoom: 1, x: 9999, y: 0 }, 1000, 500)
    assert.equal(left.x, VIEW / 2)
    assert.equal(left.y, 0)
    assert.deepEqual(cropRect(left, 1000, 500), { sx: 0, sy: 0, side: 500 })
    // doppelter Zoom: halb so großes Quadrat um die Mitte
    assert.deepEqual(cropRect({ zoom: 2, x: 0, y: 0 }, 1000, 500), { sx: 375, sy: 125, side: 250 })
    // Zoom bleibt zwischen 1 und 5
    assert.equal(clampPos({ zoom: 0.2, x: 0, y: 0 }, 100, 100).zoom, 1)
    assert.equal(clampPos({ zoom: 9, x: 0, y: 0 }, 100, 100).zoom, 5)
  })
})
