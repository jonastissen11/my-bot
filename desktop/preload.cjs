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
})
