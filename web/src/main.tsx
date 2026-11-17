import { createRoot } from 'react-dom/client'
import { App } from './App'
import { QuickInput, SoloChat } from './Quick'
import '@fontsource-variable/inter'
import '@fontsource-variable/source-serif-4'
import './styles.css'
import { trackVisualViewport } from './mobile'
import { applyAccent, applyTheme, applyTopBotSize } from './theme'

// In der Desktop-App gibt es eine eigene Titelleiste (Fensterknöpfe oben rechts), dafür braucht die Oberfläche Platz und Ziehbereiche.
if (window.mybotDesktop) document.documentElement.classList.add('desktop')
// Mac: Fensterknöpfe oben links statt rechts, dort braucht es keinen Platz
if (window.mybotDesktop?.platform === 'darwin') document.documentElement.classList.add('mac')

trackVisualViewport()
applyTheme()
applyAccent()
applyTopBotSize()

// Service Worker: macht die Web-App installierbar (nur über HTTPS oder localhost möglich) und empfängt später Push-Hinweise.
if ('serviceWorker' in navigator && !window.mybotDesktop) {
  window.addEventListener('load', () => navigator.serviceWorker.register('/sw.js').catch(() => {}))
}

// Eigene Fenster der Desktop-App: Schnelleingabe und ein Chat allein
const params = new URLSearchParams(location.search)
const solo = params.get('solo')
if (params.has('quick')) document.documentElement.classList.add('quick-window')
createRoot(document.getElementById('root')!).render(params.has('quick') ? <QuickInput /> : solo ? <SoloChat chatId={solo} /> : <App />)
