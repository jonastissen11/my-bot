// My Bot als Windows-App: startet den Server im Hintergrund, zeigt die Oberfläche in einem eigenen Fenster,
// bleibt im Infobereich aktiv (Bots arbeiten weiter) und meldet sich per Windows-Hinweis, wenn du gebraucht wirst.
const { app, BrowserWindow, Menu, Notification, Tray, dialog, ipcMain, nativeImage, net, session, shell, systemPreferences } = require('electron')
const { fork, spawn } = require('node:child_process')
const fs = require('node:fs')
const http = require('node:http')
const https = require('node:https')
const path = require('node:path')
const remote = require('./remote.cjs')
const { setupExtras } = require('./extras.cjs')
const device = require('./device.cjs')

if (!app.requestSingleInstanceLock()) {
  app.quit()
  process.exit(0)
}

app.setAppUserModelId('de.mybot.desktop') // nötig, damit Windows-Hinweise unter dem App-Namen erscheinen

const packaged = app.isPackaged
const isMac = process.platform === 'darwin'
const startHidden = process.argv.includes('--hidden')
const projectRoot = path.join(__dirname, '..')
const iconPath = path.join(__dirname, 'assets', 'icon.png')
const PREFERRED_PORT = Number(process.env.MYBOT_PORT || 3001)

const userData = app.getPath('userData')
const paths = {
  dataDir: process.env.MYBOT_DATA_DIR || (packaged ? path.join(userData, 'data') : path.join(projectRoot, 'data')),
  webDir: process.env.MYBOT_WEB_DIR || (packaged ? path.join(process.resourcesPath, 'web') : path.join(projectRoot, 'web', 'dist')),
  computerDir: process.env.MYBOT_COMPUTER_DIR || (packaged ? path.join(process.resourcesPath, 'computer') : path.join(projectRoot, 'computer')),
  serverFile: packaged ? path.join(process.resourcesPath, 'server', 'server.mjs') : path.join(__dirname, 'dist', 'server.mjs'),
  logDir: path.join(userData, 'logs'),
}

let win = null
let tray = null
let serverChild = null
let ownServer = false
let port = PREFERRED_PORT
let token = ''
let quitting = false
let crashCount = 0
let eventsRequest = null
let connectWin = null
let extras = null
// Entfernter Server (z. B. Heimserver): dann startet die App keinen eigenen Server und zeigt nur die Oberfläche dieses Servers.
const remoteUrl = remote.loadRemoteUrl({ userDataDir: userData })
const baseUrl = () => remoteUrl || `http://127.0.0.1:${port}`
// Auf dem Mac ist My Bot nur Client des Heimservers: kein eigener Server, kein Docker. Ohne Server-Adresse fragt die App danach.
const clientOnly = isMac
const needsServer = clientOnly && !remoteUrl

// ---------- kleine Helfer ----------

const readToken = () => {
  try {
    return fs.readFileSync(path.join(paths.dataDir, 'token'), 'utf8').trim()
  } catch {
    return ''
  }
}

function request(p, urlPath, { cookie, timeout = 2500 } = {}) {
  return new Promise((resolve, reject) => {
    const req = http.get({ host: '127.0.0.1', port: p, path: urlPath, headers: cookie ? { cookie } : {}, timeout }, (res) => {
      let body = ''
      res.setEncoding('utf8')
      res.on('data', (c) => (body += c))
      res.on('end', () => resolve({ status: res.statusCode, body }))
    })
    req.on('timeout', () => req.destroy(new Error('timeout')))
    req.on('error', reject)
  })
}

/** Was läuft auf diesem Port? free | same (unser Server mit unseren Daten) | other (anderer My-Bot-Server) | busy (etwas anderes) */
async function probe(p) {
  try {
    const r = await request(p, '/api/session')
    if (r.status === 401 && /Nicht angemeldet/.test(r.body)) {
      const t = readToken()
      if (t) {
        const again = await request(p, '/api/session', { cookie: `mybot=${t}` })
        if (again.status === 200) return 'same'
      }
      return 'other'
    }
    return 'busy'
  } catch (e) {
    return e && e.code === 'ECONNREFUSED' ? 'free' : 'busy'
  }
}

