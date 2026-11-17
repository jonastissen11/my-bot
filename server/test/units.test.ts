// Unit-Tests für die reine Logik (Zeitpläne, Marker, Erwähnungen). Laufen gegen einen temporären Datenordner.
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
process.env.MYBOT_DATA_DIR = mkdtempSync(join(tmpdir(), 'mybot-test-'))

import { strict as assert } from 'node:assert'
import { describe, it } from 'node:test'

const { describeSchedule, nextRun, scheduleFromAttrs, validateSchedule } = await import('../src/schedule.js')
const { MarkerStreamFilter, extractMarkers } = await import('../src/memory.js')
const { findMentions } = await import('../src/orchestrator.js')

describe('Zeitpläne', () => {
  it('Intervall: nächster Lauf nach N Minuten', () => {
    const from = new Date(2026, 9, 4, 10, 0, 0)
    assert.equal(nextRun({ type: 'interval', minutes: 30 }, from), from.getTime() + 30 * 60_000)
  })

  it('täglich: heute, wenn die Uhrzeit noch kommt, sonst morgen', () => {
    const early = new Date(2026, 9, 4, 7, 0, 0)
    const late = new Date(2026, 9, 4, 9, 0, 0)
    assert.equal(new Date(nextRun({ type: 'daily', time: '08:00', days: [] }, early)).getDate(), 4)
    assert.equal(new Date(nextRun({ type: 'daily', time: '08:00', days: [] }, late)).getDate(), 5)
  })

  it('täglich mit Wochentagen: überspringt andere Tage (4.10.2026 ist ein Sonntag)', () => {
    const sunday = new Date(2026, 9, 4, 9, 0, 0)
    const next = new Date(nextRun({ type: 'daily', time: '08:00', days: [1, 2, 3, 4, 5] }, sunday))
    assert.equal(next.getDay(), 1) // Montag
    assert.equal(next.getDate(), 5)
    assert.equal(next.getHours(), 8)
  })

  it('validiert Eingaben', () => {
    assert.throws(() => validateSchedule({ type: 'interval', minutes: 0 }))
    assert.throws(() => validateSchedule({ type: 'daily', time: '25:00', days: [] }))
    assert.throws(() => validateSchedule({ type: 'unbekannt' }))
    assert.deepEqual(validateSchedule({ type: 'daily', time: '08:00', days: [5, 1, 1, 9] }), { type: 'daily', time: '08:00', days: [1, 5] })
  })

  it('liest die Angaben aus <routine>-Tags', () => {
    assert.deepEqual(scheduleFromAttrs({ every: '30m' }), { type: 'interval', minutes: 30 })
    assert.deepEqual(scheduleFromAttrs({ every: '2h' }), { type: 'interval', minutes: 120 })
    assert.deepEqual(scheduleFromAttrs({ at: '08:00', days: 'werktags' }), { type: 'daily', time: '08:00', days: [1, 2, 3, 4, 5] })
    assert.deepEqual(scheduleFromAttrs({ at: '18:30', days: 'mo, mi, fr' }), { type: 'daily', time: '18:30', days: [1, 3, 5] })
    assert.deepEqual(scheduleFromAttrs({ at: '07:15' }), { type: 'daily', time: '07:15', days: [] })
    assert.throws(() => scheduleFromAttrs({}))
    assert.throws(() => scheduleFromAttrs({ every: 'oft' }))
  })

  it('beschreibt Zeitpläne lesbar', () => {
    assert.equal(describeSchedule({ type: 'interval', minutes: 1 }), 'Jede Minute')
    assert.equal(describeSchedule({ type: 'interval', minutes: 45 }), 'Alle 45 Minuten')
    assert.equal(describeSchedule({ type: 'interval', minutes: 120 }), 'Alle 2 Stunden')
    assert.equal(describeSchedule({ type: 'daily', time: '08:00', days: [] }), 'Täglich um 08:00')
    assert.equal(describeSchedule({ type: 'daily', time: '08:00', days: [1, 2, 3, 4, 5] }), 'Werktags um 08:00')
    assert.equal(describeSchedule({ type: 'daily', time: '09:30', days: [1, 3] }), 'Mo, Mi um 09:30')
  })
})

describe('Marker in Bot-Antworten', () => {
  it('extrahiert Notizen, Routinen und Freigaben', () => {
    const m = extractMarkers(
      'Alles klar.\n<remember>Jonas mag Python</remember>\n<routine name="Briefing" at="08:00" days="werktags">Fasse die News zusammen</routine>\n<approve>Mail an den Chef senden</approve>',
    )
    assert.equal(m.text, 'Alles klar.')
    assert.deepEqual(m.notes, ['Jonas mag Python'])
    assert.equal(m.routines.length, 1)
    assert.deepEqual(m.routines[0].attrs, { name: 'Briefing', at: '08:00', days: 'werktags' })
    assert.equal(m.routines[0].prompt, 'Fasse die News zusammen')
    assert.deepEqual(m.approvals, ['Mail an den Chef senden'])
  })

  it('lässt normalen Text und leere Marker in Ruhe', () => {
    assert.equal(extractMarkers('a < b und c > d').text, 'a < b und c > d')
    assert.deepEqual(extractMarkers('x<remember>  </remember>y').notes, [])
  })

  it('Stream-Filter versteckt Marker, egal wie der Text zerstückelt ankommt', () => {
    const text = 'Hallo <remember>geheim</remember>Welt<routine name="x" every="5m">tu was</routine>! <approve>ok?</approve>Ende'
    for (const size of [1, 2, 3, 5, 7, 100]) {
      const filter = new MarkerStreamFilter()
      let out = ''
      for (let i = 0; i < text.length; i += size) out += filter.push(text.slice(i, i + size))
      out += filter.flush()
      assert.equal(out, 'Hallo Welt! Ende', `Chunk-Größe ${size}`)
    }
  })

  it('Stream-Filter gibt ein einzelnes "<" frei, wenn kein Marker folgt', () => {
    const filter = new MarkerStreamFilter()
    const out = filter.push('1 <') + filter.push(' 2') + filter.flush()
    assert.equal(out, '1 < 2')
  })
})

describe('@-Erwähnungen', () => {
  const bot = (id: string, name: string) => ({ id, name, role: '', instructions: '', provider: 'claude', model: '', color: '', created_at: 0 })
  const bots = [bot('1', 'Nova'), bot('2', 'Nova2'), bot('3', 'Günther')]

  it('findet Bots in der Reihenfolge ihres Auftretens', () => {
    assert.deepEqual(findMentions('@Günther frag @Nova', bots).map((b) => b.id), ['3', '1'])
  })

  it('unterscheidet Namen mit gleichem Anfang und ist unabhängig von Groß-/Kleinschreibung', () => {
    assert.deepEqual(findMentions('hallo @nova2!', bots).map((b) => b.id), ['2'])
    assert.deepEqual(findMentions('hallo @NOVA, wie geht es', bots).map((b) => b.id), ['1'])
  })

  it('ignoriert E-Mail-Adressen und den ausgeschlossenen Bot', () => {
    assert.deepEqual(findMentions('schreib an peter@Nova.de', bots), [])
    assert.deepEqual(findMentions('@Nova @Günther', bots, '1').map((b) => b.id), ['3'])
  })
})

describe('Private Nachrichten zwischen Bots', () => {
  it('extrahiert <send> mit und ohne priority', () => {
    const m = extractMarkers('Erledigt.\n<send to="Sören" priority="true">Ticket ist fertig</send>\n<send to="Theo">Nur zur Info</send>')
    assert.equal(m.text, 'Erledigt.')
    assert.deepEqual(m.sends, [
      { to: 'Sören', priority: true, text: 'Ticket ist fertig' },
      { to: 'Theo', priority: false, text: 'Nur zur Info' },
    ])
  })

  it('ignoriert <send> ohne Empfänger', () => {
    assert.deepEqual(extractMarkers('<send>hallo</send>').sends, [])
  })

  it('Stream-Filter versteckt <send>-Blöcke', () => {
    const text = 'Gern. <send to="Sören" priority="true">fertig</send>Bis dann.'
    for (const size of [1, 4, 100]) {
      const filter = new MarkerStreamFilter()
      let out = ''
      for (let i = 0; i < text.length; i += size) out += filter.push(text.slice(i, i + size))
      assert.equal(out + filter.flush(), 'Gern. Bis dann.', `Chunk-Größe ${size}`)
    }
  })

  it('findet den Empfänger trotz Rolle in Klammern, @ und Kleinschreibung', async () => {
    const { db } = await import('../src/db.js')
    const { findBotByName } = await import('../src/chats.js')
    const add = db.prepare('INSERT INTO bots (id, name, role, instructions, provider, model, created_at) VALUES (?,?,?,?,?,?,?)')
    add.run('b1', 'Sören', 'Tickets', '', 'claude', '', 1)
    add.run('b2', 'Theo', 'Finanzen', '', 'claude', '', 2)
    add.run('b3', 'Theodor', '', '', 'claude', '', 3)
    assert.equal(findBotByName('Sören (Tickets)')?.id, 'b1')
    assert.equal(findBotByName('@sören')?.id, 'b1')
    assert.equal(findBotByName('theo')?.id, 'b2') // exakter Treffer schlägt Namensanfang
    assert.equal(findBotByName('The'), undefined) // mehrdeutig
    assert.equal(findBotByName('Sören', 'b1'), undefined) // sich selbst ausschließen
    assert.equal(findBotByName('Unbekannt'), undefined)
  })
})

