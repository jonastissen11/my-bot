// Aussehen der App: „Standard“ (wie Grok Bot) oder „Apple“ (wie iMessage, mit Glas-Effekt).
// Die Wahl gilt pro Gerät (localStorage); ohne Wahl bekommt das iPhone/iPad den Apple-Look.
// Die Akzentfarbe gilt für alle Geräte (Einstellung auf dem Server) und wird hier nur für den schnellen Start gemerkt.

import { textOn } from './Avatar'

export type Theme = 'standard' | 'apple'
const KEY = 'mybot-theme'

const isAppleMobile = () => /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)

export function currentTheme(): Theme {
  try {
    const saved = localStorage.getItem(KEY)
    if (saved === 'standard' || saved === 'apple') return saved
  } catch {
    // privater Modus o. ä.: Standard je nach Gerät
  }
  return isAppleMobile() ? 'apple' : 'standard'
}

export function applyTheme(theme: Theme = currentTheme()): void {
  document.documentElement.classList.toggle('theme-apple', theme === 'apple')
  const light = isLight()
  document.documentElement.classList.toggle('light', light)
  const background = light ? '#ffffff' : theme === 'apple' ? '#000000' : '#101011'
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', background)
  // Desktop-App: Fensterknöpfe oben rechts in derselben Farbe wie die Oberfläche
  window.mybotDesktop?.setTitleBarColor?.(background)
}

/** Hell oder dunkel (pro Gerät); „auto“ folgt der Einstellung des Geräts. Ohne Wahl: dunkel wie bisher. */
export type Mode = 'dark' | 'light' | 'auto'
const MODE_KEY = 'mybot-mode'
const prefersLight = () => window.matchMedia?.('(prefers-color-scheme: light)').matches ?? false

export function currentMode(): Mode {
  try {
    const saved = localStorage.getItem(MODE_KEY)
    if (saved === 'dark' || saved === 'light' || saved === 'auto') return saved
  } catch {
    // nicht lesbar
  }
  return 'dark'
}

export const isLight = (mode: Mode = currentMode()) => mode === 'light' || (mode === 'auto' && prefersLight())

export function setMode(mode: Mode): void {
  try {
    localStorage.setItem(MODE_KEY, mode)
  } catch {
    // gilt dann nur bis zum Neuladen
  }
  applyTheme()
}

// Wechselt das Gerät zwischen hell und dunkel (z. B. abends), zieht „Automatisch“ sofort mit
window.matchMedia?.('(prefers-color-scheme: light)').addEventListener?.('change', () => currentMode() === 'auto' && applyTheme())

export function setTheme(theme: Theme): void {
  try {
    localStorage.setItem(KEY, theme)
  } catch {
    // nicht speicherbar: gilt dann nur bis zum Neuladen
  }
  applyTheme(theme)
}

/** Akzentfarben wie bei Grok Bot (Einstellungen → Allgemein); leer = Standard der jeweiligen Optik. */
export const ACCENTS: { label: string; color: string }[] = [
  { label: 'Standard', color: '' },
  { label: 'Blau', color: '#3b82f6' },
  { label: 'Lila', color: '#8b5cf6' },
  { label: 'Rosa', color: '#ec4899' },
  { label: 'Rot', color: '#ef4444' },
  { label: 'Orange', color: '#f97316' },
  { label: 'Gelb', color: '#eab308' },
  { label: 'Grün', color: '#22c55e' },
  { label: 'Türkis', color: '#14b8a6' },
]
const ACCENT_KEY = 'mybot-accent'

export function savedAccent(): string {
  try {
    return localStorage.getItem(ACCENT_KEY) ?? ''
  } catch {
    return ''
  }
}

/** Setzt die Akzentfarbe (Knöpfe, Schalter, Links, Markierungen); leer = Standard. */
export function applyAccent(color = savedAccent()): void {
  const root = document.documentElement
  const valid = /^#[0-9a-f]{6}$/i.test(color)
  root.classList.toggle('has-accent', valid)
  if (valid) {
    root.style.setProperty('--accent', color)
    root.style.setProperty('--accent-on', textOn(color))
  } else {
    root.style.removeProperty('--accent')
    root.style.removeProperty('--accent-on')
  }
  try {
    if (valid) localStorage.setItem(ACCENT_KEY, color)
    else localStorage.removeItem(ACCENT_KEY)
  } catch {
    // nicht speicherbar: gilt dann bis zum Neuladen
  }
}