// ---------- Server ----------

async function waitForServer(p, ms = 40000) {
  const t0 = Date.now()
  while (Date.now() - t0 < ms) {
    try {
      await request(p, '/api/session')
      return
    } catch {
      await new Promise((r) => setTimeout(r, 300))
    }
  }
  throw new Error('Der Server ist nicht rechtzeitig gestartet.')
}

function spawnServer(p) {
  fs.mkdirSync(paths.logDir, { recursive: true })
  const log = fs.createWriteStream(path.join(paths.logDir, 'server.log'), { flags: 'a' })
  log.write(`\n--- Start ${new Date().toISOString()} (Port ${p}) ---\n`)
  const child = fork(paths.serverFile, [], {
    execPath: process.execPath,
    env: {
      ...process.env,
      ELECTRON_RUN_AS_NODE: '1',
      PORT: String(p),
      MYBOT_DATA_DIR: paths.dataDir,
      MYBOT_WEB_DIR: paths.webDir,
      MYBOT_COMPUTER_DIR: paths.computerDir,
      MYBOT_NO_CLEANUP: process.env.MYBOT_NO_CLEANUP ?? '',
    },
    stdio: ['ignore', 'pipe', 'pipe', 'ipc'],
    windowsHide: true,
  })
  child.stdout.pipe(log)
  child.stderr.pipe(log)
  const startedAt = Date.now()
  child.on('exit', (code) => {
    log.end()
    if (quitting || child !== serverChild) return
    if (Date.now() - startedAt > 60000) crashCount = 0
    crashCount++
    if (crashCount <= 3) {
      setTimeout(() => startServer(p).catch(() => {}), 1500 * crashCount)
    } else {
      dialog.showErrorBox('My Bot', `Der Server wurde unerwartet beendet (Code ${code}). Details stehen in:\n${path.join(paths.logDir, 'server.log')}`)
    }
  })
  return child
}

async function startServer(p) {
  serverChild = spawnServer(p)
  ownServer = true
  await waitForServer(p)
  token = readToken()
}

/** Wählt den Port: eigenen Server starten oder an einen schon laufenden Server mit denselben Daten andocken. */
async function ensureServer() {
  for (let p = PREFERRED_PORT; p < PREFERRED_PORT + 10; p++) {
    const state = await probe(p)
    if (state === 'same') {
      port = p
      token = readToken()
      ownServer = false
      return
    }
    if (state === 'free') {
      port = p
      await startServer(p)
      return
    }
  }
  throw new Error(`Kein freier Port zwischen ${PREFERRED_PORT} und ${PREFERRED_PORT + 9} gefunden.`)
}

// ---------- Daten der Web-Version übernehmen (nur installierte App) ----------

async function maybeImportLegacyData() {
  if (!packaged || process.env.MYBOT_DATA_DIR || fs.existsSync(path.join(paths.dataDir, 'mybot.db'))) return
  const legacy = path.join(app.getPath('documents'), 'My Bot', 'data')
  if (!fs.existsSync(path.join(legacy, 'mybot.db'))) return
  const { response } = await dialog.showMessageBox({
    type: 'question',
    title: 'My Bot',
    message: 'Daten der bisherigen Web-Version gefunden',
    detail: `Soll ich deine Teammates, Chats, Gedächtnisse und Dateien aus\n${legacy}\nübernehmen? Es wird nur kopiert, nichts gelöscht.\n\nBitte beende vorher die Web-Version (start.bat), falls sie noch läuft.`,
    buttons: ['Übernehmen', 'Neu anfangen'],
    defaultId: 0,
    cancelId: 1,
  })
  if (response === 0) fs.cpSync(legacy, paths.dataDir, { recursive: true, force: false })
}

// ---------- Fenster ----------

const stateFile = path.join(userData, 'window-state.json')
function loadWindowState() {
  try {
    return JSON.parse(fs.readFileSync(stateFile, 'utf8'))
  } catch {
    return {}
  }
}
function saveWindowState() {
  if (!win || win.isDestroyed()) return
  const b = win.getNormalBounds()
  fs.writeFileSync(stateFile, JSON.stringify({ ...b, maximized: win.isMaximized(), titleColor }))
}