describe('Anmeldung und Bildschirme', () => {
  it('liest den Schlüssel auch aus Cookie-Headern mit mehreren Cookies', async () => {
    const { cookieToken } = await import('../src/auth.js')
    assert.equal(cookieToken('mybot=abc123'), 'abc123')
    assert.equal(cookieToken('theme=dark; mybot=abc123; x=1'), 'abc123')
    assert.equal(cookieToken('theme=dark'), undefined)
    assert.equal(cookieToken(undefined), undefined)
  })

  it('prüft den Schlüssel und leitet stabile VNC-Passwörter ab', async () => {
    const { TOKEN, tokenOk, vncPassword } = await import('../src/auth.js')
    assert.ok(tokenOk(TOKEN))
    assert.ok(!tokenOk('0'.repeat(TOKEN.length)))
    assert.ok(!tokenOk(undefined))
    assert.equal(vncPassword('bot-1'), vncPassword('bot-1'))
    assert.notEqual(vncPassword('bot-1'), vncPassword('bot-2'))
    assert.match(vncPassword('bot-1'), /^[0-9a-f]{8}$/)
  })

  it('vergibt Bildschirm-Slots: der erste freie, dauerhaft, und gibt freie wieder her', async () => {
    const { db } = await import('../src/db.js')
    const { assignSlot, displayOf, slotOf, wsPortOf } = await import('../src/screens.js')
    const add = db.prepare('INSERT INTO bots (id, name, role, instructions, provider, model, created_at) VALUES (?,?,?,?,?,?,?)')
    for (const id of ['s1', 's2', 's3']) add.run(id, id, '', '', 'claude', '', 10)
    assert.equal(assignSlot('s1'), 1)
    assert.equal(assignSlot('s2'), 2)
    assert.equal(assignSlot('s1'), 1) // bleibt gleich
    db.prepare('DELETE FROM bots WHERE id = ?').run('s1')
    assert.equal(assignSlot('s3'), 1) // freigewordener Slot wird wiederverwendet
    assert.equal(slotOf('s2'), 2)
    assert.equal(displayOf(3), ':13')
    assert.equal(wsPortOf(3), 6103)
  })
})

describe('Dateianhänge', () => {
  it('macht Dateinamen sicher', async () => {
    const { safeName } = await import('../src/uploads.js')
    assert.equal(safeName('foto.png'), 'foto.png')
    assert.equal(safeName('..\\..\\Windows\\system32\\evil.dll'), 'evil.dll')
    assert.equal(safeName('../../etc/passwd'), 'passwd')
    assert.equal(safeName('a<b>:c"d|e?f*.txt'), 'abcdef.txt')
    assert.equal(safeName('...versteckt'), 'versteckt')
    assert.equal(safeName(''), 'datei')
    assert.equal(safeName('x'.repeat(300)).length, 120)
  })

  it('erkennt Typen und liefert nur harmlose Typen direkt aus', async () => {
    const { isImage, isInline, mimeOf } = await import('../src/uploads.js')
    assert.equal(mimeOf('Foto.PNG'), 'image/png')
    assert.equal(mimeOf('daten.xyz', 'application/x-foo'), 'application/x-foo')
    // Ein vom Browser behauptetes "image/png" für eine .html-Datei zählt nicht
    assert.equal(mimeOf('seite.html', 'image/png'), 'text/html')
    assert.ok(isInline('image/png') && isInline('application/pdf') && isInline('text/plain'))
    assert.ok(!isInline('text/html') && !isInline('image/svg+xml') && !isInline('application/javascript'))
    assert.ok(isImage('image/jpeg') && !isImage('image/svg+xml') && !isImage('application/pdf'))
  })

  it('speichert Uploads und stellt sie in den Ordner Eingang zu, ohne Namen zu überschreiben', async () => {
    const { existsSync, readFileSync } = await import('node:fs')
    const { join } = await import('node:path')
    const { INBOX, deliver, saveUpload, uploadInfo } = await import('../src/uploads.js')
    const { workspaceDir } = await import('../src/memory.js')
    const a = saveUpload('Notiz.txt', Buffer.from('eins'))
    const b = saveUpload('Notiz.txt', Buffer.from('zwei'))
    assert.deepEqual(uploadInfo(a.id)?.name, 'Notiz.txt')
    assert.equal(uploadInfo('../../etc'), null)

    const [first] = deliver(['botA', 'botB'], [a])
    assert.equal(first.saved, 'Notiz.txt')
    const [second] = deliver(['botA', 'botB'], [b])
    assert.equal(second.saved, 'Notiz (1).txt')
    for (const bot of ['botA', 'botB']) {
      assert.equal(readFileSync(join(workspaceDir(bot), INBOX, 'Notiz.txt'), 'utf8'), 'eins')
      assert.equal(readFileSync(join(workspaceDir(bot), INBOX, 'Notiz (1).txt'), 'utf8'), 'zwei')
    }
    // Ist der Name nur in einem der Ordner belegt, wählen alle Bots denselben freien Namen
    const [third] = deliver(['botA', 'botC'], [saveUpload('Notiz.txt', Buffer.from('drei'))])
    assert.equal(third.saved, 'Notiz (2).txt')
    assert.ok(existsSync(join(workspaceDir('botC'), INBOX, 'Notiz (2).txt')))
  })
})

describe('Kopplungs-Code', () => {
  it('gilt einmal, 5 Minuten lang, und nur der neueste Code', async () => {
    const { PAIR_TTL_MS, createPairCode, redeemPairCode, resetPairing } = await import('../src/pairing.js')
    resetPairing()
    const t = 1_000_000
    const { code } = createPairCode(t)
    assert.match(code, /^\d{6}$/)
    assert.equal(redeemPairCode(code, t + 1000), 'ok')
    assert.equal(redeemPairCode(code, t + 2000), 'wrong') // schon benutzt

    const second = createPairCode(t)
    assert.equal(redeemPairCode(second.code, t + PAIR_TTL_MS + 1), 'wrong') // abgelaufen
    const third = createPairCode(t)
    assert.equal(redeemPairCode(` ${third.code.slice(0, 3)} ${third.code.slice(3)} `, t + 5), 'ok') // Leerzeichen sind egal
  })

  it('sperrt nach zu vielen Fehlversuchen und verbrennt den Code', async () => {
    const { createPairCode, redeemPairCode, resetPairing } = await import('../src/pairing.js')
    resetPairing()
    const t = 5_000_000
    const { code } = createPairCode(t)
    const wrong = code === '000000' ? '111111' : '000000'
    for (let i = 0; i < 5; i++) assert.equal(redeemPairCode(wrong, t + i), 'wrong')
    assert.equal(redeemPairCode(code, t + 10), 'locked')
    assert.equal(redeemPairCode(code, t + 61_000), 'wrong') // Sperre vorbei, aber der Code ist verbrannt
    assert.equal(redeemPairCode(undefined, t + 62_000), 'wrong')
  })
})

