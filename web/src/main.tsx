import { createRoot } from 'react-dom/client'
import { App } from './App'
import './styles.css'

// In der Desktop-App gibt es eine eigene Titelleiste (Fensterknöpfe oben rechts), dafür braucht die Oberfläche Platz und Ziehbereiche.
if (window.mybotDesktop) document.documentElement.classList.add('desktop')

createRoot(document.getElementById('root')!).render(<App />)
