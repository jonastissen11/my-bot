import { useEffect, useState } from 'react'

/** Skript der gerade geladenen Oberfläche, z. B. „/assets/index-RFdu5A23.js“ (im Entwicklungsmodus gibt es keins). */
const loadedScript = () => document.querySelector<HTMLScriptElement>('script[type="module"][src*="/assets/index-"]')?.getAttribute('src') ?? null

/** Liefert der Server eine neuere Oberfläche aus (z. B. nach einem Update des Heimservers)? */
async function serverHasNewVersion(): Promise<boolean> {
  const mine = loadedScript()
  if (!mine) return false
  try {
    const html = await (await fetch('/', { cache: 'no-store' })).text()
    const theirs = /src="(\/assets\/index-[^"]+\.js)"/.exec(html)?.[1]
    return !!theirs && theirs !== mine
  } catch {
    return false
  }
}

/** Ungesendeter Text oder eine laufende Aufnahme würden beim Neuladen verloren gehen. */
const busyTyping = () => [...document.querySelectorAll('textarea')].some((t) => t.value.trim() !== '') || !!document.querySelector('.mic.recording, .mic.transcribing')

/**
 * Prüft jede Minute und beim Zurückkehren zur App, ob es eine neue Version gibt.
 * Lädt dann sofort neu, außer du tippst gerade: Dann gibt der Hook true zurück und die App zeigt einen Knopf.
 */
export function useUpdateCheck(): boolean {
  const [pending, setPending] = useState(false)
  useEffect(() => {
    let stopped = false
    const check = async () => {
      if (stopped || !(await serverHasNewVersion())) return
      if (document.hidden || !busyTyping()) location.reload()
      else setPending(true)
    }
    const timer = setInterval(check, 60_000)
    const onVisible = () => !document.hidden && check()
    document.addEventListener('visibilitychange', onVisible)
    return () => {
      stopped = true
      clearInterval(timer)
      document.removeEventListener('visibilitychange', onVisible)
    }
  }, [])
  return pending
}
