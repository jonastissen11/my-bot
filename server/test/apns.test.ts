// Tests für Apple Push der iPhone-App: Anmelde-Kennung (JWT), Inhalt der Hinweise und die Liste der Geräte.
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
process.env.MYBOT_DATA_DIR = mkdtempSync(join(tmpdir(), 'mybot-apns-test-'))

import { strict as assert } from 'node:assert'
import { generateKeyPairSync, verify } from 'node:crypto'
import { describe, it } from 'node:test'

const { addDevice, apnsConfigured, apnsJwt, apnsPayload, hasDevice, isDeadDevice, parseDevice, removeDevice } = await import('../src/apns.js')

const token = 'ab'.repeat(32)

describe('Apple Push', () => {
  it('baut eine gültige ES256-Kennung, wie Apple sie verlangt', () => {
    const { privateKey, publicKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' })
    const jwt = apnsJwt(privateKey, 'KEY123', 'TEAM456', 1_800_000_000_000)
    const [head, claims, signature] = jwt.split('.')
    assert.deepEqual(JSON.parse(Buffer.from(head, 'base64url').toString()), { alg: 'ES256', kid: 'KEY123' })
    assert.deepEqual(JSON.parse(Buffer.from(claims, 'base64url').toString()), { iss: 'TEAM456', iat: 1_800_000_000 })
    const raw = Buffer.from(signature, 'base64url')
    assert.equal(raw.length, 64) // r und s je 32 Byte, nicht DER
    assert.ok(verify('sha256', Buffer.from(`${head}.${claims}`), { key: publicKey, dsaEncoding: 'ieee-p1363' }, raw))
  })

  it('schickt Titel, Text und den Chat mit, damit ein Tipp den Chat öffnet', () => {
    const p = JSON.parse(apnsPayload({ title: 'Peter', body: 'Fertig', chatId: 'c1' }))
    assert.deepEqual(p.aps.alert, { title: 'Peter', body: 'Fertig' })
    assert.equal(p.aps['thread-id'], 'c1')
    assert.equal(p.chatId, 'c1')
  })

  it('nimmt nur echte Geräte-Kennzeichen an', () => {
    assert.deepEqual(parseDevice({ token: token.toUpperCase(), environment: 'sandbox' }), { token, environment: 'sandbox' })
    assert.equal(parseDevice({ token, environment: 'egal' })?.environment, 'production')
    for (const bad of [undefined, {}, { token: 'abc' }, { token: 'zz'.repeat(32) }, { token: `${token}/../x` }]) assert.equal(parseDevice(bad), null)
  })

  it('merkt sich Geräte ohne doppelte Einträge und vergisst sie wieder', () => {
    addDevice({ token, environment: 'sandbox' })
    addDevice({ token, environment: 'production' })
    assert.equal(hasDevice(token.toUpperCase()), true)
    removeDevice(token)
    assert.equal(hasDevice(token), false)
  })

  it('erkennt gelöschte Apps an Apples Antwort', () => {
    assert.equal(isDeadDevice(410, 'Unregistered'), true)
    assert.equal(isDeadDevice(400, 'BadDeviceToken'), true)
    assert.equal(isDeadDevice(403, 'InvalidProviderToken'), false) // Schlüssel falsch: Gerät behalten
    assert.equal(isDeadDevice(0, undefined), false)
  })

  it('ist ohne Schlüssel einfach aus', () => {
    assert.equal(apnsConfigured(), false)
  })
})
