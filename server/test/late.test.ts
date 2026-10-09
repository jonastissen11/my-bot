// Tests für verspätete Routinen: Wann gilt ein Lauf als zu spät, warum, und wann „wartet“ eine fällige Routine.
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
process.env.MYBOT_DATA_DIR = mkdtempSync(join(tmpdir(), 'mybot-late-test-'))

import { strict as assert } from 'node:assert'
import { describe, it } from 'node:test'

const { db } = await import('../src/db.js')
const { LATE_AFTER_MS, createRoutine, lateness, parseLate, routineView } = await import('../src/routines.js')

describe('Verspätete Routinen', () => {
  it('pünktlich bis 90 Sekunden, danach verspätet mit Grund', () => {
    assert.equal(lateness(1_000_000, 1_000_000 + LATE_AFTER_MS, true), null)
    assert.deepEqual(lateness(1_000_000, 1_000_000 + LATE_AFTER_MS + 1, true), { scheduledAt: 1_000_000, reason: 'busy' })
    assert.deepEqual(lateness(1_000_000, 1_000_000 + 3_600_000, false), { scheduledAt: 1_000_000, reason: 'offline' })
  })

  it('liest gespeicherte Verspätungen nur, wenn sie vollständig sind', () => {
    assert.deepEqual(parseLate('{"scheduledAt":5,"reason":"busy"}'), { scheduledAt: 5, reason: 'busy' })
    for (const bad of ['', null, undefined, 'kaputt{', '{"scheduledAt":5}', '{"scheduledAt":"x","reason":"busy"}', '{"scheduledAt":5,"reason":"egal"}']) assert.equal(parseLate(bad), null)
  })

  it('eine fällige Routine wartet sichtbar, eine pünktliche und eine ausgeschaltete nicht', () => {
    db.prepare("INSERT INTO bots (id, name, provider, created_at) VALUES ('l-bot', 'Lena', 'claude', 0)").run()
    const r = createRoutine('l-bot', 'Bericht', 'Schreib den Bericht', { type: 'interval', minutes: 60 })
    const set = (next: number, enabled = 1) => db.prepare('UPDATE routines SET next_run_at = ?, enabled = ? WHERE id = ?').run(next, enabled, r.id)
    const view = () => routineView(db.prepare('SELECT * FROM routines WHERE id = ?').get(r.id) as any)
    set(Date.now() + 60_000)
    assert.equal(view().waiting, false)
    set(Date.now() - 10_000)
    assert.equal(view().waiting, false) // der Zeitgeber ist noch nicht dran gewesen
    set(Date.now() - 120_000)
    assert.equal(view().waiting, true)
    set(Date.now() - 120_000, 0)
    assert.equal(view().waiting, false)
    db.prepare('UPDATE routines SET last_late = ? WHERE id = ?').run('{"scheduledAt":7,"reason":"offline"}', r.id)
    assert.deepEqual(view().lastLate, { scheduledAt: 7, reason: 'offline' })
  })
})
