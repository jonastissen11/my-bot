// Tests für die Updates der Windows-App: neuestes Windows-Release finden, Dateien über gh holen, latest.yml erst mit Installer.
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
process.env.MYBOT_DATA_DIR = mkdtempSync(join(tmpdir(), 'mybot-desktop-update-test-'))

import { strict as assert } from 'node:assert'
import { existsSync, readFileSync } from 'node:fs'
import { describe, it } from 'node:test'

const { createDesktopUpdates } = await import('../src/desktopUpdate.js')

const RELEASES = [
  { tagName: 'mac-v0.2.0-build9', isDraft: false, isPrerelease: false },
  { tagName: 'app-v0.1.3-build40', isDraft: true, isPrerelease: false },
  { tagName: 'app-v0.1.2-build35', isDraft: false, isPrerelease: false },
  { tagName: 'app-v0.1.1-build33', isDraft: false, isPrerelease: false },
]
const ASSETS: Record<string, Record<string, string>> = {
  'app-v0.1.2-build35': { 'latest.yml': 'version: 0.1.2\npath: My-Bot-Setup-0.1.2.exe\nsha512: abc\n', 'My-Bot-Setup-0.1.2.exe': 'MZ-installer' },
  'app-v0.1.1-build33': { 'My.Bot.Setup.0.1.1.exe': 'MZ-alt' },
}

/** Nachgebautes gh: listet RELEASES und „lädt“ Dateien aus ASSETS in den Zielordner. */
function fakeGh(assets = ASSETS) {
  const calls: string[][] = []
  const gh = async (args: string[]) => {
    calls.push(args)
    if (args[0] === 'release' && args[1] === 'list') return JSON.stringify(RELEASES)
    if (args[0] === 'release' && args[1] === 'download') {
      const tag = args[2]
      const name = args[args.indexOf('--pattern') + 1]
      const content = assets[tag]?.[name]
      if (content === undefined) throw new Error('no assets match the file pattern')
      writeFileSync(join(args[args.indexOf('--dir') + 1], name), content)
      return ''
    }
    throw new Error(`unerwartet: ${args.join(' ')}`)
  }
  return { gh, calls }
}

const newDir = () => mkdtempSync(join(tmpdir(), 'mybot-desktop-update-'))
const settle = () => new Promise((r) => setTimeout(r, 20))

describe('Updates der Windows-App', () => {
  it('nimmt das neueste veröffentlichte Windows-Release, nicht Mac oder Entwürfe', async () => {
    const { gh } = fakeGh()
    assert.equal(await createDesktopUpdates({ dir: newDir(), gh }).latestTag(), 'app-v0.1.2-build35')
  })

  it('gibt latest.yml erst heraus, wenn der Installer auf dem Server liegt', async () => {
    const dir = newDir()
    const { gh } = fakeGh()
    const updates = createDesktopUpdates({ dir, gh })
    assert.equal(await updates.file('latest.yml'), null) // Installer wird gerade geladen
    await settle()
    assert.ok(existsSync(join(dir, 'app-v0.1.2-build35', 'My-Bot-Setup-0.1.2.exe')))
    const yml = await updates.file('latest.yml')
    assert.match(readFileSync(yml!, 'utf8'), /version: 0\.1\.2/)
    assert.equal(readFileSync((await updates.file('My-Bot-Setup-0.1.2.exe'))!, 'utf8'), 'MZ-installer')
  })

  it('fragt GitHub nur alle 30 Minuten nach neuen Releases', async () => {
    let t = 0
    const { gh, calls } = fakeGh()
    const updates = createDesktopUpdates({ dir: newDir(), gh, now: () => t })
    await updates.latestTag()
    await updates.latestTag()
    t = 31 * 60_000
    await updates.latestTag()
    assert.equal(calls.filter((c) => c[1] === 'list').length, 2)
  })

  it('liefert nichts ohne gh, bei Releases ohne latest.yml und bei unsicheren Namen', async () => {
    const failing = async () => {
      throw new Error('gh: command not found')
    }
    assert.equal(await createDesktopUpdates({ dir: newDir(), gh: failing }).file('latest.yml'), null)

    const { gh, calls } = fakeGh({ 'app-v0.1.2-build35': {} })
    const updates = createDesktopUpdates({ dir: newDir(), gh })
    assert.equal(await updates.file('latest.yml'), null)
    for (const bad of ['../token', '..', 'mybot.db', 'x/../../token.exe', '*.exe']) assert.equal(await updates.file(bad), null, bad)
    assert.ok(calls.every((c) => !c.includes('../token') && !c.includes('*.exe')))
  })

  it('räumt Dateien älterer Versionen weg', async () => {
    const dir = newDir()
    let t = 0
    const releases = [...RELEASES]
    const { gh } = fakeGh()
    const updates = createDesktopUpdates({ dir, gh, now: () => t })
    await updates.file('latest.yml')
    await settle()
    assert.ok(existsSync(join(dir, 'app-v0.1.2-build35')))
    RELEASES.unshift({ tagName: 'app-v0.1.4-build41', isDraft: false, isPrerelease: false })
    try {
      t = 31 * 60_000
      assert.equal(await updates.latestTag(), 'app-v0.1.4-build41')
      assert.ok(!existsSync(join(dir, 'app-v0.1.2-build35')))
    } finally {
      RELEASES.splice(0, RELEASES.length, ...releases)
    }
  })
})
