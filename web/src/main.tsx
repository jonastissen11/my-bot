import { createRoot } from 'react-dom/client'
import { App } from './App'
import './styles.css'
import { trackVisualViewport } from './mobile'

// In der Desktop-App gibt es eine eigene Titelleiste (Fensterknöpfe oben rechts), dafür braucht die Oberfläche Platz und Ziehbereiche.
if (window.mybotDesktop) document.documentElement.classList.add('desktop')

trackVisualViewport()

// Service Worker: macht die Web-App installierbar (nur über HTTPS oder localhost möglich) und empfängt später Push-Hinweise.
if ('serviceWorker' in navigator && !window.mybotDesktop) {
  window.addEventListener('load', () => navigator.serviceWorker.register('/sw.js').catch(() => {}))
}

createRoot(document.getElementById('root')!).render(<App />)
