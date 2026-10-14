// Tests für Zeitzone und Akzentfarbe (Einstellungen → Allgemein).
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
process.env.MYBOT_DATA_DIR = mkdtempSync(join(tmpdir(), 'mybot-settings-test-'))

import { strict as assert } from 'node:assert'
import { describe, it } from 'node:test'

const { db } = await import('../src/db.js')
const { applyTimeZone, setSetting, systemTimeZone, validAccentColor, validTimeZone } = await import('../src/settings.js')
const { createRoutine, rescheduleClockRoutines } = await import('../src/routines.js')

describe('Zeitzone und Akzentfarbe', () => {
  it('prüft Zeitzonen und Farben', () => {
    assert.equal(validTimeZone(''), true)
    assert.equal(validTimeZone('Europe/Berlin'), true)
    assert.equal(validTimeZone('America/Argentina/Buenos_Aires'), true)
    assert.equal(validTimeZone('Mond/Basis'), false)
    assert.equal(validTimeZone('Europe/Berlin; rm -rf'), false)
    assert.equal(validAccentColor(''), true)
    assert.equal(validAccentColor('#8b5cf6'), true)
    assert.equal(validAccentColor('red'), false)
    assert.equal(validAccentColor('#8b5cf6;x'), false)
  })

  it('stellt die Uhr um und legt Routinen mit Uhrzeit auf die neue Ortszeit', () => {
    db.prepare("INSERT INTO bots (id, name, provider, created_at) VALUES ('tz-bot', 'Tina', 'claude', 0)").run()
    const daily = createRoutine('tz-bot', 'Morgens', 'Briefing', { type: 'daily', time: '08:00', days: [] })
    const every = createRoutine('tz-bot', 'Oft', 'Nachsehen', { type: 'interval', minutes: 30 })
    const at = (id: string) => (db.prepare('SELECT next_run_at FROM routines WHERE id = ?').get(id) as { next_run_at: number }).next_run_at
    const hourIn = (ts: number, tz: string) => Number(new Intl.DateTimeFormat('en-GB', { timeZone: tz, hour: '2-digit', hourCycle: 'h23' }).format(ts))
    const intervalBefore = at(every.id)
    try {
      setSetting('timeZone', 'Asia/Tokyo')
      applyTimeZone()
      assert.equal(Intl.DateTimeFormat().resolvedOptions().timeZone, 'Asia/Tokyo')
      rescheduleClockRoutines()
      assert.equal(hourIn(at(daily.id), 'Asia/Tokyo'), 8)
      assert.equal(at(every.id), intervalBefore)
      setSetting('timeZone', '')
      applyTimeZone()
      assert.equal(Intl.DateTimeFormat().resolvedOptions().timeZone, systemTimeZone)
    } finally {
      setSetting('timeZone', '')
      applyTimeZone()
    }
  })
})
