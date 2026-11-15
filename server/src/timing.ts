// Tempo-Messung: Wie lange dauert es vom Start einer Antwort bis zur ersten sichtbaren Ausgabe?
// Steht im Protokoll des Servers und unter GET /api/timings (die letzten 50 Antworten), damit man auf dem
// Heimserver sieht, wo die Zeit bleibt (Vorbereitung im Arbeitsrechner oder die KI selbst).

export interface Timing {
  bot: string
  at: number
  /** Arbeitsrechner, Bildschirm und Benutzer des Bots bereit (ms) */
  prepare: number
  /** Erste Ausgabe der KI (Text oder Arbeitsschritt) nach dem Start (ms); null = es kam nichts */
  first: number | null
  /** Ganze Antwort (ms) */
  total: number
  sandboxed: boolean
}

const recent: Timing[] = []

export function recordTiming(t: Timing): void {
  recent.push(t)
  if (recent.length > 50) recent.shift()
  const s = (ms: number | null) => (ms === null ? '–' : `${(ms / 1000).toFixed(1)} s`)
  console.info(`Tempo ${t.bot}: bereit nach ${s(t.prepare)}, erste Ausgabe nach ${s(t.first)}, fertig nach ${s(t.total)}${t.sandboxed ? '' : ' (ohne Arbeitsrechner)'}`)
}

export const recentTimings = () => [...recent].reverse()
