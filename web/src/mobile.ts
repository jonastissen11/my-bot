import { useEffect, useRef, useState } from 'react'

/** Ab dieser Breite gilt die Handy-Ansicht (eine Spalte: Liste → Chat → Details als Vollbild). */
export const MOBILE_QUERY = '(max-width: 820px)'

export const isMobileNow = () => typeof window !== 'undefined' && window.matchMedia(MOBILE_QUERY).matches

export function useIsMobile(): boolean {
  const [mobile, setMobile] = useState(isMobileNow)
  useEffect(() => {
    const query = window.matchMedia(MOBILE_QUERY)
    const update = () => setMobile(query.matches)
    query.addEventListener('change', update)
    return () => query.removeEventListener('change', update)
  }, [])
  return mobile
}

/**
 * Langes Drücken als Ersatz für den Rechtsklick (iOS löst bei Knöpfen kein „contextmenu“ aus).
 * `bind(aktion)` liefert die Ereignis-Handler für ein Element; `consumed()` sagt, ob der folgende Klick zum Langdruck gehörte.
 */
export function useLongPress(ms = 500) {
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const start = useRef<{ x: number; y: number } | null>(null)
  const fired = useRef(false)

  const cancel = () => {
    clearTimeout(timer.current)
    start.current = null
  }

  return {
    bind: (action: (x: number, y: number) => void) => ({
      onTouchStart: (e: React.TouchEvent) => {
        const t = e.touches[0]
        start.current = { x: t.clientX, y: t.clientY }
        fired.current = false
        clearTimeout(timer.current)
        timer.current = setTimeout(() => {
          fired.current = true
          if (start.current) action(start.current.x, start.current.y)
        }, ms)
      },
      onTouchMove: (e: React.TouchEvent) => {
        const t = e.touches[0]
        if (start.current && Math.hypot(t.clientX - start.current.x, t.clientY - start.current.y) > 10) cancel()
      },
      onTouchEnd: cancel,
      onTouchCancel: cancel,
    }),
    /** Wahr, wenn der Klick direkt nach einem Langdruck kommt (und dann nichts auslösen soll). */
    consumed: () => {
      const was = fired.current
      fired.current = false
      return was
    },
  }
}

/**
 * Hält die App-Höhe bei Handys an der sichtbaren Fläche, solange die Tastatur offen ist, damit sie das Eingabefeld
 * nicht verdeckt (iOS verkleinert beim Einblenden der Tastatur nur den „visuellen“ Bereich, nicht das Layout).
 * Ohne Tastatur gilt die volle Bildschirmhöhe: Als App vom Home-Bildschirm meldet iOS den sichtbaren Bereich ohne
 * die Statusleiste, dann blieb unten ein leerer Streifen.
 */
export function trackVisualViewport(): void {
  const vv = window.visualViewport
  if (!vv || !window.matchMedia('(pointer: coarse)').matches) return
  const root = document.documentElement
  // Als App vom Home-Bildschirm (iOS 27 gemessen): innerHeight und 100dvh sind um die Statusleiste zu klein (812 statt 874),
  // obwohl die App den ganzen Bildschirm füllt. 100lvh stimmt; styles.css nimmt es über die Klasse „standalone“.
  root.classList.toggle('standalone', !!window.mybotIos || window.matchMedia('(display-mode: standalone)').matches || (navigator as { standalone?: boolean }).standalone === true)
  const apply = () => {
    const landscape = window.matchMedia('(orientation: landscape)').matches
    const full = landscape ? Math.min(screen.width, screen.height) : Math.max(screen.width, screen.height)
    const keyboard = vv.height < full - 150
    root.classList.toggle('keyboard', keyboard)
    if (keyboard) root.style.setProperty('--vvh', `${vv.height}px`)
    else root.style.removeProperty('--vvh')
    if (vv.offsetTop > 0) window.scrollTo(0, 0)
  }
  vv.addEventListener('resize', apply)
  vv.addEventListener('scroll', apply)
  apply()
}
