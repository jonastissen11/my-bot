import { useEffect, useState } from 'react'
import { api, type AppInfo, type Bot } from './api'
import { Avatar } from './Avatar'

/** Öffnet die Anmeldeseite einer App: in der Desktop-App im normalen Browser, sonst in einem neuen Tab. */
async function openLogin(getUrl: () => Promise<string>) {
  if (window.mybotDesktop) {
    window.open(await getUrl(), '_blank')
    return
  }
  // Tab sofort öffnen (sonst blockiert der Browser das Fenster, weil es erst nach der Server-Antwort käme)
  const tab = window.open('about:blank', '_blank')
  try {
    const url = await getUrl()
    if (tab) tab.location.href = url
    else location.href = url
  } catch (e) {
    tab?.close()
    throw e
  }
}

/** Apps, die My Bot verbindet und den Bots aller Anbieter mitgibt; pro App wählbar, welche Bots sie benutzen dürfen. */
export function AppsSection({ bots }: { bots: Bot[] }) {
  const [apps, setApps] = useState<AppInfo[] | null>(null)
  const [waiting, setWaiting] = useState<string | null>(null)
  const [error, setError] = useState('')

  const load = () => api.apps().then(setApps).catch((e) => setError(e.message))
  useEffect(() => {
    load()
  }, [])

  // Während die Anmeldung in einem anderen Fenster läuft: regelmäßig nachsehen, ob sie fertig ist
  useEffect(() => {
    if (!waiting) return
    const timer = setInterval(async () => {
      const list = await api.apps().catch(() => null)
      if (!list) return
      setApps(list)
      if (list.find((a) => a.id === waiting)?.connected) setWaiting(null)
    }, 2500)
    const stop = setTimeout(() => setWaiting(null), 10 * 60_000)
    return () => {
      clearInterval(timer)
      clearTimeout(stop)
    }
  }, [waiting])

  const connect = async (app: AppInfo) => {
    setError('')
    try {
      await openLogin(async () => (await api.connectApp(app.id)).url)
      setWaiting(app.id)
    } catch (e) {
      setError((e as Error).message)
    }
  }

  const disconnect = async (app: AppInfo) => {
    if (!confirm(`${app.label} trennen? Die Bots können ${app.label} dann nicht mehr benutzen.`)) return
    await api.disconnectApp(app.id).catch((e) => setError(e.message))
    load()
  }

  const toggleBot = async (app: AppInfo, botId: string) => {
    const botIds = app.botIds.includes(botId) ? app.botIds.filter((id) => id !== botId) : [...app.botIds, botId]
    setApps((list) => list?.map((a) => (a.id === app.id ? { ...a, botIds } : a)) ?? list)
    await api.setAppBots(app.id, botIds).catch((e) => setError(e.message))
  }

  const setAll = async (app: AppInfo, on: boolean) => {
    const botIds = on ? bots.map((b) => b.id) : []
    setApps((list) => list?.map((a) => (a.id === app.id ? { ...a, botIds } : a)) ?? list)
    await api.setAppBots(app.id, botIds).catch((e) => setError(e.message))
  }

  return (
    <div className="apps-section">
      <h3>Apps</h3>
      <p className="muted">Gilt für alle Bots, egal ob Claude, ChatGPT oder Google. Du meldest dich einmal an und legst fest, welche Bots die App benutzen dürfen.</p>
      {error && <div className="banner">{error}</div>}
      {!apps && <p className="muted">Lade …</p>}
      {apps?.map((app) => (
        <div key={app.id} className="app-card">
          <div className="connection">
            <span className={`dot ${app.connected ? (app.error ? 'bad' : 'ok') : ''}`} />
            <div className="conv-text app-text">
              <strong>{app.label}</strong>
              <span className="muted">{app.description}</span>
            </div>
            {app.connected ? (
              <button className="pill-btn" onClick={() => disconnect(app)}>Trennen</button>
            ) : (
              <button className="pill-btn on" onClick={() => connect(app)} disabled={waiting === app.id}>{waiting === app.id ? 'Warte auf Anmeldung …' : 'Verbinden'}</button>
            )}
          </div>
          {app.error && (
            <div className="banner">
              {app.error} <button className="link" onClick={() => connect(app)}>Neu verbinden</button>
            </div>
          )}
          {app.connected && (
            <div className="app-bots">
              <span className="muted">
                {app.botIds.length ? `Dürfen ${app.label} benutzen:` : `Noch kein Bot darf ${app.label} benutzen. Wähle aus:`}
              </span>
              <div className="app-bot-list">
                {bots.map((b) => (
                  <button key={b.id} className={`app-bot ${app.botIds.includes(b.id) ? 'on' : ''}`} onClick={() => toggleBot(app, b.id)} aria-pressed={app.botIds.includes(b.id)}>
                    <Avatar bot={b} size={18} />
                    {b.name}
                  </button>
                ))}
                <button className="link" onClick={() => setAll(app, app.botIds.length < bots.length)}>
                  {app.botIds.length < bots.length ? 'Alle' : 'Keiner'}
                </button>
              </div>
            </div>
          )}
        </div>
      ))}
    </div>
  )
}
