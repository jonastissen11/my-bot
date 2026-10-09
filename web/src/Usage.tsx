import { useEffect, useState } from 'react'
import { api, type ProviderUsage } from './api'

const NAMES: Record<string, string> = { claude: 'Claude', codex: 'ChatGPT (Codex)' }

/** „in 1 Std. 20 Min.“, „in 3 Tagen“ … */
export function untilReset(at: number, now = Date.now()): string {
  const min = Math.max(0, Math.round((at - now) / 60_000))
  if (min < 1) return 'gleich'
  if (min < 60) return `in ${min} Min.`
  if (min < 24 * 60) return `in ${Math.floor(min / 60)} Std.${min % 60 ? ` ${min % 60} Min.` : ''}`
  const days = Math.round(min / 60 / 24)
  return `in ${days} ${days === 1 ? 'Tag' : 'Tagen'}`
}

/** Höchster Füllstand aller Abos, für das Konto-Menü (null = noch nichts bekannt). */
export function highestUsage(usage: Record<string, ProviderUsage | null>): number | null {
  const values = Object.values(usage).filter((u): u is ProviderUsage => !!u).map((u) => u.highest)
  return values.length ? Math.max(...values) : null
}

/** Balken je Abo und Zeitfenster, wie „Nutzung & Abrechnung“ bei Grok Bot. */
export function UsageSection() {
  const [usage, setUsage] = useState<Record<string, ProviderUsage | null> | null>(null)
  useEffect(() => {
    api.usage().then(setUsage).catch(() => setUsage({}))
  }, [])
  if (!usage) return null
  const known = Object.entries(usage).filter((e): e is [string, ProviderUsage] => !!e[1])
  return (
    <>
      <h3 className="dialog-section">Nutzung</h3>
      {known.length === 0 ? (
        <p className="muted">Noch nichts bekannt. Sobald ein Bot geantwortet hat, steht hier, wie viel von deinem Abo verbraucht ist.</p>
      ) : (
        known.map(([id, u]) => (
          <div key={id} className="usage-card">
            <strong>{NAMES[id] ?? id}</strong>
            {u.blocked && <span className="usage-blocked">Limit erreicht</span>}
            {u.windows.map((w) => (
              <div key={w.id} className="usage-row">
                <div className="usage-line">
                  <span>{w.label}</span>
                  <span className="muted">{Math.round(w.used)} % · zurückgesetzt {untilReset(w.resetsAt)}</span>
                </div>
                <div className="usage-bar" role="progressbar" aria-valuenow={Math.round(w.used)} aria-valuemin={0} aria-valuemax={100}>
                  <span className={w.used >= 90 ? 'hot' : w.used >= 70 ? 'warm' : ''} style={{ width: `${Math.max(2, w.used)}%` }} />
                </div>
              </div>
            ))}
            <span className="muted usage-at">Stand: {new Date(u.at).toLocaleString('de-DE', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })} (aktualisiert sich mit jeder Antwort eines Bots)</span>
          </div>
        ))
      )}
    </>
  )
}
