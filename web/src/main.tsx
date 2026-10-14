import { createRoot } from 'react-dom/client'
import { App } from './App'
import './styles.css'
import { trackVisualViewport } from './mobile'
import { applyAccent, applyTheme } from './theme'

// In der Desktop-App gibt es eine eigene Titelleiste (Fensterknöpfe oben rechts), dafür braucht die Oberfläche Platz und Ziehbereiche.
if (window.mybotDesktop) document.documentElement.classList.add('desktop')
// Mac: Fensterknöpfe oben links statt rechts, dort braucht es keinen Platz
if (window.mybotDesktop?.platform === 'darwin') document.documentElement.classList.add('mac')

trackVisualViewport()
applyTheme()
applyAccent()

// Service Worker: macht die Web-App installierbar (nur über HTTPS oder localhost möglich) und empfängt später Push-Hinweise.
// In der iPhone-App kommen Hinweise über Apple Push (iosApp.ts), dort braucht es keinen Service Worker.
if ('serviceWorker' in navigator && !window.mybotDesktop && !window.mybotIos) {
  window.addEventListener('load', () => navigator.serviceWorker.register('/sw.js').catch(() => {}))
}

createRoot(document.getElementById('root')!).render(<App />)
