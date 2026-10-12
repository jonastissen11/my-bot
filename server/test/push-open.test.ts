import { test } from 'node:test'
import assert from 'node:assert/strict'
import { openPushEndpoints, trackUi, uiConnected } from '../src/events.js'

// Push ans Handy: Nur das Gerät, dessen App gerade offen ist, bekommt keinen Push – eine offene Oberfläche am PC zählt nicht.
test('offene Handy-App wird vom Push ausgenommen, PC-Oberfläche nicht', () => {
  trackUi(1)
  assert.equal(uiConnected(), true)
  assert.deepEqual([...openPushEndpoints()], [])

  trackUi(1, 'https://web.push.apple.com/a')
  trackUi(1, 'https://web.push.apple.com/a')
  assert.deepEqual([...openPushEndpoints()], ['https://web.push.apple.com/a'])
  trackUi(-1, 'https://web.push.apple.com/a')
  assert.deepEqual([...openPushEndpoints()], ['https://web.push.apple.com/a'])
  trackUi(-1, 'https://web.push.apple.com/a')
  assert.deepEqual([...openPushEndpoints()], [])

  trackUi(-1)
  assert.equal(uiConnected(), false)
})
