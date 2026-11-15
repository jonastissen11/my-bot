#!/usr/bin/env node
// Klick-Tests der Oberfläche: startet den Server mit leerem Datenordner und einer Test-KI (scripts/ui-test/bin/claude),
// öffnet die App in einem echten Browser (Playwright, Chromium) und klickt die wichtigsten Wege durch:
// Nachricht senden, Freigabe-Karte genehmigen, Routine anlegen lassen und im Wochenplan finden, Einstellungen öffnen.
// Aufruf: npm run build && npm run test:ui   (Browser einmalig: npx playwright install chromium)
// PW_CHROMIUM=/pfad/zu/chromium nimmt einen schon installierten Browser.
import { spawn } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { delimiter, dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const data = mkdtempSync(join(tmpdir(), 'mybot-ui-test-'))
const PORT = Number(process.env.UI_TEST_PORT || 3399)
const base = `http://127.0.0.1:${PORT}`

const server = spawn('npm', ['start', '-w', 'server'], {
  cwd: root,
  env: { ...process.env, PORT: String(PORT), MYBOT_DATA_DIR: data, MYBOT_NO_CLEANUP: '1', PATH: `${join(root, 'scripts', 'ui-test', 'bin')}${delimiter}${process.env.PATH}` },
  stdio: ['ignore', 'pipe', 'pipe'],
  // eigene Prozessgruppe, damit am Ende auch der eigentliche Server (Kindprozess von npm) beendet wird
  detached: process.platform !== 'win32',
})
const stopServer = () => {
  try {
    if (process.platform === 'win32') server.kill()
    else process.kill(-server.pid, 'SIGTERM')
  } catch {
    // schon beendet
  }
}
let log = ''
server.stdout.on('data', (d) => (log += d))
server.stderr.on('data', (d) => (log += d))

const results = []
let browser
let page
const step = async (name, fn) => {
  try {
    await fn()
    results.push(`ok   ${name}`)
  } catch (e) {
    results.push(`FEHLER ${name}: ${e.message.split('\n')[0]}`)
    if (process.env.UI_TEST_SHOT) await page?.screenshot({ path: process.env.UI_TEST_SHOT }).catch(() => {})
    throw e
  }
}

try {
  // Warten, bis der Server antwortet
  for (let i = 0; ; i++) {
    const ok = await fetch(`${base}/api/session`).then(() => true, () => false)
    if (ok) break
    if (i > 60) throw new Error(`Server startet nicht:\n${log.slice(-2000)}`)
    await new Promise((r) => setTimeout(r, 500))
  }
  const token = readFileSync(join(data, 'token'), 'utf8').trim()
  const api = (path, body) =>
    fetch(`${base}/api${path}`, { method: body ? 'POST' : 'GET', headers: { cookie: `mybot=${token}`, 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined }).then((r) => r.json())
  await api('/bots', { name: 'Peter', role: 'Assistent', provider: 'claude', model: 'claude-sonnet-5-5' })

  browser = await chromium.launch(process.env.PW_CHROMIUM ? { executablePath: process.env.PW_CHROMIUM } : {})
  const context = await browser.newContext({ viewport: { width: 1280, height: 860 } })
  await context.addCookies([{ name: 'mybot', value: token, domain: '127.0.0.1', path: '/' }])
  page = await context.newPage()
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  await page.goto(base)

  await step('App lädt und zeigt „Heute“', async () => {
    await page.getByRole('heading', { level: 1 }).waitFor({ timeout: 10_000 })
  })

  await step('Nachricht senden, Antwort erscheint', async () => {
    await page.getByText('Peter', { exact: true }).first().click()
    await page.locator('textarea').fill('Hallo Peter')
    await page.keyboard.press('Enter')
    await page.getByText('Hallo! Ich bin die Test-KI.').first().waitFor({ timeout: 20_000 })
  })

  await step('Freigabe-Karte genehmigen', async () => {
    await page.locator('textarea').fill('Frag mich um Erlaubnis')
    await page.keyboard.press('Enter')
    await page.getByText('Eine Testmail an Lisa senden').first().waitFor({ timeout: 20_000 })
    await page.getByRole('button', { name: 'Genehmigen' }).click()
    await page.getByText('Erledigt, danke für die Freigabe.').first().waitFor({ timeout: 20_000 })
  })

  await step('Routine anlegen lassen und im Wochenplan finden', async () => {
    await page.locator('textarea').fill('Sag mir jeden Morgen Hallo')
    await page.keyboard.press('Enter')
    await page.getByText('Mach ich jeden Morgen um 8.').first().waitFor({ timeout: 20_000 })
    await page.getByText('Routinen', { exact: true }).first().click()
    await page.getByText('Morgengruß').first().waitFor({ timeout: 10_000 })
  })

  await step('Einstellungen öffnen', async () => {
    await page.evaluate(() => window.dispatchEvent(new CustomEvent('mybot:settings')))
    await page.getByText('Angemeldete Geräte').first().waitFor({ timeout: 10_000 })
  })

  await step('Keine Skriptfehler auf der Seite', async () => {
    if (errors.length) throw new Error(errors.join(' | '))
  })
} catch {
  process.exitCode = 1
} finally {
  await browser?.close()
  stopServer()
  rmSync(data, { recursive: true, force: true })
  console.log(results.join('\n'))
  if (process.exitCode) console.log(`\nServer-Protokoll (Ende):\n${log.slice(-1500)}`)
}