/** Fensterknöpfe hell auf dunklem, dunkel auf hellem Hintergrund (heller Modus) */
const symbolColorFor = (hex) => {
  const n = parseInt(hex.slice(1), 16)
  const lum = 0.299 * (n >> 16) + 0.587 * ((n >> 8) & 255) + 0.114 * (n & 255)
  return lum > 150 ? '#1c1c1e' : '#e6e6e8'
}

/** Hintergrund der Oberfläche (je nach Aussehen schwarz oder dunkelgrau); die Fensterknöpfe bekommen dieselbe Farbe. */
let titleColor = loadWindowState().titleColor || '#101011'
ipcMain.on('title-bar-color', (event, color) => {
  if (typeof color !== 'string' || !/^#[0-9a-f]{6}$/i.test(color) || !win || win.isDestroyed() || event.sender !== win.webContents) return
  titleColor = color
  win.setBackgroundColor(color)
  if (!isMac) win.setTitleBarOverlay({ color, symbolColor: symbolColorFor(color), height: 44 })
  saveWindowState()
})

function showWindow() {
  if (needsServer) return openConnectWindow()
  if (!win || win.isDestroyed()) return createWindow()
  if (win.isMinimized()) win.restore()
  win.show()
  win.focus()
}

function createWindow() {
  const state = loadWindowState()
  win = new BrowserWindow({
    width: state.width || 1280,
    height: state.height || 860,
    x: state.x,
    y: state.y,
    minWidth: 900,
    minHeight: 600,
    show: false,
    title: 'My Bot',
    backgroundColor: titleColor,
    icon: iconPath,
    titleBarStyle: 'hidden',
    // Windows: Fensterknöpfe oben rechts über der Oberfläche; Mac: die drei Ampelknöpfe oben links
    ...(isMac ? { trafficLightPosition: { x: 16, y: 16 } } : { titleBarOverlay: { color: titleColor, symbolColor: symbolColorFor(titleColor), height: 44 } }),
    webPreferences: { preload: path.join(__dirname, 'preload.cjs'), contextIsolation: true, sandbox: true },
  })
  if (state.maximized) win.maximize()

  // Lokal meldet der Schlüssel in der Adresse die Oberfläche an und wird dort sofort wieder entfernt.
  // Bei einem entfernten Server meldet man sich selbst an (Google oder Kopplungs-Code).
  win.loadURL(remoteUrl ? `${remoteUrl}/` : `http://127.0.0.1:${port}/${token ? `?key=${token}` : ''}`)
  win.once('ready-to-show', () => {
    if (!startHidden) win.show()
  })

  // Links nach außen öffnen im normalen Browser, nie im App-Fenster.
  const local = baseUrl()
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:/i.test(url)) shell.openExternal(url)
    return { action: 'deny' }
  })
  win.webContents.on('will-navigate', (event, url) => {
    if (!url.startsWith(local)) {
      event.preventDefault()
      if (/^https?:/i.test(url)) shell.openExternal(url)
    }
  })
  win.webContents.on('before-input-event', (_event, input) => {
    const key = input.key.toLowerCase()
    const devtools = input.key === 'F12' || (input.control && input.shift && key === 'i') || (input.meta && input.alt && key === 'i')
    if (devtools && input.type === 'keyDown') win.webContents.toggleDevTools()
  })

  // Schließen schickt die App in den Infobereich; die Bots arbeiten weiter.
  let hintShown = false
  win.on('close', (event) => {
    saveWindowState()
    if (quitting) return
    event.preventDefault()
    win.hide()
    if (!hintShown && Notification.isSupported()) {
      hintShown = true
      new Notification({ title: 'My Bot läuft weiter', body: 'Deine Teammates arbeiten im Hintergrund. Über das Symbol im Infobereich kannst du die App wieder öffnen oder beenden.', icon: iconPath }).show()
    }
  })

  // Zum automatischen Prüfen der Oberfläche: Bild des Fensters speichern und beenden
  if (process.env.MYBOT_SCREENSHOT) {
    win.webContents.once('did-finish-load', () => {
      setTimeout(async () => {
        const image = await win.webContents.capturePage()
        fs.writeFileSync(process.env.MYBOT_SCREENSHOT, image.toPNG())
        quitApp(true)
      }, Number(process.env.MYBOT_SCREENSHOT_DELAY || 4000))
    })
  }
}