describe('Push-Anmeldung', () => {
  it('akzeptiert nur wohlgeformte https-Anmeldungen', async () => {
    const { addSubscription, hasSubscription, parseSubscription, removeSubscription } = await import('../src/push.js')
    const ok = { endpoint: 'https://web.push.apple.com/abc', keys: { p256dh: 'p', auth: 'a' }, extra: 'weg' }
    assert.deepEqual(parseSubscription(ok), { endpoint: ok.endpoint, keys: { p256dh: 'p', auth: 'a' } })
    assert.equal(parseSubscription({ ...ok, endpoint: 'http://127.0.0.1:9/x' }), null)
    assert.equal(parseSubscription({ ...ok, endpoint: 'kein url' }), null)
    assert.equal(parseSubscription({ endpoint: ok.endpoint }), null)
    assert.equal(parseSubscription(null), null)

    const sub = parseSubscription(ok)!
    addSubscription(sub)
    addSubscription(sub) // doppelt anmelden ergibt einen Eintrag
    assert.ok(hasSubscription(ok.endpoint))
    removeSubscription(ok.endpoint)
    assert.ok(!hasSubscription(ok.endpoint))
  })
})

describe('Diktieren', async () => {
  const { cleanTranscript, cleanPrompt, decodePrompt, isWav } = await import('../src/dictation.js')

  it('bereinigt das Vorwort und kürzt es von vorne', () => {
    assert.equal(cleanPrompt(' Peter,\n Sören.\u0000 Hallo '), 'Peter, Sören. Hallo')
    assert.equal(cleanPrompt(42), '')
    const long = cleanPrompt(`Anfang ${'wort '.repeat(200)}Ende`)
    assert.ok(long.length <= 400 && long.endsWith('Ende') && !long.includes('Anfang'))
    assert.ok(long.startsWith('wort'), 'schneidet an einer Wortgrenze')
  })

  it('liest das Vorwort URL-kodiert aus dem Kopf der Anfrage', () => {
    assert.equal(decodePrompt(encodeURIComponent('Sören, Jürgen. Grüße')), 'Sören, Jürgen. Grüße')
    assert.equal(decodePrompt('%E0%A4%A'), '')
    assert.equal(decodePrompt(undefined), '')
    assert.equal(decodePrompt(['a', 'b']), '')
  })

  it('fügt Zeilen zusammen und entfernt Markierungen für Stille und Geräusche', () => {
    assert.equal(cleanTranscript(' Hallo zusammen.\n Wie geht es euch?\n'), 'Hallo zusammen. Wie geht es euch?')
    assert.equal(cleanTranscript('[BLANK_AUDIO]'), '')
    assert.equal(cleanTranscript(' (Musik) Guten Morgen *lacht* [Applaus]'), 'Guten Morgen')
  })

  it('entfernt den erfundenen Untertitel-Satz bei Stille', () => {
    assert.equal(cleanTranscript(' Untertitel im Auftrag des ZDF, 2017'), '')
    assert.equal(cleanTranscript('Schreib mir eine Mail. Untertitelung des ZDF für funk, 2017'), 'Schreib mir eine Mail.')
  })

  it('erkennt WAV-Dateien am Kopf', () => {
    const header = Buffer.alloc(64)
    header.write('RIFF', 0, 'ascii')
    header.write('WAVE', 8, 'ascii')
    assert.ok(isWav(header))
    assert.ok(!isWav(Buffer.from('kein Audio')))
    assert.ok(!isWav(Buffer.alloc(64)))
  })
})

describe('Modellnamen', async () => {
  const { claudeModelName } = await import('../src/providers/claude.js')
  const { googleModelName, parseAgyModels } = await import('../src/providers/antigravity.js')

  it('Claude: Kürzel werden zu lesbaren Namen', () => {
    assert.equal(claudeModelName('claude-sonnet-5-5'), 'Claude Sonnet 5.5')
    assert.equal(claudeModelName('claude-haiku-4-5-20251001'), 'Claude Haiku 4.5')
    assert.equal(claudeModelName('claude-opus-6'), 'Claude Opus 6')
    assert.equal(claudeModelName('sonnet'), 'sonnet')
  })

  it('Google: Kürzel werden zu lesbaren Namen', () => {
    assert.equal(googleModelName('gemini-3.8-flash-medium'), 'Gemini 3.8 Flash (Medium)')
    assert.equal(googleModelName('gemini-3.5-pro'), 'Gemini 3.5 Pro')
    assert.equal(googleModelName('gpt-oss-120b'), 'gpt-oss-120b')
  })

  it('Google: Modellliste aus Text und JSON', () => {
    const text = 'Fetching available models...\n  gemini-3.8-flash-high    Gemini 3.8 Flash (high)\n  gpt-oss-120b\n'
    assert.deepEqual(parseAgyModels(text), [
      { id: 'gemini-3.8-flash-high', label: 'Gemini 3.8 Flash (high)' },
      { id: 'gpt-oss-120b', label: 'gpt-oss-120b' },
    ])
    assert.deepEqual(parseAgyModels('[{"slug":"gemini-3.5-pro","display_name":"Gemini 3.5 Pro"}]'), [{ id: 'gemini-3.5-pro', label: 'Gemini 3.5 Pro' }])
  })
})

