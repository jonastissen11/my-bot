// Tests: Sprachanruf (Hinweis an den Bot), dein Rechner als Arbeitsrechner, Einkaufen mit Bestätigung.
import { mkdirSync, mkdtempSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
process.env.MYBOT_DATA_DIR = mkdtempSync(join(tmpdir(), 'mybot-paket7c-test-'))

import { strict as assert } from 'node:assert'
import { afterEach, describe, it } from 'node:test'

const { voiceInstruction } = await import('../src/prompt.js')
const { connectDevice, describeDeviceJob, finishJob, resetDevices, runOnDevice, deviceSummary } = await import('../src/device.js')
const { applyToolCalls, toolSpecs, TOOL_SERVER } = await import('../src/tools.js')
const { describeAction, runAction } = await import('../src/apps/google.js')

type Job = { aktion: string; pfad?: string; inhalt?: string }
type Open = { path: (p: string) => Promise<string>; url: (u: string) => Promise<void>; app: (n: string) => Promise<void> }
const desktop = createRequire(import.meta.url)('../../desktop/device.cjs') as {
  resolveShared: (p: string, folders: string[]) => string
  runJob: (job: Job, folders: string[], open: Open) => Promise<{ ok: boolean; text: string }>
  loadConfig: (dir: string) => { id: string; enabled: boolean; folders: string[] }
  saveConfig: (dir: string, c: unknown) => void
}

const noOpen: Open = { path: async () => '', url: async () => {}, app: async () => {} }
const empty = () => ({ notes: [], sharedNotes: [], sends: [], routines: [], approvals: [], text: '' }) as never

describe('Sprachanruf', () => {
  it('sagt dem Bot, dass seine Antwort vorgelesen wird', () => {
    const text = voiceInstruction('Jonas')
    assert.match(text, /Jonas spricht gerade per Sprachanruf/)
    assert.match(text, /kurz/)
    assert.match(text, /ohne Tabellen/)
  })
})

describe('Dein Rechner: nur freigegebene Ordner (Desktop-App)', () => {
  const root = mkdtempSync(join(tmpdir(), 'mybot-device-'))
  const shared = join(root, 'Bots')
  const secret = join(root, 'Geheim')
  mkdirSync(join(shared, 'Rechnungen'), { recursive: true })
  mkdirSync(secret)
  writeFileSync(join(shared, 'Rechnungen', 'Strom 2026.txt'), 'Abschlag 84 Euro')
  writeFileSync(join(shared, 'bild.png'), Buffer.from([0x89, 0x50, 0, 0, 1]))
  writeFileSync(join(secret, 'pass.txt'), 'geheim')
  symlinkSync(secret, join(shared, 'abkuerzung'))

  it('lässt nichts außerhalb zu, auch nicht über .. oder Verknüpfungen', () => {
    assert.equal(desktop.resolveShared('Rechnungen/Strom 2026.txt', [shared]), join(shared, 'Rechnungen', 'Strom 2026.txt'))
    assert.throws(() => desktop.resolveShared('../Geheim/pass.txt', [shared]), /Nicht freigegeben/)
    assert.throws(() => desktop.resolveShared(join(secret, 'pass.txt'), [shared]), /Nicht freigegeben/)
    assert.throws(() => desktop.resolveShared('abkuerzung/pass.txt', [shared]), /Nicht freigegeben/)
    assert.throws(() => desktop.resolveShared('x', []), /kein Ordner freigegeben/)
  })

  it('zeigt Ordner, liest Text und sucht nach Namen', async () => {
    const dir = await desktop.runJob({ aktion: 'ordner', pfad: '' }, [shared], noOpen)
    assert.ok(dir.ok)
    assert.match(dir.text, /Rechnungen\//)
    const file = await desktop.runJob({ aktion: 'lesen', pfad: 'Rechnungen/Strom 2026.txt' }, [shared], noOpen)
    assert.match(file.text, /Abschlag 84 Euro/)
    assert.match((await desktop.runJob({ aktion: 'lesen', pfad: 'bild.png' }, [shared], noOpen)).text, /keine Textdatei/)
    const found = await desktop.runJob({ aktion: 'suchen', pfad: 'strom' }, [shared], noOpen)
    assert.match(found.text, /1 Treffer/)
    assert.doesNotMatch(found.text, /pass\.txt/)
    const outside = await desktop.runJob({ aktion: 'lesen', pfad: join(secret, 'pass.txt') }, [shared], noOpen)
    assert.equal(outside.ok, false)
  })

  it('speichert und öffnet nur dort', async () => {
    const saved = await desktop.runJob({ aktion: 'schreiben', pfad: 'Neu/notiz.md', inhalt: '# Hallo' }, [shared], noOpen)
    assert.ok(saved.ok)
    assert.equal(readFileSync(join(shared, 'Neu', 'notiz.md'), 'utf8'), '# Hallo')
    const opened: string[] = []
    const open: Open = { path: async (p) => (opened.push(p), ''), url: async (u) => void opened.push(u), app: async (n) => void opened.push(`app ${n}`) }
    assert.ok((await desktop.runJob({ aktion: 'oeffnen', pfad: 'Neu/notiz.md' }, [shared], open)).ok)
    assert.ok((await desktop.runJob({ aktion: 'oeffnen', pfad: 'https://example.com' }, [shared], open)).ok)
    assert.ok((await desktop.runJob({ aktion: 'oeffnen', pfad: 'app:Notepad' }, [shared], open)).ok)
    assert.equal((await desktop.runJob({ aktion: 'oeffnen', pfad: 'app:x & del' }, [shared], open)).ok, false)
    assert.equal((await desktop.runJob({ aktion: 'schreiben', pfad: '../raus.txt', inhalt: 'x' }, [shared], open)).ok, false)
    assert.deepEqual(opened, [join(shared, 'Neu', 'notiz.md'), 'https://example.com', 'app Notepad'])
  })

  it('ist ausgeschaltet, bis du es einschaltest', () => {
    const dir = mkdtempSync(join(tmpdir(), 'mybot-device-config-'))
    const c = desktop.loadConfig(dir)
    assert.equal(c.enabled, false)
    desktop.saveConfig(dir, { ...c, enabled: true, folders: [shared] })
    assert.deepEqual(desktop.loadConfig(dir), { id: c.id, enabled: true, folders: [shared] })
  })
})

describe('Dein Rechner: Aufträge vom Server', () => {
  afterEach(resetDevices)

  it('meldet ehrlich, wenn kein Rechner verbunden ist', async () => {
    const r = await runOnDevice({ aktion: 'ordner', pfad: '' })
    assert.equal(r.ok, false)
    assert.match(r.text, /Kein Rechner verbunden/)
  })

  it('schickt den Auftrag an den Rechner und wartet auf das Ergebnis', async () => {
    const sent: { id: string }[] = []
    const off = connectDevice({ id: 'pc-12345678', name: 'Jonas-PC', platform: 'win32', folders: ['C:\\Bots'] }, (job) => sent.push(job))
    assert.match(deviceSummary(), /Jonas-PC \(Windows\), freigegebene Ordner: C:\\Bots/)
    const pending = runOnDevice({ aktion: 'lesen', pfad: 'a.txt' })
    assert.equal(sent.length, 1)
    assert.ok(finishJob(sent[0].id, { ok: true, text: 'Inhalt' }))
    assert.deepEqual(await pending, { ok: true, text: 'Inhalt' })
    assert.equal(finishJob(sent[0].id, { ok: true }), false)
    off()
    assert.equal(deviceSummary(), '')
  })

  it('macht aus dem Werkzeug Lesen sofort und Schreiben erst nach Freigabe', () => {
    assert.ok(!toolSpecs([]).some((t) => t.name === 'rechner'))
    assert.ok(toolSpecs([], { device: 'Jonas-PC' }).some((t) => t.name === 'rechner'))
    const call = (args: Record<string, unknown>, id: string) => ({ id, server: TOOL_SERVER, tool: 'rechner', args })
    const actions = applyToolCalls([call({ aktion: 'lesen', pfad: 'a.txt' }, '1'), call({ aktion: 'schreiben', pfad: 'b.md', inhalt: 'Text' }, '2'), call({ aktion: 'loeschen', pfad: 'c' }, '3')], empty())
    assert.deepEqual(actions.deviceReads, [{ job: { aktion: 'lesen', pfad: 'a.txt' }, geraet: undefined }])
    assert.equal(actions.approvals.length, 1)
    const card = describeAction(actions.approvals[0])
    assert.match(card, /^Datei auf deinem Rechner speichern\nPfad: b\.md\n\nText$/)
    assert.match(describeDeviceJob({ aktion: 'oeffnen', pfad: 'app:Excel' }), /Programm auf deinem Rechner starten: Excel/)
  })
})

describe('Einkaufen mit Bestätigung', () => {
  it('zeigt Shop, Artikel und Summe auf der Karte und gibt nur dein Ja weiter', async () => {
    assert.ok(toolSpecs([], { browser: true }).some((t) => t.name === 'kauf_bestaetigen'))
    assert.ok(!toolSpecs([]).some((t) => t.name === 'kauf_bestaetigen'))
    const actions = applyToolCalls(
      [{ id: '1', server: TOOL_SERVER, tool: 'kauf_bestaetigen', args: { shop: 'Amazon', artikel: '2 × Kaffee 1 kg, 31,98 €', summe: '35,97 € inkl. Versand', lieferadresse: 'Jonas, Musterstraße 1', zahlung: 'Visa endet auf 1234' } }],
      empty(),
    )
    const a = actions.approvals[0]
    assert.equal(a.type, 'kauf')
    assert.equal(describeAction(a), 'Kauf bei Amazon abschließen\nSumme: 35,97 € inkl. Versand\nLieferung an: Jonas, Musterstraße 1\nBezahlt mit: Visa endet auf 1234\n\n2 × Kaffee 1 kg, 31,98 €')
    const done = await runAction(a, async () => null)
    assert.ok(done.ok)
    assert.match(done.text, /bestätigt. Schließ die Bestellung jetzt genau so ab/)
    // Ohne Summe gibt es keine Karte
    assert.equal(applyToolCalls([{ id: '2', server: TOOL_SERVER, tool: 'kauf_bestaetigen', args: { shop: 'Amazon', artikel: 'x' } }], empty()).approvals.length, 0)
  })
})
