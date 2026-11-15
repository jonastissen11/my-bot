// Brücke zwischen der Web-Oberfläche und der Desktop-App (nur das Nötigste, kein Zugriff auf Node).
const { contextBridge, ipcRenderer } = require('electron')

contextBridge.exposeInMainWorld('mybotDesktop', {
  isDesktop: true,
  platform: process.platform,
  /** Färbt die Fensterknöpfe (Windows) und den Fensterhintergrund passend zur Oberfläche. */
  setTitleBarColor: (color) => ipcRenderer.send('title-bar-color', color),
  /** Wird aufgerufen, wenn der Nutzer auf eine Windows-Benachrichtigung klickt: öffnet den passenden Chat. */
  onOpenChat: (callback) => {
    const handler = (_event, chatId) => callback(chatId)
    ipcRenderer.on('open-chat', handler)
    return () => ipcRenderer.removeListener('open-chat', handler)
  },
  /** Zahl ungelesener Chats am Symbol (Dock, Taskleiste) */
  setBadge: (count) => ipcRenderer.send('badge', count),
  /** Chat in einem eigenen kleinen Fenster, das im Vordergrund bleibt */
  popOutChat: (chatId, title) => ipcRenderer.send('chat:popout', chatId, title),
  setOnTop: (onTop) => ipcRenderer.send('chat:on-top', onTop),
  /** Dieser Rechner als Arbeitsrechner der Bots: an/aus und freigegebene Ordner */
  device: {
    get: () => ipcRenderer.invoke('device:get'),
    setEnabled: (enabled) => ipcRenderer.invoke('device:set-enabled', enabled),
    addFolder: () => ipcRenderer.invoke('device:add-folder'),
    removeFolder: (folder) => ipcRenderer.invoke('device:remove-folder', folder),
  },
  /** Schnelleingabe: mitgegebene Dateien (Bildschirmfoto, aufs Symbol gezogen) holen, schließen, Höhe anpassen, Chat öffnen */
  quick: {
    takeFiles: () => ipcRenderer.invoke('quick:take-files'),
    onFiles: (callback) => {
      const handler = (_event, files) => callback(files)
      ipcRenderer.on('quick:files', handler)
      return () => ipcRenderer.removeListener('quick:files', handler)
    },
    close: () => ipcRenderer.send('quick:close'),
    resize: (height) => ipcRenderer.send('quick:resize', height),
    openChat: (chatId) => ipcRenderer.send('quick:open-chat', chatId),
  },
})
