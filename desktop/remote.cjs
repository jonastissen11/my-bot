// Fernzugriff: Die Desktop-App kann statt eines eigenen Servers einen entfernten My-Bot-Server (z. B. den Heimserver) anzeigen.
// Die Adresse kommt aus MYBOT_REMOTE_URL, aus --server=<Adresse> oder aus remote.json im Datenordner der App.
const fs = require('node:fs')
const path = require('node:path')

const PRIVATE_HOST = /^(localhost|127\.\d+\.\d+\.\d+|\[::1\]|10\.\d+\.\d+\.\d+|192\.168\.\d+\.\d+|172\.(1[6-9]|2\d|3[01])\.\d+\.\d+|100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\.\d+\.\d+|[^.]+\.local)$/i

/**
 * Macht aus einer Eingabe die Adresse des Servers (nur Ursprung, ohne Pfad) oder null.
 * https geht überall; unverschlüsseltes http nur im lokalen Netz, damit das Sitzungs-Cookie nie offen durchs Internet läuft.
 */
function normalizeServerUrl(input) {
  const text = String(input ?? '').trim()
  if (!text) return null
  let url
  try {
    url = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(text) ? text : `https://${text}`)
  } catch {
    return null
  }
  if (url.protocol === 'https:') return url.origin
  if (url.protocol === 'http:' && PRIVATE_HOST.test(url.hostname)) return url.origin
  return null
}

const configFile = (userDataDir) => path.join(userDataDir, 'remote.json')

function loadRemoteUrl({ userDataDir, env = process.env, argv = process.argv }) {
  const arg = argv.find((a) => a.startsWith('--server='))
  const fromEnvOrArg = normalizeServerUrl(env.MYBOT_REMOTE_URL || (arg ? arg.slice('--server='.length) : ''))
  if (fromEnvOrArg) return fromEnvOrArg
  try {
    return normalizeServerUrl(JSON.parse(fs.readFileSync(configFile(userDataDir), 'utf8')).url)
  } catch {
    return null
  }
}

function saveRemoteUrl(userDataDir, url) {
  if (url) fs.writeFileSync(configFile(userDataDir), JSON.stringify({ url }))
  else fs.rmSync(configFile(userDataDir), { force: true })
}

module.exports = { normalizeServerUrl, loadRemoteUrl, saveRemoteUrl }