// ---------- Infobereich, Autostart ----------

let rebuildTray = () => {}

function createTray() {
  const image = nativeImage.createFromPath(iconPath).resize({ width: 16, height: 16 })
  tray = new Tray(image)
  tray.setToolTip('My Bot')
  const rebuild = () =>
    tray.setContextMenu(
      Menu.buildFromTemplate([
        { label: 'My Bot öffnen', click: showWindow },
        ...(updateReady ? [{ label: `Update auf ${updateReady} installieren`, click: installUpdate }] : []),
        { type: 'separator' },
        ...(remoteUrl
          ? [
              { label: `Verbunden mit ${new URL(remoteUrl).host}`, enabled: false },
              { label: 'Anderen Server verbinden…', click: openConnectWindow },
              ...(clientOnly ? [] : [{ label: 'Eigenen lokalen Server verwenden', click: () => switchServer(null) }]),
            ]
          : [{ label: 'Mit entferntem Server verbinden…', click: openConnectWindow }]),
        { type: 'separator' },
        {
          label: isMac ? 'Bei der Anmeldung öffnen' : 'Mit Windows starten',
          type: 'checkbox',
          checked: app.getLoginItemSettings().openAtLogin,
          click: (item) => {
            app.setLoginItemSettings({ openAtLogin: item.checked, args: ['--hidden'] })
            rebuild()
          },
        },
        { type: 'separator' },
        { label: `Version ${app.getVersion()}`, enabled: false },
        { label: 'Beenden', click: () => quitApp(false) },
      ]),
    )
  rebuildTray = rebuild
  rebuild()
  tray.on('click', showWindow)
}

async function quitApp(force) {
  if (!force && ownServer) {
    // Arbeitet gerade ein Bot, vor dem Beenden nachfragen.
    try {
      const r = await request(port, '/api/conversations', { cookie: `mybot=${token}` })
      const running = JSON.parse(r.body).filter((c) => c.running).length
      if (running > 0) {
        const { response } = await dialog.showMessageBox({
          type: 'warning',
          title: 'My Bot beenden',
          message: running === 1 ? 'Ein Teammate arbeitet gerade.' : `${running} Teammates arbeiten gerade.`,
          detail: 'Beim Beenden wird ihre aktuelle Antwort abgebrochen. Routinen laufen nur, solange My Bot läuft.',
          buttons: ['Trotzdem beenden', 'Abbrechen'],
          defaultId: 1,
          cancelId: 1,
        })
        if (response !== 0) return
      }
    } catch {
      // Server nicht erreichbar: einfach beenden
    }
  }
  quitting = true
  if (eventsRequest) eventsRequest.destroy()
  if (serverChild && ownServer) serverChild.kill()
  app.quit()
}

// ---------- Benachrichtigungen ----------

// Offene Windows-Hinweise zu Freigaben, damit sie verschwinden, sobald entschieden wurde.
const approvalNotes = new Map()

/** Lädt das Symbol des Bots (seine Figur in Farbe und Form, oder sein Profilbild) vom Server; bei Problemen das App-Symbol. */
async function botIcon(botId) {
  if (!botId) return iconPath
  try {
    const cookie = await eventsCookie()
    const data = await new Promise((resolve, reject) => {
      const url = new URL(`${baseUrl()}/api/bots/${encodeURIComponent(botId)}/icon`)
      const client = url.protocol === 'https:' ? https : http
      const req = client.get({ host: url.hostname, port: url.port || undefined, path: url.pathname, headers: { cookie }, timeout: 3000 }, (res) => {
        if (res.statusCode !== 200) {
          res.resume()
          return reject(new Error(String(res.statusCode)))
        }
        const parts = []
        res.on('data', (c) => parts.push(c))
        res.on('end', () => resolve(Buffer.concat(parts)))
        res.on('error', reject)
      })
      req.on('timeout', () => req.destroy(new Error('Zeitüberschreitung')))
      req.on('error', reject)
    })
    const image = nativeImage.createFromBuffer(data)
    return image.isEmpty() ? iconPath : image
  } catch {
    return iconPath
  }
}

