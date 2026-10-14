// Tests für einmalige Routinen: Nach dem Lauf werden sie gelöscht, außer sie wurden inzwischen umgestellt.
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
process.env.MYBOT_DATA_DIR = mkdtempSync(join(tmpdir(), 'mybot-once-test-'))

import { strict as assert } from 'node:assert'
import { describe, it } from 'node:test'

const { db } = await import('../src/db.js')
const { applyRoutineEdit, createRoutine, deleteFinishedOnce } = await import('../src/routines.js')

const exists = (id: string) => !!db.prepare('SELECT id FROM routines WHERE id = ?').get(id)
const local = (t: number) => {
  const d = new Date(t)
  const p = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`
}

describe('Einmalige Routinen', () => {
  db.prepare("INSERT INTO bots (id, name, provider, created_at) VALUES ('o-bot', 'Otto', 'claude', 0)").run()
  const once = (at: number) => createRoutine('o-bot', `Erinnerung ${Math.random()}`, 'Erinnere an den Müll', { type: 'once', at: local(at) })
  const pause = (id: string) => db.prepare('UPDATE routines SET enabled = 0 WHERE id = ?').run(id)

  it('wird nach dem Lauf gelöscht, wenn ihr Zeitpunkt vorbei ist', () => {
    const r = once(Date.now() + 120_000)
    db.prepare('UPDATE routines SET schedule = ? WHERE id = ?').run(JSON.stringify({ type: 'once', at: local(Date.now() - 120_000) }), r.id)
    pause(r.id)
    assert.equal(deleteFinishedOnce(r.id), true)
    assert.equal(exists(r.id), false)
  })

  it('bleibt, wenn sie inzwischen auf eine neue Zeit gestellt oder wieder eingeschaltet wurde', () => {
    const later = once(Date.now() + 3_600_000)
    pause(later.id)
    assert.equal(deleteFinishedOnce(later.id), false)
    const past = once(Date.now() + 120_000)
    db.prepare('UPDATE routines SET schedule = ? WHERE id = ?').run(JSON.stringify({ type: 'once', at: local(Date.now() - 120_000) }), past.id)
    assert.equal(deleteFinishedOnce(past.id), false) // noch eingeschaltet
    assert.equal(exists(later.id) && exists(past.id), true)
  })

  it('löscht keine regelmäßigen Routinen', () => {
    const r = createRoutine('o-bot', 'Bericht', 'Schreib den Bericht', { type: 'interval', minutes: 60 })
    pause(r.id)
    assert.equal(deleteFinishedOnce(r.id), false)
    assert.equal(exists(r.id), true)
  })

  it('gerade erst vorbei: läuft sofort; lange vorbei: Fehler statt einer Routine, die nie läuft', () => {
    const now = Date.now()
    const soon = once(now - 60_000)
    assert.ok(soon.next_run_at !== null && soon.next_run_at <= Date.now())
    assert.throws(() => once(now - 3 * 3_600_000), /Vergangenheit/)
  })

  it('nur die Uhrzeit ändern behält die Wochentage', () => {
    createRoutine('o-bot', 'Zusammenfassung', 'Fass zusammen', { type: 'daily', time: '07:30', days: [1, 2, 3, 4, 5] })
    assert.match(applyRoutineEdit('o-bot', { name: 'Zusammenfassung', action: 'aendern', attrs: { at: '08:00' } }), /Mo.*08:00|werktags.*08:00|08:00/)
    const r = db.prepare("SELECT schedule FROM routines WHERE name = 'Zusammenfassung'").get() as { schedule: string }
    assert.deepEqual(JSON.parse(r.schedule), { type: 'daily', time: '08:00', days: [1, 2, 3, 4, 5] })
    applyRoutineEdit('o-bot', { name: 'Zusammenfassung', action: 'aendern', attrs: { at: '09:00', days: 'täglich' } })
    const d = db.prepare("SELECT schedule FROM routines WHERE name = 'Zusammenfassung'").get() as { schedule: string }
    assert.deepEqual(JSON.parse(d.schedule).days, [])
  })
})
