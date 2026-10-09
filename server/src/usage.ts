import { getSetting, setSetting } from './settings.js'

// Nutzung der Abos (wie „Nutzung“ bei Grok Bot): Claude meldet bei jeder Antwort, wie voll das 5-Stunden- und das Wochenlimit sind,
// Codex schreibt es in die Sitzungsdatei. My Bot merkt sich den letzten Stand und zeigt ihn an.

export interface UsageWindow {
  id: string
  /** „5 Stunden“, „Woche“ … */
  label: string
  /** Wie voll, 0 bis 100. */
  used: number
  /** Wann das Fenster zurückgesetzt wird (ms). */
  resetsAt: number
}

export interface ProviderUsage {
  /** Stand der Angabe (ms). */
  at: number
  windows: UsageWindow[]
  /** Limit erreicht: Anfragen werden abgelehnt. */
  blocked: boolean
}

const key = (provider: string) => `usage:${provider}`
const clamp = (n: number) => Math.max(0, Math.min(100, Math.round(n * 10) / 10))

/** Aus dem Ereignis `rate_limit_event` von Claude. Neue Abos liefern beide Fenster in `unifiedWindows`. */
export function parseClaudeLimit(ev: any): ProviderUsage | null {
  const info = ev?.rate_limit_info
  if (!info || typeof info !== 'object') return null
  const labels: Record<string, string> = { five_hour: '5 Stunden', seven_day: 'Woche', seven_day_opus: 'Woche (Opus)', seven_day_sonnet: 'Woche (Sonnet)' }
  const windows: UsageWindow[] = []
  for (const [id, w] of Object.entries((info.unifiedWindows ?? {}) as Record<string, any>)) {
    if (typeof w?.utilization !== 'number' || typeof w?.resetsAt !== 'number') continue
    windows.push({ id, label: labels[id] ?? id, used: clamp(w.utilization * 100), resetsAt: w.resetsAt * 1000 })
  }
  if (windows.length === 0) return null
  return { at: Date.now(), windows, blocked: info.status === 'rejected' }
}

/** Aus `rate_limits` einer Codex-Sitzungsdatei (primary = kurzes Fenster, secondary = Woche). */
export function parseCodexLimit(limits: any): ProviderUsage | null {
  if (!limits || typeof limits !== 'object') return null
  const windows: UsageWindow[] = []
  for (const id of ['primary', 'secondary']) {
    const w = limits[id]
    if (typeof w?.used_percent !== 'number' || typeof w?.resets_at !== 'number') continue
    const minutes = Number(w.window_minutes) || 0
    const label = minutes === 300 ? '5 Stunden' : minutes === 10080 ? 'Woche' : minutes >= 1440 && minutes % 1440 === 0 ? `${minutes / 1440} Tage` : minutes % 60 === 0 && minutes > 0 ? `${minutes / 60} Stunden` : `${minutes} Minuten`
    windows.push({ id, label, used: clamp(w.used_percent), resetsAt: w.resets_at * 1000 })
  }
  if (windows.length === 0) return null
  return { at: Date.now(), windows, blocked: !!limits.rate_limit_reached_type }
}

/** Letzte `rate_limits` aus dem Text einer Codex-Sitzungsdatei (Zeilen mit JSON). */
export function lastCodexLimits(text: string): ProviderUsage | null {
  const lines = text.split('\n')
  for (let i = lines.length - 1; i >= 0; i--) {
    if (!lines[i].includes('"rate_limits"')) continue
    try {
      const usage = parseCodexLimit(JSON.parse(lines[i])?.payload?.rate_limits)
      if (usage) return usage
    } catch {}
  }
  return null
}

export function recordUsage(provider: string, usage: ProviderUsage | null): void {
  if (usage) setSetting(key(provider), JSON.stringify(usage))
}

/** Gemerkter Stand; ein schon zurückgesetztes Fenster zählt als leer (der Anbieter meldet erst bei der nächsten Antwort neu). */
export function usageOf(provider: string, now = Date.now()): (ProviderUsage & { highest: number }) | null {
  let usage: ProviderUsage
  try {
    usage = JSON.parse(getSetting(key(provider)) ?? 'null')
  } catch {
    return null
  }
  if (!usage || !Array.isArray(usage.windows)) return null
  const windows = usage.windows.map((w) => (w.resetsAt <= now ? { ...w, used: 0 } : w))
  return { ...usage, windows, blocked: usage.blocked && windows.some((w) => w.used >= 100), highest: Math.max(0, ...windows.map((w) => w.used)) }
}

export function usageView(now = Date.now()): Record<string, ReturnType<typeof usageOf>> {
  return { claude: usageOf('claude', now), codex: usageOf('codex', now) }
}
