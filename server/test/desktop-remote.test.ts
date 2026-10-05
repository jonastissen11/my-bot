// Tests für die Server-Adresse der Desktop-App (Fernzugriff). Das Modul liegt in desktop/ und ist reines Node ohne Electron.
import { strict as assert } from 'node:assert'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, it } from 'node:test'

const { loadRemoteUrl, normalizeServerUrl, saveRemoteUrl } = createRequire(import.meta.url)('../../desktop/remote.cjs') as {
  loadRemoteUrl: (o: { userDataDir: string; env?: Record<string, string>; argv?: string[] }) => string | null
  normalizeServerUrl: (input: unknown) => string | null
  saveRemoteUrl: (dir: string, url: string | null) => void
}

describe('Server-Adresse der Desktop-App', () => {
  it('ergänzt https:// und entfernt Pfade', () => {
    assert.equal(normalizeServerUrl('box.tail1234.ts.net'), 'https://box.tail1234.ts.net')
    assert.equal(normalizeServerUrl('  https://box.example.com/irgendwas?x=1  '), 'https://box.example.com')
  })

  it('erlaubt unverschlüsseltes http nur im lokalen Netz', () => {
    for (const ok of ['http://localhost:3001', 'http://127.0.0.1:3001', 'http://192.168.1.20:3001', 'http://10.0.0.5', 'http://172.20.1.1', 'http://100.101.102.103', 'http://heimserver.local:3001'])
      assert.ok(normalizeServerUrl(ok), ok)
    for (const bad of ['http://example.com', 'http://8.8.8.8', 'http://172.32.0.1', 'http://100.128.0.1', 'http://192.168.1.20.evil.com'])
      assert.equal(normalizeServerUrl(bad), null, bad)
  })

  it('lehnt Unsinn und andere Protokolle ab', () => {
    for (const bad of ['', '   ', null, undefined, 'ftp://x.de', 'file:///etc/passwd', 'javascript:alert(1)', 'http://']) assert.equal(normalizeServerUrl(bad), null, String(bad))
  })

  it('liest die Adresse aus Umgebung, Argument oder Datei (in dieser Reihenfolge)', () => {
    const dir = mkdtempSync(join(tmpdir(), 'mybot-remote-'))
    assert.equal(loadRemoteUrl({ userDataDir: dir, env: {}, argv: [] }), null)

    saveRemoteUrl(dir, 'https://aus-datei.example.com')
    assert.equal(loadRemoteUrl({ userDataDir: dir, env: {}, argv: [] }), 'https://aus-datei.example.com')
    assert.equal(loadRemoteUrl({ userDataDir: dir, env: {}, argv: ['--server=https://aus-arg.example.com'] }), 'https://aus-arg.example.com')
    assert.equal(loadRemoteUrl({ userDataDir: dir, env: { MYBOT_REMOTE_URL: 'https://aus-env.example.com' }, argv: ['--server=https://aus-arg.example.com'] }), 'https://aus-env.example.com')

    saveRemoteUrl(dir, null)
    assert.equal(loadRemoteUrl({ userDataDir: dir, env: {}, argv: [] }), null)
  })

  it('übersteht eine kaputte Konfigurationsdatei und unzulässige Adressen darin', () => {
    const dir = mkdtempSync(join(tmpdir(), 'mybot-remote-'))
    writeFileSync(join(dir, 'remote.json'), '{kaputt')
    assert.equal(loadRemoteUrl({ userDataDir: dir, env: {}, argv: [] }), null)
    writeFileSync(join(dir, 'remote.json'), JSON.stringify({ url: 'http://example.com' }))
    assert.equal(loadRemoteUrl({ userDataDir: dir, env: {}, argv: [] }), null)
  })
})
