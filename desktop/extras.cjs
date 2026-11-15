// Extras der Desktop-App: Schnelleingabe per Tastenkürzel, Bildschirmfoto an den Bot, Dateien aufs Symbol ziehen,
// Zahl ungelesener Chats am Symbol und Chats in einem eigenen kleinen Fenster.
const { BrowserWindow, app, desktopCapturer, globalShortcut, ipcMain, nativeImage, screen } = require('electron')
const fs = require('node:fs')
const path = require('node:path')

const isMac = process.platform === 'darwin'
/** Strg+Umschalt+Leertaste (Mac: Cmd+Umschalt+Leertaste): Schnelleingabe; mit S statt Leertaste: Bildschirmfoto */
const QUICK_KEY = 'CommandOrControl+Shift+Space'
const SHOT_KEY = 'CommandOrControl+Shift+S'
const MAX_FILE = 25 * 1024 * 1024

const MIME = {
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.webp': 'image/webp',
  '.pdf': 'application/pdf', '.txt': 'text/plain', '.md': 'text/markdown', '.csv': 'text/csv', '.json': 'application/json',
  '.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  '.xlsx': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
}

/**
 * @param {{ baseUrl: () => string, mainWindow: () => Electron.BrowserWindow | null, iconPath: string, ready: () => boolean }} ctx
 */
