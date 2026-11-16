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
  root.classList.toggle('standalone', window.matchMedia('(display-mode: standalone)').matches || (navigator as { standalone?: boolean }).standalone === true)
  const apply = () => {
    const landscape = window.matchMedia('(orientation: landscape)').matches
    const full = landscape ? Math.min(screen.width, screen.height) : Math.max(screen.width, screen.height)
    const keyboard = vv.height < full - 150
    root.classList.toggle('keyboard', keyboard)
    if (keyboard) {
      root.style.setProperty('--vvh', `${vv.height}px`)
      // iOS 27 schiebt den sichtbaren Bereich beim Öffnen der Tastatur nach unten und lässt sich davon nicht mehr
      // abbringen (scrollTo wirkt nicht). Die App folgt deshalb dem sichtbaren Bereich (siehe styles.css).
      root.style.setProperty('--vvt', `${Math.max(0, vv.offsetTop)}px`)
    } else {
      root.style.removeProperty('--vvh')
      root.style.removeProperty('--vvt')
    }
    if (vv.offsetTop > 0) window.scrollTo(0, 0)
    unshift()
    debug()
  }
  // iOS schiebt beim Öffnen der Tastatur auch Bereiche, die gar nicht scrollen sollen (overflow: hidden), nach oben,
  // damit das Eingabefeld über der Tastatur liegt. Wird die App danach auf die sichtbare Höhe verkleinert, bleibt
  // diese Verschiebung stehen: Das Eingabefeld klebt oben und darunter ist alles schwarz. Darum hier zurücksetzen.
  const unshift = () => {
    for (const el of document.querySelectorAll<HTMLElement>('html, body, #root, .app, .app main, .chat')) {
      if (el.scrollTop) el.scrollTop = 0
    }
  }
  vv.addEventListener('resize', apply)
  vv.addEventListener('scroll', apply)
  // Auch kurz nach dem Antippen eines Eingabefelds, während die Tastatur noch hochfährt
  document.addEventListener('focusin', () => {
    for (const ms of [0, 100, 300, 600]) setTimeout(unshift, ms)
    for (const ms of [50, 400, 1000, 2000]) setTimeout(debug, ms)
  })
  vv.addEventListener('resize', () => setTimeout(debug, 50))
  vv.addEventListener('scroll', () => setTimeout(debug, 50))
  apply()
}

/** VORÜBERGEHEND: Messwerte zur Tastatur oben einblenden, um das Verrutschen am iPhone zu finden. */
function debug(): void {
  const vv = window.visualViewport
  if (!vv) return
  let box = document.getElementById('kb-debug')
  if (!box) {
    box = document.createElement('div')
    box.id = 'kb-debug'
    box.style.cssText =
      'position:fixed;z-index:9999;left:4px;right:4px;top:calc(var(--vvt, 0px) + 50px);background:#ff0;color:#000;font:11px/1.3 monospace;padding:4px;pointer-events:none;white-space:pre-wrap'
    document.body.appendChild(box)
  }
  const r = (sel: string) => {
    const el = document.querySelector<HTMLElement>(sel)
    if (!el) return `${sel}:-`
    const b = el.getBoundingClientRect()
    return `${sel}: t${Math.round(b.top)} h${Math.round(b.height)} s${el.scrollTop} ${getComputedStyle(el).position}`
  }
  box.textContent = [
    `vv h${Math.round(vv.height)} top${Math.round(vv.offsetTop)} pt${Math.round(vv.pageTop)} sc${Math.round(vv.scale * 100)}`,
    `win ih${innerHeight} sy${Math.round(scrollY)} scr${screen.height} kb${document.documentElement.classList.contains('keyboard') ? 1 : 0} vvh=${document.documentElement.style.getPropertyValue('--vvh')} vvt=${document.documentElement.style.getPropertyValue('--vvt')} sa${document.documentElement.classList.contains('standalone') ? 1 : 0}`,
    r('html'),
    r('body'),
    r('#root'),
    r('.app'),
    r('.app main'),
    r('.chat'),
    r('.messages'),
    r('.composer-wrap'),
    r('.focus-tabs'),
  ].join('\n')
}

/**
 * Zurück per Wischen vom linken Rand nach rechts (wie in iOS-Apps; als Web-App vom Home-Bildschirm gibt es die Geste
 * sonst nicht). Die Ansicht folgt dem Finger; weit genug oder schnell genug gewischt, geht es zurück.
 * `target` liefert das Element, das verschoben wird; `reveal` zeigt währenddessen die Liste darunter.
 */
export function useSwipeBack(onBack: (() => void) | null, target: () => HTMLElement | null, reveal: boolean): void {
  const latest = useRef({ onBack, target, reveal })
  latest.current = { onBack, target, reveal }
  const enabled = !!onBack

  useEffect(() => {
    if (!enabled) return
    const EDGE = 28
    let start: { x: number; y: number; t: number } | null = null
    let el: HTMLElement | null = null
    let dragging = false
    let dx = 0

    const app = () => document.querySelector<HTMLElement>('.app')
    const reset = () => {
      if (el) {
        el.style.transition = ''
        el.style.transform = ''
      }
      app()?.classList.remove('swiping')
      el = null
      dragging = false
    }

    const onStart = (e: TouchEvent) => {
      const t = e.touches[0]
      start = e.touches.length === 1 && t.clientX <= EDGE ? { x: t.clientX, y: t.clientY, t: e.timeStamp } : null
    }
    const onMove = (e: TouchEvent) => {
      if (!start) return
      const t = e.touches[0]
      dx = t.clientX - start.x
      const dy = t.clientY - start.y
      if (!dragging) {
        // Eher senkrecht: normales Scrollen, keine Geste
        if (Math.abs(dy) > 10 && Math.abs(dy) > Math.abs(dx)) {
          start = null
          return
        }
        if (dx < 10 || dx < Math.abs(dy)) return
        el = latest.current.target()
        if (!el) {
          start = null
          return
        }
        dragging = true
        el.style.transition = 'none'
        if (latest.current.reveal) app()?.classList.add('swiping')
      }
      e.preventDefault()
      el!.style.transform = `translateX(${Math.max(0, dx)}px)`
    }
    const onEnd = (e: TouchEvent) => {
      if (!start || !dragging || !el) {
        start = null
        return
      }
      const speed = dx / Math.max(1, e.timeStamp - start.t)
      start = null
      const width = el.offsetWidth
      const target = el
      const back = dx > width * 0.35 || (speed > 0.5 && dx > 40)
      target.style.transition = 'transform .2s ease-out'
      target.style.transform = `translateX(${back ? width : 0}px)`
      setTimeout(() => {
        if (back) latest.current.onBack?.()
        // erst nach dem Umschalten zurücksetzen, damit die Ansicht nicht kurz zurückspringt
        requestAnimationFrame(reset)
      }, 200)
    }

    document.addEventListener('touchstart', onStart, { passive: true })
    document.addEventListener('touchmove', onMove, { passive: false })
    document.addEventListener('touchend', onEnd)
    document.addEventListener('touchcancel', reset)
    return () => {
      document.removeEventListener('touchstart', onStart)
      document.removeEventListener('touchmove', onMove)
      document.removeEventListener('touchend', onEnd)
      document.removeEventListener('touchcancel', reset)
      reset()
    }
  }, [enabled])
}