async function onNotice(notice) {
  const focused = win && !win.isDestroyed() && win.isVisible() && !win.isMinimized() && win.isFocused()
  if (focused || !Notification.isSupported()) return // die Oberfläche zeigt es selbst
  // Symbol = Figur des Bots, damit man sofort sieht, wer geschrieben hat
  const note = new Notification({ title: notice.title, body: notice.body, icon: await botIcon(notice.botId) })
  note.on('click', () => {
    showWindow()
    win.webContents.send('open-chat', notice.chatId)
  })
  note.show()
  if (notice.approvalMessageId) {
    approvalNotes.set(notice.approvalMessageId, note)
    note.on('close', () => approvalNotes.delete(notice.approvalMessageId))
    if (win && !win.isDestroyed()) win.flashFrame(true)
  }
}

/** Sitzungs-Cookie für die Ereignisse: lokal der Schlüssel aus der Datei, beim entfernten Server das Cookie der Anmeldung im Fenster. */
async function eventsCookie() {
  if (!remoteUrl) return `mybot=${token}`
  const [cookie] = await session.defaultSession.cookies.get({ url: remoteUrl, name: 'mybot' })
  return cookie ? `mybot=${cookie.value}` : ''
}

async function watchEvents() {
  const retry = () => {
    if (!quitting) setTimeout(watchEvents, 3000)
  }
  const cookie = await eventsCookie().catch(() => '')
  if (!cookie) return retry() // beim entfernten Server: noch nicht angemeldet
  const url = new URL(baseUrl())
  const client = url.protocol === 'https:' ? https : http
  eventsRequest = client.get({ host: url.hostname, port: url.port || undefined, path: '/api/events', headers: { cookie } }, (res) => {
    if (res.statusCode !== 200) {
      res.resume()
      return retry()
    }
    res.setEncoding('utf8')
    let buffer = ''
    res.on('data', (chunk) => {
      buffer += chunk
      let end
      while ((end = buffer.indexOf('\n\n')) !== -1) {
        const block = buffer.slice(0, end)
        buffer = buffer.slice(end + 2)
        const event = /^event: (.*)$/m.exec(block)?.[1]
        const data = /^data: (.*)$/m.exec(block)?.[1]
        if (event === 'dismiss' && data) {
          try {
            const id = JSON.parse(data).approvalMessageId
            approvalNotes.get(id)?.close()
            approvalNotes.delete(id)
          } catch {
            // ignorieren
          }
        }
        if (event === 'notify' && data) {
          try {
            onNotice(JSON.parse(data)).catch(() => {})
          } catch {
            // kaputtes Ereignis ignorieren
          }
        }
      }
    })
    res.on('close', retry)
    res.on('error', retry)
  })
  eventsRequest.on('error', retry)
}

// ---------- Dein Rechner als Arbeitsrechner (siehe device.cjs) ----------
// Aus ist Standard. In den Einstellungen der App („Dieser Rechner“) schaltest du es ein und gibst Ordner frei.

let deviceConfig = device.loadConfig(userData)
let deviceLink = null

function startDevice() {
  deviceLink = device.connectDevice({
    baseUrl,
    cookie: eventsCookie,
    config: () => deviceConfig,
    name: require('node:os').hostname().replace(/\.local$/, ''),
    open: {
      path: (p) => shell.openPath(p),
      url: (u) => shell.openExternal(u),
      app: (name) =>
        new Promise((resolve, reject) => {
          const child = isMac ? spawn('open', ['-a', name]) : spawn('cmd.exe', ['/d', '/s', '/c', `start "" "${name}"`], { windowsHide: true, windowsVerbatimArguments: true })
          child.on('error', reject)
          child.on('exit', (code) => (code === 0 ? resolve() : reject(new Error(`Programm „${name}“ nicht gefunden`))))
        }),
    },
  })
  deviceLink.start()
}

function updateDevice(change) {
  deviceConfig = { ...deviceConfig, ...change }
  device.saveConfig(userData, deviceConfig)
  deviceLink?.restart()
  return deviceConfig
}