function setupExtras(ctx) {
  let quick = null
  /** Was die Schnelleingabe beim Öffnen mitbekommt (Bildschirmfoto, Dateien) */
  let pending = []
  const solos = new Map()

  // ---------- Schnelleingabe ----------
  function openQuick(files = []) {
    if (!ctx.ready()) return
    pending = files
    const cursor = screen.getCursorScreenPoint()
    const area = screen.getDisplayNearestPoint(cursor).workArea
    const width = 680
    const height = files.length ? 172 : 116
    const bounds = { width, height, x: Math.round(area.x + (area.width - width) / 2), y: Math.round(area.y + area.height * 0.22) }
    if (quick && !quick.isDestroyed()) {
      quick.setBounds(bounds)
      quick.webContents.send('quick:files', pending)
      pending = []
      quick.show()
      quick.focus()
      return
    }
    quick = new BrowserWindow({
      ...bounds,
      frame: false,
      resizable: false,
      movable: true,
      alwaysOnTop: true,
      skipTaskbar: true,
      show: false,
      transparent: isMac,
      backgroundColor: isMac ? '#00000000' : '#1c1c1e',
      icon: ctx.iconPath,
      webPreferences: { preload: path.join(__dirname, 'preload.cjs'), contextIsolation: true, sandbox: true },
    })
    quick.loadURL(`${ctx.baseUrl()}/?quick=1`)
    quick.once('ready-to-show', () => {
      quick.show()
      quick.focus()
    })
    // Klick daneben schließt sie wie bei Spotlight
    quick.on('blur', () => quick && !quick.isDestroyed() && quick.webContents.isDevToolsOpened() === false && quick.hide())
    quick.on('closed', () => (quick = null))
  }

  ipcMain.handle('quick:take-files', (event) => {
    if (!quick || event.sender !== quick.webContents) return []
    const out = pending
    pending = []
    return out
  })
  ipcMain.on('quick:close', (event) => {
    if (quick && event.sender === quick.webContents) quick.hide()
  })
  ipcMain.on('quick:resize', (event, height) => {
    if (!quick || event.sender !== quick.webContents || typeof height !== 'number') return
    const b = quick.getBounds()
    quick.setBounds({ ...b, height: Math.max(80, Math.min(520, Math.round(height))) })
  })
  /** Aus der Schnelleingabe: den Chat im großen Fenster öffnen */
  ipcMain.on('quick:open-chat', (event, chatId) => {
    if (!quick || event.sender !== quick.webContents || typeof chatId !== 'string') return
    quick.hide()
    const main = ctx.mainWindow()
    if (!main) return
    if (main.isMinimized()) main.restore()
    main.show()
    main.focus()
    main.webContents.send('open-chat', chatId)
  })

  // ---------- Bildschirmfoto ----------
  async function screenshot() {
    if (!ctx.ready()) return
    const display = screen.getDisplayNearestPoint(screen.getCursorScreenPoint())
    const { width, height } = display.size
    const factor = display.scaleFactor || 1
    const sources = await desktopCapturer.getSources({ types: ['screen'], thumbnailSize: { width: Math.round(width * factor), height: Math.round(height * factor) } })
    const source = sources.find((s) => String(s.display_id) === String(display.id)) ?? sources[0]
    if (!source || source.thumbnail.isEmpty()) return
    const png = source.thumbnail.toPNG()
    const stamp = new Date().toISOString().slice(0, 16).replace('T', ' ').replace(':', '-')
    openQuick([{ name: `Bildschirmfoto ${stamp}.png`, mime: 'image/png', data: new Uint8Array(png) }])
  }

  // ---------- Dateien aufs Symbol gezogen (Windows: als Startargument, Mac: open-file) ----------
  function filesFromPaths(list) {
    const out = []
    for (const p of list) {
      try {
        const st = fs.statSync(p)
        if (!st.isFile() || st.size > MAX_FILE) continue
        out.push({ name: path.basename(p), mime: MIME[path.extname(p).toLowerCase()] || 'application/octet-stream', data: new Uint8Array(fs.readFileSync(p)) })
      } catch {
        // nicht lesbar
      }
    }
    return out
  }
  const fileArgs = (argv) => argv.slice(1).filter((a) => !a.startsWith('-') && path.isAbsolute(a) && fs.existsSync(a) && fs.statSync(a).isFile())

  /** Zweiter Start mit Dateien (Ziehen auf das Symbol in der Taskleiste): Schnelleingabe mit diesen Dateien. Sonst false. */
  function handleArgv(argv) {
    const files = filesFromPaths(fileArgs(argv))
    if (!files.length) return false
    openQuick(files)
    return true
  }
  const openFiles = []
  app.on('open-file', (event, file) => {
    event.preventDefault()
    openFiles.push(file)
    // Mehrere Dateien kommen einzeln hintereinander
    setTimeout(() => {
      if (!openFiles.length) return
      const files = filesFromPaths(openFiles.splice(0))
      if (files.length) openQuick(files)
    }, 150)
  })

  // ---------- Zahl am Symbol ----------
  let overlay = null
  ipcMain.on('badge', (event, count) => {
    const main = ctx.mainWindow()
    if (!main || event.sender !== main.webContents || typeof count !== 'number') return
    const n = Math.max(0, Math.floor(count))
    if (isMac || process.platform === 'linux') app.setBadgeCount(n)
    else {
      overlay ??= dotImage()
      main.setOverlayIcon(n > 0 ? overlay : null, n > 0 ? `${n} ungelesen` : '')
    }
  })

  // ---------- Chat in eigenem Fenster ----------
  ipcMain.on('chat:popout', (event, chatId, title) => {
    if (typeof chatId !== 'string' || !/^[\w-]{1,64}$/.test(chatId)) return
    const existing = solos.get(chatId)
    if (existing && !existing.isDestroyed()) {
      existing.show()
      existing.focus()
      return
    }
    const w = new BrowserWindow({
      width: 420,
      height: 640,
      minWidth: 320,
      minHeight: 400,
      title: typeof title === 'string' ? title.slice(0, 80) : 'My Bot',
      alwaysOnTop: true,
      backgroundColor: '#101011',
      icon: ctx.iconPath,
      autoHideMenuBar: true,
      webPreferences: { preload: path.join(__dirname, 'preload.cjs'), contextIsolation: true, sandbox: true },
    })
    w.loadURL(`${ctx.baseUrl()}/?solo=${encodeURIComponent(chatId)}`)
    w.webContents.setWindowOpenHandler(({ url }) => {
      if (/^https?:/i.test(url)) require('electron').shell.openExternal(url)
      return { action: 'deny' }
    })
    solos.set(chatId, w)
    w.on('closed', () => solos.delete(chatId))
  })
  ipcMain.on('chat:on-top', (event, onTop) => {
    const w = BrowserWindow.fromWebContents(event.sender)
    if (w && [...solos.values()].includes(w)) w.setAlwaysOnTop(!!onTop)
  })

  function registerShortcuts() {
    globalShortcut.register(QUICK_KEY, () => (quick && !quick.isDestroyed() && quick.isVisible() ? quick.hide() : openQuick()))
    globalShortcut.register(SHOT_KEY, () => void screenshot().catch(() => {}))
  }
  app.on('will-quit', () => globalShortcut.unregisterAll())

  return { registerShortcuts, handleArgv, openQuick, initialFiles: () => fileArgs(process.argv), QUICK_KEY, SHOT_KEY }
}

/** Roter Punkt (16×16) für das Taskleisten-Symbol unter Windows. */
function dotImage() {
  const size = 16
  const buf = Buffer.alloc(size * size * 4)
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const d = Math.hypot(x - 7.5, y - 7.5)
      const i = (y * size + x) * 4
      const alpha = Math.max(0, Math.min(1, 7.5 - d)) // weiche Kante
      buf[i] = 0x3a // B
      buf[i + 1] = 0x45 // G
      buf[i + 2] = 0xff // R
      buf[i + 3] = Math.round(alpha * 255)
    }
  }
  return nativeImage.createFromBitmap(buf, { width: size, height: size })
}

module.exports = { setupExtras }
