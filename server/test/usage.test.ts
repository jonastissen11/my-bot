// Tests für die Nutzungsanzeige: Limits aus Claude-Ereignissen und Codex-Sitzungsdateien lesen, merken, zurückgesetzte Fenster leeren.
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
process.env.MYBOT_DATA_DIR = mkdtempSync(join(tmpdir(), 'mybot-usage-test-'))

import { strict as assert } from 'node:assert'
import { describe, it } from 'node:test'

const { lastCodexLimits, parseClaudeLimit, parseCodexLimit, recordUsage, usageOf, usageView } = await import('../src/usage.js')

const claudeEvent = {
  type: 'rate_limit_event',
  rate_limit_info: {
    status: 'allowed',
    resetsAt: 1791558000,
    rateLimitType: 'five_hour',
    unifiedWindows: { five_hour: { utilization: 0.78, resetsAt: 1791558000 }, seven_day: { utilization: 0.59, resetsAt: 1791936000 } },
  },
}

describe('Nutzung', () => {
  it('liest beide Fenster aus dem Claude-Ereignis', () => {
    const u = parseClaudeLimit(claudeEvent)!
    assert.deepEqual(u.windows.map((w) => [w.label, w.used, w.resetsAt]), [['5 Stunden', 78, 1791558000_000], ['Woche', 59, 1791936000_000]])
    assert.equal(u.blocked, false)
    assert.equal(parseClaudeLimit({ rate_limit_info: { ...claudeEvent.rate_limit_info, status: 'rejected' } })!.blocked, true)
  })

  it('ignoriert Ereignisse ohne Zahlen', () => {
    assert.equal(parseClaudeLimit({ type: 'rate_limit_event' }), null)
    assert.equal(parseClaudeLimit({ rate_limit_info: { status: 'allowed', resetsAt: 5 } }), null)
    assert.equal(parseCodexLimit(null), null)
  })

  it('liest die letzten Limits aus einer Codex-Sitzungsdatei', () => {
    const line = (p: number) => JSON.stringify({ type: 'event_msg', payload: { type: 'token_count', rate_limits: { primary: { used_percent: p, window_minutes: 300, resets_at: 1791126544 }, secondary: { used_percent: 17, window_minutes: 10080, resets_at: 1791615810 }, rate_limit_reached_type: null } } })
    const u = lastCodexLimits(`{"type":"x"}\n${line(2)}\n${line(9)}\nkaputt{`)!
    assert.deepEqual(u.windows.map((w) => [w.label, w.used]), [['5 Stunden', 9], ['Woche', 17]])
    assert.equal(lastCodexLimits('nichts'), null)
  })

  it('merkt sich den Stand; zurückgesetzte Fenster zählen als leer', () => {
    recordUsage('claude', parseClaudeLimit(claudeEvent))
    const during = usageOf('claude', 1791550000_000)!
    assert.deepEqual([during.windows[0].used, during.highest], [78, 78])
    const after = usageOf('claude', 1791560000_000)! // 5-Stunden-Fenster ist vorbei, die Woche noch nicht
    assert.deepEqual(after.windows.map((w) => w.used), [0, 59])
    assert.equal(usageOf('codex'), null)
    assert.equal(usageView().codex, null)
  })
})