ipcMain.handle('device:get', () => deviceConfig)
ipcMain.handle('device:set-enabled', (_event, enabled) => updateDevice({ enabled: !!enabled }))
ipcMain.handle('device:add-folder', async () => {
  const result = await dialog.showOpenDialog(win, { title: 'Ordner für die Bots freigeben', properties: ['openDirectory', 'createDirectory'] })
  if (result.canceled || !result.filePaths[0]) return deviceConfig
  return updateDevice({ folders: [...new Set([...deviceConfig.folders, result.filePaths[0]])] })
})
ipcMain.handle('device:remove-folder', (_event, folder) => updateDevice({ folders: deviceConfig.folders.filter((f) => f !== folder) }))

// ---------- Updates der App (nur Windows) ----------
// Der Server (meist der Heimserver) reicht den Installer des neuesten Windows-Releases von GitHub weiter (server/src/desktopUpdate.ts).
// Die App sucht kurz nach dem Start und danach jede Stunde, lädt ein neues Update still im Hintergrund und meldet sich dann.
// Installiert wird beim Klick auf den Hinweis bzw. „Update installieren“ im Infobereich, sonst automatisch beim nächsten Beenden.
// Auf dem Mac geht das nicht: Updates setzen dort eine bezahlte Apple-Signatur voraus.

let updateReady = null // Version des fertig geladenen Updates
let autoUpdater = null

function updateLog(level, message) {
  try {
    fs.mkdirSync(paths.logDir, { recursive: true })
    fs.appendFileSync(path.join(paths.logDir, 'update.log'), `${new Date().toISOString()} ${level} ${message}\n`)
  } catch {
    // ohne Log weiter
  }
}

function installUpdate() {
  if (!updateReady || !autoUpdater) return
  quitting = true
  if (eventsRequest) eventsRequest.destroy()
  if (serverChild && ownServer) serverChild.kill()
  // still installieren und danach My Bot wieder starten
  autoUpdater.quitAndInstall(true, true)
}

async function checkForUpdate() {
  if (updateReady || quitting) return
  const cookie = await eventsCookie().catch(() => '')
  const key = cookie.slice('mybot='.length)
  if (!key) return // beim entfernten Server: noch nicht angemeldet
  autoUpdater.setFeedURL({ provider: 'generic', url: `${baseUrl()}/api/desktop-update` })
  autoUpdater.requestHeaders = { Authorization: `Bearer ${key}` }
  try {
    await autoUpdater.checkForUpdates()
  } catch (e) {
    updateLog('Fehler', e && e.message ? e.message : String(e))
  }
}

function startUpdates() {
  if (isMac || !packaged || process.env.MYBOT_NO_UPDATES) return
  autoUpdater = require('electron-updater').autoUpdater
  autoUpdater.logger = {
    info: (m) => updateLog('Info', m),
    warn: (m) => updateLog('Warnung', m),
    error: (m) => updateLog('Fehler', m),
    debug: () => {},
  }
  autoUpdater.autoDownload = true
  autoUpdater.autoInstallOnAppQuit = true
  autoUpdater.on('update-downloaded', (info) => {
    updateReady = info.version
    rebuildTray()
    if (!Notification.isSupported()) return
    const note = new Notification({
      title: `My Bot ${info.version} ist bereit`,
      body: 'Klicke hier, um das Update jetzt zu installieren. Sonst kommt es automatisch beim nächsten Beenden.',
      icon: iconPath,
    })
    note.on('click', installUpdate)
    note.show()
  })
  setTimeout(checkForUpdate, 30_000)
  setInterval(checkForUpdate, 60 * 60_000)
}

// ---------- Server wechseln ----------

/** Speichert den neuen Server (null = eigener lokaler Server) und startet die App neu. */
function switchServer(url) {
  remote.saveRemoteUrl(userData, url)
  app.relaunch()
  quitApp(true)
}

function openConnectWindow() {
  if (connectWin && !connectWin.isDestroyed()) return connectWin.focus()
  connectWin = new BrowserWindow({
    width: 480,
    height: 300,
    resizable: false,
    minimizable: false,
    maximizable: false,
    title: 'Mit Server verbinden',
    backgroundColor: '#101011',
    icon: iconPath,
    autoHideMenuBar: true,
    parent: win && !win.isDestroyed() ? win : undefined,
    webPreferences: { preload: path.join(__dirname, 'connect-preload.cjs'), contextIsolation: true, sandbox: true },
  })
  connectWin.loadFile(path.join(__dirname, 'connect.html'))
  connectWin.on('closed', () => (connectWin = null))
}

