// Brücke für das kleine Fenster "Mit Server verbinden".
const { contextBridge, ipcRenderer } = require('electron')

contextBridge.exposeInMainWorld('connectApi', {
  /** Prüft die Adresse und verbindet. Antwort: { ok: true } oder { ok: false, error }. */
  submit: (input) => ipcRenderer.invoke('connect:submit', input),
  cancel: () => ipcRenderer.send('connect:cancel'),
})