describe('Google-Bots (Antigravity)', async () => {
  const { antigravityProvider } = await import('../src/providers/antigravity.js')

  /** Arbeitsrechner zum Schein: merkt sich die Aufrufe von agy und spielt die Ereignisse ab (wie agy 1.3.2 sie schreibt). */
  const fakeExec = (events: unknown[], calls: { args: string[]; stdin: string }[]) => ({
    sandboxed: true,
    cwd: '/workspaces/b',
    async run(spec: any) {
      if (spec.command !== 'agy') return { code: 0, stdout: '', stderr: '' }
      calls.push({ args: spec.args, stdin: String(spec.stdin) })
      for (const ev of events) {
        if (spec.signal?.aborted) break
        spec.onLine?.(JSON.stringify(ev))
      }
      return { code: 0, stdout: '', stderr: '' }
    },
  })
  const run = (exec: any, session?: { resume?: string }) => {
    let text = ''
    let sessionId = ''
    const done = antigravityProvider.run({
      prompt: 'Hey',
      model: '',
      exec,
      signal: new AbortController().signal,
      onDelta: (t) => (text += t),
      onSegmentEnd: () => {},
      onStep: () => {},
      session,
      onSession: (id) => (sessionId = id),
    })
    return done.then((full) => ({ full, text, sessionId }))
  }
  const answer = (id: string, status = 'SUCCESS') => [
    { event: 'init', conversation_id: id, init: { cwd: '/workspaces/b' } },
    { event: 'step_update', step_update: { step_index: 1, step_type: 'agent_response', text_delta: 'Hallo!' } },
    { event: 'result', result: { conversation_id: id, status, response: 'Hallo!', ...(status === 'SUCCESS' ? {} : { error: 'The stream was interrupted.' }) } },
  ]

  it('kann Gespräche fortsetzen', () => assert.equal(antigravityProvider.resumable, true))

  it('neues Gespräch: meldet die Kennung, schickt die Einleitung mit', async () => {
    const calls: any[] = []
    const r = await run(fakeExec(answer('c-1'), calls), {})
    assert.equal(r.sessionId, 'c-1')
    assert.equal(r.full, 'Hallo!')
    assert.ok(!calls[0].args.includes('--conversation'))
    assert.match(JSON.parse(calls[0].stdin).message.content, /KI-Teammate[\s\S]*Hey$/)
  })

  it('Fortsetzen: --conversation mit der Kennung, nur das Neue im Prompt', async () => {
    const calls: any[] = []
    const r = await run(fakeExec(answer('c-1'), calls), { resume: 'c-1' })
    assert.deepEqual(calls[0].args.slice(calls[0].args.indexOf('--conversation'), calls[0].args.indexOf('--conversation') + 2), ['--conversation', 'c-1'])
    assert.equal(JSON.parse(calls[0].stdin).message.content, 'Hey')
    assert.equal(r.sessionId, 'c-1')
  })

  it('unbekannte Kennung (agy fängt still neu an): Fehler, damit My Bot mit vollem Prompt neu startet', async () => {
    let text = ''
    await assert.rejects(
      antigravityProvider.run({
        prompt: 'Hey',
        model: '',
        exec: fakeExec(answer('c-neu'), []) as any,
        signal: new AbortController().signal,
        onDelta: (t) => (text += t),
        onSegmentEnd: () => {},
        onStep: () => {},
        session: { resume: 'c-alt' },
      }),
      /kennt das Gespräch nicht mehr/,
    )
    assert.equal(text, '', 'vom neuen, leeren Gespräch darf nichts im Chat landen')
  })

  it('neues Gespräch: Parameter der My-Bot-Werkzeuge stehen im Prompt (spart das Nachlesen)', async () => {
    const { toolServer } = await import('../src/tools.js')
    const { mybotToolHint } = await import('../src/providers/antigravity.js')
    const hint = mybotToolHint({ mybot: toolServer([{ id: 'm', name: 'Mila', role: 'Style' }] as any, { routines: ['Morgen'] }) })
    assert.match(hint, /- merken\(notiz: string, fuer\?: \"alle\" \| \"mich\"\)/)
    assert.match(hint, /- teammate_beauftragen\(an: "Mila", auftrag: string\)/)
    assert.match(hint, /- frage_stellen\(frage: string, optionen: string\[\]/)
    assert.equal(mybotToolHint({}), '')
  })

  it('vollständige Antwort trotz Fehlerstatus gilt als Antwort', async () => {
    const r = await run(fakeExec(answer('c-1', 'ERROR'), []), { resume: 'c-1' })
    assert.equal(r.full, 'Hallo!')
  })
})

describe('My-Bot-Werkzeuge', async () => {
  const { spawn } = await import('node:child_process')
  const { applyToolCalls, splitClaudeToolName, toolServer, toolSpecs } = await import('../src/tools.js')
  const { extractMarkers } = await import('../src/memory.js')
  const team = [{ id: 'm', name: 'Mila', role: 'Style' }] as any

  /** Startet den MCP-Server wie die CLIs und schickt ihm Anfragen. */
  async function talk(requests: object[], cwd?: string): Promise<any[]> {
    const server = toolServer(team)
    if (server.type !== 'stdio') throw new Error('stdio erwartet')
    const child = spawn(process.execPath, server.args, { env: { ...process.env, ...server.env }, cwd })
    let out = ''
    child.stdout.on('data', (d) => (out += d))
    for (const r of requests) child.stdin.write(JSON.stringify(r) + '\n')
    child.stdin.end()
    await new Promise((resolve) => child.on('close', resolve))
    return out.trim().split('\n').map((l) => JSON.parse(l))
  }

  it('der MCP-Server meldet die Werkzeuge und bestätigt Aufrufe', async () => {
    const [init, list, ok, bad, missing] = await talk([
      { jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18' } },
      { jsonrpc: '2.0', id: 2, method: 'tools/list' },
      { jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'teammate_beauftragen', arguments: { an: 'Mila', auftrag: 'Sneaker suchen' } } },
      { jsonrpc: '2.0', id: 4, method: 'tools/call', params: { name: 'teammate_beauftragen', arguments: { an: 'Gibtsnicht', auftrag: 'x' } } },
      { jsonrpc: '2.0', id: 5, method: 'tools/call', params: { name: 'merken', arguments: {} } },
    ])
    assert.equal(init.result.serverInfo.name, 'mybot')
    assert.deepEqual(list.result.tools.map((t: any) => t.name), ['teammate_beauftragen', 'teammate_informieren', 'merken', 'vergessen', 'routine_anlegen', 'verlauf_durchsuchen', 'seite_speichern', 'skill_speichern', 'profil_speichern', 'frage_stellen', 'datei_zeigen', 'freigabe_anfragen'])
    assert.match(ok.result.content[0].text, /Auftrag an Mila ist unterwegs/)
    assert.equal(bad.result.isError, true)
    assert.match(bad.result.content[0].text, /Möglich: Mila/)
    assert.equal(missing.result.isError, true)
  })

  it('datei_zeigen: der MCP-Server prüft im Ordner des Bots, ob es die Datei gibt', async () => {
    const { mkdtempSync, writeFileSync } = await import('node:fs')
    const dir = mkdtempSync(join(tmpdir(), 'mybot-ws-'))
    writeFileSync(join(dir, 'bericht.txt'), 'KIESEL-42')
    const call = (id: number, pfad: string) => ({ jsonrpc: '2.0', id, method: 'tools/call', params: { name: 'datei_zeigen', arguments: { pfad } } })
    const [ok, abs, missing] = await talk([call(1, 'bericht.txt'), call(2, join(dir, 'bericht.txt')), call(3, 'fehlt.txt')], dir)
    assert.equal(ok.result.isError, false)
    assert.match(ok.result.content[0].text, /bericht\.txt erscheint als Karte/)
    assert.equal(abs.result.isError, false)
    assert.equal(missing.result.isError, true)
    assert.match(missing.result.content[0].text, /Keine Datei unter fehlt\.txt/)
    const actions = applyToolCalls([{ id: '1', server: 'mybot', tool: 'datei_zeigen', args: { pfad: ' bericht.txt ' } }], extractMarkers(''))
    assert.deepEqual(actions.files, ['bericht.txt'])
  })

  it('anmeldung_anfragen: nur mit eigenem Browser, wird zur Anmeldeanfrage', () => {
    assert.ok(!toolSpecs(team).some((t) => t.name === 'anmeldung_anfragen'))
    assert.ok(toolSpecs(team, { browser: true }).some((t) => t.name === 'anmeldung_anfragen'))
    const actions = applyToolCalls(
      [
        { id: '1', server: 'mybot', tool: 'anmeldung_anfragen', args: { dienst: ' About You ' } },
        { id: '2', server: 'mybot', tool: 'anmeldung_anfragen', args: { dienst: '' } },
      ],
      extractMarkers(''),
    )
    assert.deepEqual(actions.logins, [{ service: 'About You', mode: 'form' }])
  })

  it('bildschirm_anfragen: Bildschirm im Chat übernehmen (z. B. „Mit Google anmelden“)', () => {
    assert.ok(!toolSpecs(team).some((t) => t.name === 'bildschirm_anfragen'))
    assert.ok(toolSpecs(team, { browser: true }).some((t) => t.name === 'bildschirm_anfragen'))
    const actions = applyToolCalls([{ id: '1', server: 'mybot', tool: 'bildschirm_anfragen', args: { grund: 'Mit  Google bei About You anmelden' } }], extractMarkers(''))
    assert.deepEqual(actions.logins, [{ service: 'Mit Google bei About You anmelden', mode: 'screen' }])
  })

  it('ohne Teammates gibt es keine Teammate-Werkzeuge', () => {
    assert.ok(!toolSpecs([]).some((t) => t.name.startsWith('teammate_')))
  })

  it('Aufrufe werden wie Marker verarbeitet, doppelte Meldungen zählen einmal', () => {
    const markers = extractMarkers('Fertig.')
    const actions = applyToolCalls(
      [
        { id: '1', server: 'mybot', tool: 'teammate_beauftragen', args: { an: 'Mila', auftrag: 'Sneaker suchen' } },
        { id: '1', server: 'mybot', tool: 'teammate_beauftragen', args: { an: 'Mila', auftrag: 'Sneaker suchen' } },
        { id: '2', server: 'mybot', tool: 'merken', args: { notiz: 'Schuhgröße 44' } },
        { id: '3', server: 'mybot', tool: 'routine_anlegen', args: { name: 'Einkauf', aufgabe: 'Erinnern', uhrzeit: '08:00', tage: 'mo' } },
        { id: '4', server: 'mybot', tool: 'freigabe_anfragen', args: { was: 'Mail senden' } },
        { id: '5', server: 'mybot', tool: 'teammate_informieren', args: { an: 'Mila', text: 'Info' } },
        { id: '6', server: 'notion', tool: 'merken', args: { notiz: 'fremd' } },
      ],
      markers,
    )
    assert.deepEqual(actions.delegations, [{ to: 'Mila', task: 'Sneaker suchen' }])
    assert.deepEqual(markers.sharedNotes, ['Schuhgröße 44'])
    assert.deepEqual(markers.routines, [{ attrs: { name: 'Einkauf', at: '08:00', days: 'mo' }, prompt: 'Erinnern' }])
    assert.deepEqual(markers.approvals, ['Mail senden'])
    assert.deepEqual(markers.sends, [{ to: 'Mila', priority: false, text: 'Info' }])
  })

  it('erkennt MCP-Werkzeugnamen von Claude', () => {
    assert.deepEqual(splitClaudeToolName('mcp__mybot__merken'), { server: 'mybot', tool: 'merken' })
    assert.equal(splitClaudeToolName('Bash'), null)
  })
})

describe('Dateien, die Bots zeigen', async () => {
  const { mkdirSync, readFileSync, symlinkSync, writeFileSync } = await import('node:fs')
  const { SHARED_DIR, workspaceDir } = await import('../src/memory.js')
  const { resolveBotFile, shareBotFiles, uploadFile } = await import('../src/uploads.js')
  const own = workspaceDir('bot-a')
  const other = workspaceDir('bot-b')
  mkdirSync(join(own, 'out'), { recursive: true })
  mkdirSync(SHARED_DIR, { recursive: true })
  writeFileSync(join(own, 'out', 'bericht.txt'), 'KIESEL-42')
  writeFileSync(join(other, 'geheim.txt'), 'nicht für a')
  writeFileSync(join(SHARED_DIR, 'team.md'), '# Team')
  const outside = join(process.env.MYBOT_DATA_DIR!, 'token-kopie')
  writeFileSync(outside, 'geheim')
  symlinkSync(outside, join(own, 'link.txt'))
  symlinkSync(join(other, 'geheim.txt'), join(own, 'link2.txt'))

  it('findet Dateien relativ, mit Pfad im Arbeitsrechner und unter /shared', () => {
    assert.ok(resolveBotFile('bot-a', 'out/bericht.txt')?.endsWith('bericht.txt'))
    assert.ok(resolveBotFile('bot-a', '/workspaces/bot-a/out/bericht.txt'))
    assert.ok(resolveBotFile('bot-a', '/shared/team.md'))
    assert.ok(resolveBotFile('bot-a', join(own, 'out', 'bericht.txt')))
  })

  it('nichts außerhalb: fremder Bot, ../, Verknüpfungen nach draußen, Ordner', () => {
    assert.equal(resolveBotFile('bot-a', '/workspaces/bot-b/geheim.txt'), null)
    assert.equal(resolveBotFile('bot-a', join(other, 'geheim.txt')), null)
    assert.equal(resolveBotFile('bot-a', '../bot-b/geheim.txt'), null)
    assert.equal(resolveBotFile('bot-a', '/shared/../token-kopie'), null)
    assert.equal(resolveBotFile('bot-a', 'link.txt'), null)
    assert.equal(resolveBotFile('bot-a', 'link2.txt'), null)
    assert.equal(resolveBotFile('bot-a', 'out'), null)
    assert.equal(resolveBotFile('bot-a', '/etc/passwd'), null)
  })

  it('zeigt eine Kopie vom Stand jetzt; Fehlendes wird gemeldet, Doppeltes zählt einmal', () => {
    const { files, missing } = shareBotFiles('bot-a', ['out/bericht.txt', '/workspaces/bot-a/out/bericht.txt', 'link.txt', 'fehlt.pdf'])
    assert.equal(files.length, 1)
    assert.deepEqual(missing, ['link.txt', 'fehlt.pdf'])
    assert.equal(files[0].name, 'bericht.txt')
    assert.equal(files[0].mime, 'text/plain')
    assert.equal(files[0].size, 9)
    writeFileSync(join(own, 'out', 'bericht.txt'), 'geändert')
    assert.equal(readFileSync(uploadFile(files[0].id), 'utf8'), 'KIESEL-42')
  })
})

describe('Getrennte Benutzer pro Bot', async () => {
  const { accountOf, syncScript, PREPARE_SCRIPT } = await import('../src/isolation.js')
  const { codexMcpToml } = await import('../src/providers/mcp.js')
  const { containerExecutor } = await import('../src/computer.js')

  it('jeder Bildschirm-Slot hat seinen eigenen Benutzer und ein Home im Profil', () => {
    assert.deepEqual(accountOf('abc', 7), { uid: 10007, user: 'bot7', home: '/home/node/profiles/abc/home' })
  })

  it('Anmeldedaten: neueste gewinnt, Zurückschreiben nur für Anmeldedateien', () => {
    const into = syncScript('in')
    assert.match(into, /newer "\/auth\/claude\/\.credentials\.json" "\$H\/\.claude\/\.credentials\.json"/)
    assert.match(into, /once "\/auth\/claude\/\.claude\.json"/)
    const back = syncScript('out')
    assert.match(back, /newer "\$H\/\.codex\/auth\.json" "\/auth\/codex\/auth\.json" node:node/)
    assert.doesNotMatch(back, /\.claude\.json"/)
  })

  it('ohne ACLs (z. B. Windows-Ordner) wird nichts verändert, bevor es abbricht', () => {
    const probe = PREPARE_SCRIPT.indexOf('setfacl -m u:1000:rwx "$W" 2>/dev/null || exit 3')
    assert.ok(probe > 0 && probe < PREPARE_SCRIPT.indexOf('chown'))
  })

  it('Codex bekommt die Apps als config.toml statt in der Befehlszeile', () => {
    const t = codexMcpToml({
      notion: { type: 'http', url: 'https://n/mcp', headers: { Authorization: 'Bearer x' } },
      google: { type: 'stdio', command: 'node', args: ['-e', 'a"b'], env: { T: '1' } },
    })
    assert.equal(t, '[mcp_servers."notion"]\nurl = "https://n/mcp"\nhttp_headers = { "Authorization" = "Bearer x" }\n\n[mcp_servers."google"]\ncommand = "node"\nargs = ["-e", "a\\"b"]\nenv = { "T" = "1" }\n')
  })

  it('der Arbeitsrechner kennt Home und Trennung des Bots', () => {
    const plain = containerExecutor('b1')
    assert.equal(plain.isolated, false)
    assert.equal(plain.home, '/home/node')
    const own = containerExecutor('b1', ':11', 1, accountOf('b1', 1))
    assert.equal(own.isolated, true)
    assert.equal(own.home, '/home/node/profiles/b1/home')
  })
})

describe('Durchgehende Gespräche', async () => {
  const { db } = await import('../src/db.js')
  const sessions = await import('../src/sessions.js')
  const { buildFollowUp, buildPrompt, promptHeader } = await import('../src/prompt.js')
  db.prepare("INSERT INTO bots (id, name, provider, created_at) VALUES ('s-bot', 'Sina', 'codex', 0), ('s-other', 'Olaf', 'codex', 0)").run()
  db.prepare("INSERT INTO chats (id, kind, title, created_at) VALUES ('s-chat', 'group', 'Team', 0)").run()
  const msg = (id: string, author: string, botId: string | null, content: string) =>
    db.prepare('INSERT INTO messages (id, chat_id, author, bot_id, content, created_at) VALUES (?,?,?,?,?,?)').run(id, 's-chat', author, botId, content, Date.now())
  const bot = db.prepare("SELECT * FROM bots WHERE id = 's-bot'").get() as any
  const base = { bot_id: 's-bot', chat_id: 's-chat', provider: 'codex', model: '', session_id: 'sess-1', header_hash: 'h1', memory_hash: 'm', cursor: 0, turns: 3 }

  it('setzt nur fort, wenn Anbieter, Modell und fester Prompt gleich sind und es nicht zu lang oder zu alt ist', () => {
    const want = { provider: 'codex', model: '', headerHash: 'h1' }
    sessions.saveSession(base, 1000)
    assert.equal(sessions.usableSession('s-bot', 's-chat', want, 2000)?.session_id, 'sess-1')
    assert.equal(sessions.usableSession('s-bot', 's-chat', { ...want, model: 'gpt-x' }, 2000), null)
    assert.equal(sessions.usableSession('s-bot', 's-chat', { ...want, headerHash: 'h2' }, 2000), null)
    assert.equal(sessions.usableSession('s-bot', 's-chat', want, 1000 + sessions.SESSION_IDLE_MS + 1), null)
    sessions.saveSession({ ...base, turns: sessions.MAX_SESSION_TURNS }, 1000)
    assert.equal(sessions.usableSession('s-bot', 's-chat', want, 2000), null)
    sessions.dropSession('s-bot', 's-chat')
    assert.equal(sessions.usableSession('s-bot', 's-chat', want, 2000), null)
  })

  it('neu sind nur Nachrichten nach dem Stand, ohne die eigenen Antworten', () => {
    msg('a', 'user', null, 'Hallo')
    const cursor = sessions.latestMessage('s-chat')
    msg('b', 'bot', 's-bot', 'Eigene Antwort')
    msg('c', 'bot', 's-other', 'Olaf sagt was')
    msg('d', 'user', null, 'Und jetzt?')
    assert.deepEqual(sessions.newMessages('s-chat', 's-bot', cursor).map((m) => m.id), ['c', 'd'])
  })

  it('die Fortsetzung enthält nur das Neue, Uhrzeit und Gedächtnis nur bei Änderung', () => {
    const botNames = new Map([['s-bot', 'Sina'], ['s-other', 'Olaf']])
    const messages = sessions.newMessages('s-chat', 's-bot', 0)
    const text = buildFollowUp({ bot, botNames, userName: 'Jonas', messages, memoryChanged: false })
    assert.match(text, /^# Neu seit deiner letzten Antwort\n\[Jonas\]: Hallo\n\n\[Olaf\]: Olaf sagt was\n\n\[Jonas\]: Und jetzt\?/)
    assert.match(text, /Jetzt ist .*\n\nAntworte jetzt als Sina\./)
    assert.doesNotMatch(text, /So arbeitest du|Gedächtnis/)
    assert.match(buildFollowUp({ bot, botNames, userName: 'Jonas', messages: [], memoryChanged: true }), /^# Was alle Teammates über Jonas wissen\n\(noch leer\)\n\n# Dein Gedächtnis\n\(noch leer\)\n\n\(Das Gedächtnis wurde geändert, es gilt ab jetzt\.\)\n\n# Neu seit deiner letzten Antwort\n\(keine neuen Nachrichten/)
  })

  it('der feste Teil ändert sich nicht mit Uhrzeit, Gedächtnis oder Gespräch', () => {
    const opts = { bot, others: [], team: [], history: [], botNames: new Map(), userName: 'Jonas', sandboxed: true, cwd: '/w', apps: [] as string[] }
    const header = promptHeader(opts)
    assert.doesNotMatch(header, /Jetzt ist|# Dein Gedächtnis|Bisheriges Gespräch/)
    assert.equal(sessions.hash(header), sessions.hash(promptHeader({ ...opts })))
    assert.notEqual(sessions.hash(header), sessions.hash(promptHeader({ ...opts, apps: ['Gmail'] })))
    const full = buildPrompt(opts)
    assert.ok(full.indexOf('# Dein Gedächtnis') < full.indexOf('# So arbeitest du'))
    assert.ok(full.indexOf('# Bisheriges Gespräch') < full.indexOf('Jetzt ist'))
  })

  it('wie bei Grok Bot: kurze Ankündigung, Mails als Entwurf, Teammates in der Gruppe per @Name', () => {
    const opts = { bot, others: [], team: [], history: [], botNames: new Map(), userName: 'Jonas', sandboxed: true, cwd: '/w', apps: [] as string[] }
    assert.match(promptHeader(opts), /beginne mit genau einem kurzen Satz/)
    assert.match(promptHeader(opts), /kein Postfach verbunden.*„Text hier im Chat“, „Gmail verbinden“ und „Lieber nicht“/)
    const gmail = promptHeader({ ...opts, apps: ['Gmail'] })
    assert.match(gmail, /Mails schreibst du als Entwurf \(gmail_entwurf\)/)
    assert.doesNotMatch(gmail, /kein Postfach verbunden/)
    const other = db.prepare("SELECT * FROM bots WHERE id = 's-other'").get() as any
    assert.match(promptHeader({ ...opts, others: [other] }), /der hier im Chat ist, sprich ihn mit @Name an/)
    assert.doesNotMatch(promptHeader({ ...opts, others: [other], sandboxed: false }), /der hier im Chat ist/)
  })
})

describe('Ereignis-Routinen und Hauptbot', async () => {
  const { validateSchedule, nextRun, describeSchedule, scheduleFromAttrs, isEventSchedule } = await import('../src/schedule.js')
  const { NOTHING } = await import('../src/runs.js')
  const { isNothing } = await import('../src/nothing.js')

  it('einmalige Routinen laufen genau einmal zur angegebenen Ortszeit', () => {
    const s = validateSchedule({ type: 'once', at: '2026-10-09 09:00' })
    assert.deepEqual(s, { type: 'once', at: '2026-10-09T09:00' })
    assert.equal(nextRun(s, new Date(2026, 9, 8, 12)), new Date(2026, 9, 9, 9).getTime())
    assert.equal(nextRun(s, new Date(2026, 9, 9, 10)), null)
    assert.match(describeSchedule(s), /^Einmalig am Fr\., 9\.10\. um 09:00$/)
    assert.throws(() => validateSchedule({ type: 'once', at: 'morgen' }), /Datum und Uhrzeit/)
  })

  it('Ereignisse haben keinen Uhrzeit-Termin', () => {
    for (const s of [{ type: 'mail', query: 'from:anna' }, { type: 'calendar', minutesBefore: 30 }, { type: 'webhook' }]) {
      const v = validateSchedule(s)
      assert.equal(isEventSchedule(v), true)
      assert.equal(nextRun(v), null)
    }
    assert.equal(describeSchedule(validateSchedule({ type: 'mail', query: '' })), 'Bei jeder neuen Mail')
    assert.equal(describeSchedule(validateSchedule({ type: 'calendar', minutesBefore: 15 })), '15 Minuten vor jedem Termin')
    assert.throws(() => validateSchedule({ type: 'calendar', minutesBefore: -5 }), /Vorlauf/)
  })

  it('Bots legen einmalige und Ereignis-Routinen per Werkzeug an', () => {
    assert.deepEqual(scheduleFromAttrs({ once: '2026-10-09T09:00' }), { type: 'once', at: '2026-10-09T09:00' })
    assert.deepEqual(scheduleFromAttrs({ on: 'mail', query: 'from:vermieter' }), { type: 'mail', query: 'from:vermieter' })
    assert.deepEqual(scheduleFromAttrs({ on: 'termin' }), { type: 'calendar', minutesBefore: 30 })
    assert.deepEqual(scheduleFromAttrs({ on: 'link' }), { type: 'webhook' })
  })

  it('„nichts“ beim Rundgang wird erkannt, echte Antworten nicht', () => {
    for (const t of ['[nichts]', 'nichts', ' [Nichts]. ', '[ nichts ]']) assert.match(t, NOTHING)
    for (const t of ['Nichts Neues, aber: dein Vermieter hat geschrieben', 'Es gibt nichts zu tun außer …', 'nichts!?']) assert.doesNotMatch(t, NOTHING)
    for (const t of ['[nichts]', 'Nichts!', '[NICHTS] – keine neuen Mails', 'Keine neuen Mails. [nichts]']) assert.ok(isNothing(t), t)
    for (const t of ['Nichts Neues, aber: dein Vermieter hat geschrieben', 'Die Liste [nichts] ist leer, aber hier ist Post', '']) assert.ok(!isNothing(t), t)
  })
})

describe('Rückfragen und Reaktionen', async () => {
  const { db } = await import('../src/db.js')
  const { makeQuestion, answerQuestion, toggleReaction } = await import('../src/questions.js')
  db.prepare("INSERT INTO bots (id, name, provider, created_at) VALUES ('q-bot', 'Quinn', 'codex', 0)").run()
  db.prepare("INSERT INTO chats (id, kind, title, created_at) VALUES ('q-chat', 'dm', 'Quinn', 0)").run()
  const ask = (id: string, q: object) =>
    db.prepare("INSERT INTO messages (id, chat_id, author, bot_id, content, question, created_at) VALUES (?, 'q-chat', 'bot', 'q-bot', '', ?, 0)").run(id, JSON.stringify(q))

  it('baut aus dem Werkzeugaufruf eine saubere Frage', () => {
    assert.deepEqual(makeQuestion({ frage: ' Was kochen? ', optionen: ['Pasta', 'Curry', 'Pasta', ''] }), { text: 'Was kochen?', options: ['Pasta', 'Curry'], multiple: false, custom: true, status: 'open' })
    assert.deepEqual(makeQuestion({ frage: 'Zutaten?', optionen: '["Reis","Spinat"]', mehrfach: 'true' })?.options, ['Reis', 'Spinat'])
    assert.equal(makeQuestion({ frage: '', optionen: ['a'] }), null)
    assert.equal(makeQuestion({ frage: 'x', optionen: [] }), null)
  })

  it('nimmt nur passende Antworten an, genau einmal', () => {
    ask('q1', makeQuestion({ frage: 'Was kochen?', optionen: ['Pasta', 'Curry'] })!)
    assert.throws(() => answerQuestion('q1', { answers: ['Pizza'] }), /Antwort wählen/)
    assert.throws(() => answerQuestion('q1', { answers: ['Pasta', 'Curry'] }), /nur eine/)
    assert.deepEqual(answerQuestion('q1', { answers: ['Curry'] }).answers, ['Curry'])
    assert.throws(() => answerQuestion('q1', { answers: ['Pasta'] }), /schon beantwortet/)
    ask('q2', makeQuestion({ frage: 'Zutaten?', optionen: ['Reis', 'Spinat'], mehrfach: true })!)
    assert.deepEqual(answerQuestion('q2', { answers: ['Reis', 'Spinat'], custom: 'Ingwer' }).answers, ['Reis', 'Spinat', 'Ingwer'])
    ask('q3', makeQuestion({ frage: 'Ok?', optionen: ['Ja'] })!)
    assert.equal(answerQuestion('q3', { dismiss: true }).status, 'dismissed')
  })

  it('Reaktionen an- und ausschalten, nur bekannte Emojis', () => {
    assert.deepEqual(toggleReaction('q1', '👍'), ['👍'])
    assert.deepEqual(toggleReaction('q1', '❤️'), ['👍', '❤️'])
    assert.deepEqual(toggleReaction('q1', '👍'), ['❤️'])
    assert.throws(() => toggleReaction('q1', '<script>'), /Unbekannte Reaktion/)
  })
})

describe('Sicheres Formular (Anmeldung im Browser eines Bots)', async () => {
  const { db } = await import('../src/db.js')
  const { closeOpenLogins, fillLogin, makeLogin, parseLogin, setLoginStatus } = await import('../src/logins.js')
  db.prepare("INSERT INTO bots (id, name, provider, created_at) VALUES ('l-bot', 'Mila', 'codex', 0)").run()
  db.prepare("INSERT INTO chats (id, kind, title, created_at) VALUES ('l-chat', 'dm', 'Mila', 0)").run()
  const card = (id: string, status: string) =>
    db.prepare("INSERT INTO messages (id, chat_id, author, bot_id, content, login, created_at) VALUES (?, 'l-chat', 'bot', 'l-bot', '', ?, 0)").run(id, JSON.stringify({ service: 'About You', host: 'en.aboutyou.de', status }))
  const statusOf = (id: string) => parseLogin(db.prepare('SELECT login FROM messages WHERE id = ?').get(id) as { login: string })?.status

  it('braucht den Namen der Seite', () => {
    assert.deepEqual(makeLogin({ dienst: '  About You ' }), { service: 'About You', mode: 'form' })
    assert.equal(makeLogin({ dienst: '' }), null)
    assert.equal(makeLogin({}), null)
  })

  it('eine neue Anfrage schließt ältere offene Karten im selben Chat', () => {
    card('l1', 'open')
    card('l2', 'done')
    closeOpenLogins('l-chat')
    assert.equal(statusOf('l1'), 'dismissed')
    assert.equal(statusOf('l2'), 'done')
    setLoginStatus('l1', 'done')
    assert.equal(statusOf('l1'), 'done')
  })

  it('leere oder unpassende Eingaben gehen gar nicht erst zum Browser', async () => {
    await assert.rejects(fillLogin('l-bot', 'en.aboutyou.de', {}), /fülle die Felder/)
    await assert.rejects(fillLogin('l-bot', 'en.aboutyou.de', { 'x"]': 'a', '0': '' }), /fülle die Felder/)
  })
})

describe('Updates der KI-Programme', async () => {
  const { newerClaudeModels } = await import('../src/updates.js')

  it('findet nur Modelle, die neuer sind als die bekannten ihrer Familie', () => {
    const known = ['claude-sonnet-5-5', 'claude-opus-5-5', 'claude-haiku-4-5', 'claude-fable-5-1']
    const inCli = ['claude-opus-4-8', 'claude-opus-5-5', 'claude-opus-5-6', 'claude-sonnet-6-0', 'claude-haiku-4-5', 'claude-haiku-3-5', 'claude-mythos-1-0', 'claude-opus-5-6']
    assert.deepEqual(newerClaudeModels(inCli, known), ['claude-opus-5-6', 'claude-sonnet-6-0'])
    assert.deepEqual(newerClaudeModels(['claude-opus-5-10'], known), ['claude-opus-5-10'])
    assert.deepEqual(newerClaudeModels(['claude-opus-4-20250514', 'claude-sonnet-4-20250514'], known), [])
    assert.deepEqual(newerClaudeModels(inCli, [...known, 'claude-opus-5-6', 'claude-sonnet-6-0']), [])
  })
})

describe('Bots ändern ihre eigenen Routinen', async () => {
  const { db } = await import('../src/db.js')
  const { applyRoutineEdit, createRoutine, routinesOf } = await import('../src/routines.js')
  const { applyToolCalls, toolSpecs } = await import('../src/tools.js')
  const { extractMarkers } = await import('../src/memory.js')
  db.prepare("INSERT INTO bots (id, name, provider, created_at) VALUES ('r-bot', 'Günther', 'codex', 0), ('r-other', 'Achim', 'codex', 0)").run()
  createRoutine('r-bot', 'Codex und Claude aktuell halten', 'Versionen prüfen', { type: 'daily', time: '06:00', days: [] })
  createRoutine('r-other', 'Backup prüfen', 'Backup ansehen', { type: 'daily', time: '07:00', days: [] })
  const mine = () => routinesOf('r-bot')[0]

  it('das Werkzeug gibt es nur mit eigenen Routinen, und nur deren Namen sind erlaubt', () => {
    assert.ok(!toolSpecs([]).some((t) => t.name === 'routine_aendern'))
    const spec = toolSpecs([], { routines: ['Codex und Claude aktuell halten'] }).find((t) => t.name === 'routine_aendern')!
    assert.deepEqual((spec.inputSchema.properties.name as { enum: string[] }).enum, ['Codex und Claude aktuell halten'])
  })

  it('pausieren, fortsetzen, Zeit und Aufgabe ändern, löschen', () => {
    assert.match(applyRoutineEdit('r-bot', { name: 'codex und claude aktuell halten', action: 'pausieren', attrs: {} }), /pausiert/)
    assert.equal(mine().enabled, 0)
    applyRoutineEdit('r-bot', { name: 'Codex und Claude aktuell halten', action: 'fortsetzen', attrs: {} })
    assert.equal(mine().enabled, 1)
    assert.match(applyRoutineEdit('r-bot', { name: 'Codex und Claude aktuell halten', action: 'aendern', attrs: { at: '08:30', days: 'werktags' }, prompt: 'Nur berichten' }), /geändert/)
    assert.deepEqual(JSON.parse(mine().schedule), { type: 'daily', time: '08:30', days: [1, 2, 3, 4, 5] })
    assert.equal(mine().prompt, 'Nur berichten')
    assert.throws(() => applyRoutineEdit('r-bot', { name: 'Codex und Claude aktuell halten', action: 'aendern', attrs: {} }), /Es fehlt/)
    applyRoutineEdit('r-bot', { name: 'Codex und Claude aktuell halten', action: 'loeschen', attrs: {} })
    assert.equal(routinesOf('r-bot').length, 0)
  })

  it('Routinen anderer Bots bleiben unangetastet', () => {
    assert.throws(() => applyRoutineEdit('r-bot', { name: 'Backup prüfen', action: 'loeschen', attrs: {} }), /keine Routine/)
    assert.equal(routinesOf('r-other').length, 1)
  })

  it('Werkzeugaufruf wird zur Änderung (Tage nur zusammen mit Uhrzeit)', () => {
    const actions = applyToolCalls(
      [
        { id: '1', server: 'mybot', tool: 'routine_aendern', args: { name: 'X', aktion: 'aendern', uhrzeit: '09:00', tage: 'mo' } },
        { id: '2', server: 'mybot', tool: 'routine_aendern', args: { name: 'X', aktion: 'aendern', tage: 'mo' } },
        { id: '3', server: 'mybot', tool: 'routine_aendern', args: { name: 'X', aktion: 'kaputt' } },
      ],
      extractMarkers(''),
    )
    assert.deepEqual(actions.routineEdits.map((e) => e.attrs), [{ at: '09:00', days: 'mo' }, {}])
  })
})

describe('Private Skills', async () => {
  const { spawn } = await import('node:child_process')
  const { createSkill, deleteSkill, parseSkillCall, saveSkillFromBot, skillInstruction, slugify, updateSkill, listSkills } = await import('../src/skills.js')
  const { applyToolCalls, toolServer, toolSpecs } = await import('../src/tools.js')
  const { extractMarkers } = await import('../src/memory.js')

  it('Kurznamen für /… aus dem Namen', () => {
    assert.equal(slugify('Chrome-Suche bereitmachen'), 'chrome-suche-bereitmachen')
    assert.equal(slugify('Wöchentlicher Überblick: Süßes & Co.'), 'woechentlicher-ueberblick-suesses-co')
  })

  it('anlegen, doppelte und reservierte Namen ablehnen, ändern, löschen', () => {
    const s = createSkill({ name: 'Wochenbericht', description: 'Freitags', instructions: '1. Mails lesen\n2. Zusammenfassen' })
    assert.equal(s.slug, 'wochenbericht')
    assert.throws(() => createSkill({ name: 'wochenbericht', instructions: 'x' }), /schon einen Skill/)
    assert.throws(() => createSkill({ name: 'Model', instructions: 'x' }), /vergeben/)
    assert.throws(() => createSkill({ name: 'Leer', instructions: '  ' }), /Anweisungen fehlen/)
    assert.equal(updateSkill(s.id, { name: 'Wochenbericht Pro' })!.slug, 'wochenbericht-pro')
    deleteSkill(s.id)
    assert.equal(listSkills().length, 0)
  })

  it('/skill im Chat wird erkannt, mit dem Rest als Angaben', () => {
    createSkill({ name: 'Wochenbericht', instructions: '1. Mails lesen' })
    const call = parseSkillCall('/wochenbericht für Projekt X')!
    assert.equal(call.skill.name, 'Wochenbericht')
    assert.equal(call.rest, 'für Projekt X')
    assert.equal(parseSkillCall('/gibtsnicht'), null)
    assert.equal(parseSkillCall('Bitte /wochenbericht'), null)
    const text = skillInstruction(call.skill, call.rest, 'Jonas')
    assert.match(text, /Skill „Wochenbericht“/)
    assert.match(text, /1\. Mails lesen/)
    assert.match(text, /für Projekt X/)
  })

  it('Bots speichern Skills: gleicher Name überarbeitet statt doppelt', () => {
    const first = saveSkillFromBot('b1', { name: 'Wochenbericht', description: 'neu', instructions: '1. Neu' })
    assert.equal(first.created, false)
    assert.equal(first.skill.instructions, '1. Neu')
    assert.equal(saveSkillFromBot('b1', { name: 'Einkauf', description: '', instructions: 'Liste' }).created, true)
    const actions = applyToolCalls([{ id: '1', server: 'mybot', tool: 'skill_speichern', args: { name: 'X', beschreibung: 'y', anweisungen: ' z ' } }], extractMarkers(''))
    assert.deepEqual(actions.skills, [{ name: 'X', description: 'y', instructions: 'z' }])
  })

  it('skill_verwenden liefert die Anweisungen des gewählten Skills', async () => {
    assert.ok(!toolSpecs([]).some((t) => t.name === 'skill_verwenden'))
    const server = toolServer([], { skills: { wochenbericht: '1. Mails lesen' } })
    if (server.type !== 'stdio') throw new Error('stdio erwartet')
    const child = spawn(process.execPath, server.args, { env: { ...process.env, ...server.env } })
    let out = ''
    child.stdout.on('data', (d) => (out += d))
    const call = (id: number, name: string) => ({ jsonrpc: '2.0', id, method: 'tools/call', params: { name: 'skill_verwenden', arguments: { name } } })
    child.stdin.write(JSON.stringify(call(1, 'wochenbericht')) + '\n' + JSON.stringify(call(2, 'gibtsnicht')) + '\n')
    child.stdin.end()
    await new Promise((resolve) => child.on('close', resolve))
    const [ok, bad] = out.trim().split('\n').map((l) => JSON.parse(l))
    assert.equal(ok.result.content[0].text, '1. Mails lesen')
    assert.equal(bad.result.isError, true)
  })
})

describe('Aufgabe beibringen', async () => {
  const { describeDemo, demoInstruction } = await import('../src/demo.js')
  const events = [
    { t: 0, type: 'page' as const, url: 'https://example.com/', title: 'Start', shot: 'schritt-01.jpg' },
    { t: 3000, type: 'click' as const, tag: 'a', text: 'Anmelden', href: 'https://example.com/login', shot: 'schritt-02.jpg' },
    { t: 7000, type: 'input' as const, field: 'Benutzer', value: 'tomsmith' },
    { t: 9000, type: 'key' as const, key: 'Enter', field: 'Passwort', value: '(Passwort, nicht aufgezeichnet)' },
    { t: 9200, type: 'click' as const, tag: 'button', text: 'Login' },
    { t: 9300, type: 'input' as const, field: 'Passwort', value: '(Passwort, nicht aufgezeichnet)' },
    { t: 75000, type: 'page' as const, url: 'Endstand', shot: 'schritt-03.jpg' },
  ]

  it('macht aus den Ereignissen einen lesbaren Ablauf, ohne doppelte Schritte', () => {
    const text = describeDemo(events)
    assert.match(text, /1\. \(0:00\) Seite geladen: „Start“ \(https:\/\/example\.com\/\) \[Foto: schritt-01\.jpg\]/)
    assert.match(text, /2\. \(0:03\) Klick auf Link „Anmelden“ → https:\/\/example\.com\/login/)
    assert.match(text, /3\. \(0:07\) Eingabe in „Benutzer“: „tomsmith“/)
    assert.match(text, /4\. \(0:09\) Enter gedrückt im Feld „Passwort“/)
    // Klick auf den Absenden-Knopf direkt nach Enter fällt weg, ebenso die Eingabe, die Enter schon enthält
    assert.doesNotMatch(text, /Klick auf Knopf „Login“/)
    assert.match(text, /5\. \(1:15\) Endstand der Aufnahme/)
    assert.equal(text.split('\n').length, 5)
  })

  it('der Lernauftrag verlangt einen Skill nur aus echten Schritten', () => {
    const text = demoInstruction({ dir: 'Aufnahmen/2026-10-09_11-30-00', events, durationMs: 75000 }, 'Jonas')
    assert.match(text, /Aufnahme von Jonas \(1:15 Minuten\)/)
    assert.match(text, /Aufnahmen\/2026-10-09_11-30-00\//)
    assert.match(text, /skill_speichern/)
    assert.match(text, /Nimm nur Schritte auf, die in der Aufnahme vorkommen/)
  })
})

describe('Globale Suche', async () => {
  const { db } = await import('../src/db.js')
  const { search, snippet } = await import('../src/search.js')
  const { createRoutine } = await import('../src/routines.js')
  db.prepare("INSERT INTO bots (id, name, provider, created_at) VALUES ('g-bot', 'Sofia', 'codex', 0)").run()
  db.prepare("INSERT INTO chats (id, kind, title, created_at) VALUES ('g-chat', 'dm', 'Sofia', 0)").run()
  const msg = (id: string, content: string, extra: { attachments?: string; source?: string } = {}) =>
    db.prepare("INSERT INTO messages (id, chat_id, author, bot_id, content, attachments, source, created_at) VALUES (?, 'g-chat', 'bot', 'g-bot', ?, ?, ?, ?)").run(id, content, extra.attachments ?? null, extra.source ?? null, Date.now())
  msg('g1', 'Der Zahnarzttermin ist am Dienstag um 9 Uhr, bitte Versichertenkarte mitnehmen.')
  msg('g2', 'Hier die Rechnung', { attachments: JSON.stringify([{ id: 'f1', name: 'Rechnung-Zahnarzt.pdf', saved: 'x', size: 1200, mime: 'application/pdf' }]) })
  msg('g3', '100% sicher', { source: 'answer:x' })
  createRoutine('g-bot', 'Zahnpflege erinnern', 'Erinnere Jonas abends', { type: 'daily', time: '21:00', days: [] })

  it('findet Nachrichten, Dateien und Routinen zu einem Wort', () => {
    const r = search('zahnarzt')
    assert.equal(r.messages[0].id, 'g1')
    assert.match(r.messages[0].text, /Zahnarzttermin/)
    assert.deepEqual(r.files.map((f) => f.name), ['Rechnung-Zahnarzt.pdf'])
    assert.equal(search('zahnpflege').routines[0].name, 'Zahnpflege erinnern')
    assert.match(search('zahnpflege').routines[0].scheduleText, /21:00/)
  })

  it('kurze Suchbegriffe und Platzhalterzeichen', () => {
    assert.equal(search('z').messages.length, 0)
    // % ist kein Platzhalter, und versteckte Antworten auf Rückfragen tauchen nicht auf
    assert.equal(search('0%').messages.length, 0)
    assert.equal(search('_').messages.length, 0)
  })

  it('Ausschnitt um die Fundstelle', () => {
    const long = 'a '.repeat(100) + 'Treffer' + ' b'.repeat(100)
    const s = snippet(long, 'treffer', 40)
    assert.match(s, /^….*Treffer.*…$/)
    assert.ok(s.length <= 42)
    assert.equal(snippet('Noch **3 Tickets** offen: [TK-3](https://notion.so/x)', 'tickets'), 'Noch 3 Tickets offen: TK-3')
  })
})