ipcMain.on('connect:cancel', () => connectWin?.close())
ipcMain.handle('connect:submit', async (_event, input) => {
  const url = remote.normalizeServerUrl(input)
  if (!url) return { ok: false, error: 'Das ist keine gültige Adresse. Verschlüsselt (https://) geht überall, ohne Verschlüsselung (http://) nur im eigenen Netz.' }
  try {
    // Ein My-Bot-Server antwortet auf /api/session mit 200 oder "Nicht angemeldet".
    const res = await net.fetch(`${url}/api/session`, { signal: AbortSignal.timeout(8000) })
    const body = await res.text()
    if (res.status !== 200 && !(res.status === 401 && /Nicht angemeldet/.test(body))) throw new Error('kein My-Bot-Server')
  } catch {
    return { ok: false, error: 'Unter dieser Adresse antwortet kein My-Bot-Server. Läuft er und ist das Gerät im selben Netz (z. B. Tailscale)?' }
  }
  switchServer(url)
  return { ok: true }
})

// ---------- Docker ----------

/** Läuft Docker? Asynchron prüfen, damit ein hängendes Docker das Fenster nie blockiert. */
function dockerRunning() {
  return new Promise((resolve) => {
    const child = spawn('docker', ['version', '--format', '{{.Server.Version}}'], { windowsHide: true, stdio: 'ignore' })
    const timer = setTimeout(() => {
      child.kill()
      resolve(false)
    }, 8000)
    child.on('error', () => {
      clearTimeout(timer)
      resolve(false)
    })
    child.on('exit', (code) => {
      clearTimeout(timer)
      resolve(code === 0)
    })
  })
}

async function checkDocker() {
  if (remoteUrl || startHidden || (await dockerRunning())) return
  const exe = path.join(process.env.ProgramFiles || 'C:\\Program Files', 'Docker', 'Docker', 'Docker Desktop.exe')
  if (!fs.existsSync(exe)) return
  const { response } = await dialog.showMessageBox(win && !win.isDestroyed() ? win : undefined, {
    type: 'info',
    title: 'My Bot',
    message: 'Docker Desktop läuft nicht',
    detail: 'Ohne Docker arbeiten deine Teammates nur mit Text, nicht auf ihrem eigenen Computer (Terminal, Dateien, Browser). Soll ich Docker Desktop jetzt starten?',
    buttons: ['Docker starten', 'Später'],
    defaultId: 0,
    cancelId: 1,
  })
  if (response === 0) spawn(exe, [], { detached: true, stdio: 'ignore' }).unref()
}

// ---------- Start ----------

// Zweiter Start: mit Dateien (aufs Symbol in der Taskleiste gezogen) die Schnelleingabe, sonst das Fenster
app.on('second-instance', (_event, argv) => {
  if (!extras?.handleArgv(argv)) showWindow()
})
// Mac: Klick auf das Symbol im Dock öffnet das Fenster wieder
app.on('activate', () => {
  if (app.isReady()) showWindow()
})
app.on('before-quit', () => {
  quitting = true
})
app.on('window-all-closed', () => {
  // bleibt im Infobereich aktiv
})

// Mikrofon (Diktieren): beim ersten Mal fragen und ein „Erlauben“ merken.
// „Nicht erlauben“ wird nicht gemerkt, damit beim nächsten Klick aufs Mikrofon wieder gefragt wird.
const micFile = path.join(userData, 'mikrofon.json')
let micAsking = null

