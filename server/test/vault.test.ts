// Tests für den Tresor: verschlüsselt speichern, passende Logins finden, Felder zuordnen, CSV-Import, Prompt ohne Passwörter.
import { mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
const dir = mkdtempSync(join(tmpdir(), 'mybot-vault-test-'))
process.env.MYBOT_DATA_DIR = dir

import { strict as assert } from 'node:assert'
import { describe, it } from 'node:test'

const v = await import('../src/vault.js')

describe('Tresor', () => {
  it('speichert verschlüsselt und gibt Passwörter nicht heraus', () => {
    const e = v.saveVaultEntry({ kind: 'login', title: 'About You', host: 'https://www.AboutYou.de/login', username: 'jonas@example.com', password: 'geheim123', hint: 'privat' })
    assert.equal((e as any).host, 'aboutyou.de')
    assert.equal((e as any).password, undefined)
    assert.equal((e as any).hasPassword, true)
    assert.ok(!readFileSync(join(dir, 'vault.bin')).toString('latin1').includes('geheim123'))
    v.resetVaultCache()
    assert.equal(v.loginsFor('login.aboutyou.de')[0].password, 'geheim123')
    // Ändern ohne Passwort lässt das alte stehen
    v.saveVaultEntry({ hint: 'für Privates' }, e.id)
    assert.equal(v.vaultLogin(e.id)?.password, 'geheim123')
    assert.equal(v.loginsFor('evil-aboutyou.de').length, 0)
    assert.throws(() => v.saveVaultEntry({ kind: 'login', host: 'x.de' }), /Passwort/)
  })

  it('ordnet Benutzer und Passwort den Feldern zu, offene Pflichtfelder verhindern das Eintragen', () => {
    const entry = v.loginsFor('aboutyou.de')[0]
    const fields = [
      { id: '0', label: 'E-Mail', type: 'email' as const, required: true },
      { id: '1', label: 'Passwort', type: 'password' as const, required: true },
    ]
    assert.deepEqual(v.valuesFor(entry, fields), { '0': 'jonas@example.com', '1': 'geheim123' })
    assert.equal(v.valuesFor(entry, [{ id: '0', label: 'Code', type: 'text', required: true, autocomplete: 'one-time-code' }]), null)
  })

  it('importiert eine Passwort-Liste aus Chrome und aktualisiert Vorhandenes', () => {
    const csv = 'name,url,username,password,note\nAbout You,https://www.aboutyou.de/,jonas@example.com,neu456,\n"Bank, privat",https://bank.de,"jonas","p""w","Hinweis"\nleer,,x,y,\n'
    assert.deepEqual(v.importCsv(csv), { added: 1, updated: 1, skipped: 1 })
    assert.equal(v.loginsFor('aboutyou.de')[0].password, 'neu456')
    const bank = v.loginsFor('bank.de')[0]
    assert.equal(bank.title, 'Bank, privat')
    assert.equal(bank.password, 'p"w')
    assert.throws(() => v.importCsv('a,b\n1,2'), /Spalten/)
  })

  it('der Prompt nennt Logins ohne Passwort und Daten für Formulare', () => {
    v.saveVaultEntry({ kind: 'data', title: 'Adresse', text: 'Musterstraße 1\n88471 Laupheim', hint: 'Lieferadresse' })
    const prompt = v.vaultPromptSection('Jonas')
    assert.match(prompt, /About You \(aboutyou\.de\), Benutzer jonas@example\.com/)
    assert.match(prompt, /Musterstraße 1/)
    assert.doesNotMatch(prompt, /neu456|p"w/)
    assert.doesNotMatch(v.vaultPromptSection('Jonas', false), /aboutyou/)
  })
})
