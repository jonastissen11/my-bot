// Aussehen der App: „Standard“ (wie Grok Bot) oder „Apple“ (wie iMessage, mit Glas-Effekt).
// Die Wahl gilt pro Gerät (localStorage); ohne Wahl bekommt das iPhone/iPad den Apple-Look.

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
  const background = theme === 'apple' ? '#000000' : '#101011'
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', background)
  // Desktop-App: Fensterknöpfe oben rechts in derselben Farbe wie die Oberfläche
  window.mybotDesktop?.setTitleBarColor?.(background)
}

export function setTheme(theme: Theme): void {
  try {
    localStorage.setItem(KEY, theme)
  } catch {
    // nicht speicherbar: gilt dann nur bis zum Neuladen
  }
  applyTheme(theme)
}