function askMicrophone() {
  try {
    if (JSON.parse(fs.readFileSync(micFile, 'utf8')).allowed === true) return Promise.resolve(true)
  } catch {}
  // mehrere Anfragen gleichzeitig teilen sich eine Abfrage
  micAsking ??= dialog
    .showMessageBox(win && !win.isDestroyed() ? win : undefined, {
      type: 'question',
      title: 'My Bot',
      message: 'Darf My Bot dein Mikrofon benutzen?',
      detail: 'Das Mikrofon wird nur zum Diktieren gebraucht, solange du die Aufnahme laufen lässt.',
      buttons: ['Erlauben', 'Nicht erlauben'],
      defaultId: 0,
      cancelId: 1,
      noLink: true,
    })
    .then(({ response }) => {
      const allowed = response === 0
      if (allowed) {
        try {
          fs.writeFileSync(micFile, JSON.stringify({ allowed }))
        } catch {}
      }
      return allowed
    })
    .finally(() => {
      micAsking = null
    })
  return micAsking
}

/** Mac: ohne Menü gehen Kopieren/Einfügen (⌘C/⌘V), ⌘Q und ⌘W nicht. Windows braucht keins (eigene Titelleiste). */
function macMenu() {
  return Menu.buildFromTemplate([
    {
      label: 'My Bot',
      submenu: [
        { role: 'about', label: 'Über My Bot' },
        { type: 'separator' },
        { label: 'Anderen Server verbinden…', click: openConnectWindow },
        { type: 'separator' },
        { role: 'hide', label: 'My Bot ausblenden' },
        { role: 'hideOthers', label: 'Andere ausblenden' },
        { role: 'unhide', label: 'Alle einblenden' },
        { type: 'separator' },
        { role: 'quit', label: 'My Bot beenden' },
      ],
    },
    {
      label: 'Bearbeiten',
      submenu: [
        { role: 'undo', label: 'Widerrufen' },
        { role: 'redo', label: 'Wiederholen' },
        { type: 'separator' },
        { role: 'cut', label: 'Ausschneiden' },
        { role: 'copy', label: 'Kopieren' },
        { role: 'paste', label: 'Einsetzen' },
        { role: 'selectAll', label: 'Alles auswählen' },
      ],
    },
    {
      label: 'Darstellung',
      submenu: [
        { role: 'reload', label: 'Neu laden' },
        { type: 'separator' },
        { role: 'resetZoom', label: 'Originalgröße' },
        { role: 'zoomIn', label: 'Vergrößern' },
        { role: 'zoomOut', label: 'Verkleinern' },
        { type: 'separator' },
        { role: 'togglefullscreen', label: 'Vollbild' },
      ],
    },
    { role: 'windowMenu', label: 'Fenster' },
  ])
}

app.whenReady().then(async () => {
  Menu.setApplicationMenu(isMac ? macMenu() : null)
  session.defaultSession.setPermissionRequestHandler((_wc, permission, callback, details) => {
    if (permission === 'media') {
      // nur Ton (Mikrofon), keine Kamera
      if (details.mediaTypes?.some((t) => t !== 'audio')) return callback(false)
      // Auf dem Mac fragt danach zusätzlich macOS selbst (Systemeinstellungen → Datenschutz → Mikrofon)
      const ask = isMac ? () => askMicrophone().then((ok) => ok && systemPreferences.askForMediaAccess('microphone')) : askMicrophone
      return void ask().then(callback, () => callback(false))
    }
    callback(['fullscreen', 'clipboard-sanitized-write', 'notifications'].includes(permission))
  })
  if (needsServer) {
    // Mac ohne Server-Adresse: nur nach der Adresse fragen; nach dem Verbinden startet die App neu
    createTray()
    openConnectWindow()
    return
  }
  try {
    if (!remoteUrl) {
      await maybeImportLegacyData()
      await ensureServer()
    }
  } catch (e) {
    dialog.showErrorBox('My Bot', `My Bot konnte nicht starten:\n${e && e.message ? e.message : e}`)
    quitting = true
    app.quit()
    return
  }
  createWindow()
  createTray()
  watchEvents()
  startDevice()
  startUpdates()
  // Schnelleingabe (Strg+Umschalt+Leertaste), Bildschirmfoto (Strg+Umschalt+S), Zahl am Symbol, Chat-Fenster
  extras = setupExtras({ baseUrl, mainWindow: () => (win && !win.isDestroyed() ? win : null), iconPath, ready: () => !needsServer })
  extras.registerShortcuts()
  const startFiles = extras.initialFiles()
  if (startFiles.length) setTimeout(() => extras.handleArgv(process.argv), 1500)
  setTimeout(checkDocker, 5000)
})
