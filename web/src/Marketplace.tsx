import { useEffect, useState } from 'react'
import { Icon } from './icons'
import { SkillEditor, SkillIcon, SkillList } from './Skills'
import { api, type AppInfo, type AppTool, type Bot } from './api'
import { Avatar } from './Avatar'

// Marketplace „Apps verbinden“ nach dem Vorbild von Grok Bot: Suche, Bereiche mit Karten, „Hinzufügen“ / „✓ Hinzugefügt“
// und oben rechts „N installiert ›“. Ein Klick auf eine Karte öffnet die Details, dort wählst du, welche Bots sie benutzen dürfen.

type Category = AppInfo['category']
const CATEGORY_LABEL: Record<Category, string> = {
  produktivitaet: 'Produktivität',
  projekte: 'Projekte und Aufgaben',
  entwicklung: 'Entwicklung',
  design: 'Design',
  finanzen: 'Finanzen',
  google: 'Google',
}
const HOME_CATEGORIES: Category[] = ['produktivitaet', 'projekte', 'entwicklung', 'design', 'finanzen']
const PREVIEW = 4

type View = { type: 'home' } | { type: 'installed' } | { type: 'list'; title: string; filter: 'featured' | Category } | { type: 'detail'; id: string; back: View }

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

/** Symbol einer App; ohne Symbol vom Server ein farbiges Feld mit dem Anfangsbuchstaben. */
export function AppIcon({ app, size = 40 }: { app: Pick<AppInfo, 'id' | 'label'>; size?: number }) {
  const [failed, setFailed] = useState(false)
  const style = { width: size, height: size, borderRadius: Math.round(size * 0.24) }
  if (failed) {
    const hue = [...app.id].reduce((h, c) => (h * 31 + c.charCodeAt(0)) % 360, 0)
    return (
      <span className="app-icon letter" style={{ ...style, background: `hsl(${hue} 45% 42%)`, fontSize: size * 0.45 }}>
        {app.label[0]}
      </span>
    )
  }
  return (
    <span className="app-icon" style={style}>
      <img src={api.appIconUrl(app.id)} alt="" onError={() => setFailed(true)} />
    </span>
  )
}

/** Sortierung: verbindbare zuerst, „bald“ danach, nicht mögliche zuletzt. */
const rank = (a: AppInfo) => (a.connected || a.available !== 'no' ? 0 : a.soon ? 1 : 2)
const sorted = (list: AppInfo[]) => [...list].sort((a, b) => rank(a) - rank(b))

export function Marketplace({ bots, onClose }: { bots: Bot[]; onClose: () => void }) {
  const [apps, setApps] = useState<AppInfo[] | null>(null)
  const [view, setView] = useState<View>({ type: 'home' })
  const [query, setQuery] = useState('')
  const [waiting, setWaiting] = useState<string | null>(null)
  const [error, setError] = useState('')
  // Skill-Editor über dem Marketplace: null = zu, 'new' = neuer Skill, sonst die ID
  const [skillEdit, setSkillEdit] = useState<string | null>(null)
  const [skillRevision, setSkillRevision] = useState(0)

  const load = () => api.apps().then(setApps).catch((e) => setError(e.message))
  useEffect(() => {
    load()
  }, [])
  useEffect(() => {
    // Ist der Skill-Editor offen, schließt Escape nur ihn
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && !skillEdit && onClose()
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose, skillEdit])

  // Während die Anmeldung in einem anderen Fenster läuft: regelmäßig nachsehen, ob sie fertig ist; danach die Details öffnen,
  // damit du gleich auswählst, welche Bots die App benutzen dürfen.
  useEffect(() => {
    if (!waiting) return
    const timer = setInterval(async () => {
      const list = await api.apps().catch(() => null)
      if (!list) return
      setApps(list)
      if (list.find((a) => a.id === waiting)?.connected) {
        setView((v) => (v.type === 'detail' && v.id === waiting ? v : { type: 'detail', id: waiting, back: v }))
        setWaiting(null)
      }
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
    if (!confirm(`${app.label} entfernen? Die Bots können ${app.label} dann nicht mehr benutzen.`)) return
    await api.disconnectApp(app.id).catch((e) => setError(e.message))
    load()
  }

  const saveBots = async (app: AppInfo, botIds: string[]) => {
    setApps((list) => list?.map((a) => (a.id === app.id ? { ...a, botIds } : a)) ?? list)
    await api.setAppBots(app.id, botIds).catch((e) => setError(e.message))
  }

  const open = (app: AppInfo) => setView((v) => ({ type: 'detail', id: app.id, back: v.type === 'detail' ? v.back : v }))
  const installed = apps?.filter((a) => a.connected) ?? []

  const action = (app: AppInfo) => {
    if (app.connected) return <span className="market-added"><Icon name="check" size={14} /> Hinzugefügt</span>
    if (waiting === app.id) return <span className="muted market-state">Warte auf Anmeldung …</span>
    if (app.soon) return <span className="muted market-state" title={app.soon}>Bald</span>
    if (app.available === 'no') return <span className="muted market-state" title="Diese App lässt My Bot nicht automatisch anmelden">Nicht möglich</span>
    return (
      <button
        className="market-add"
        onClick={(e) => {
          e.stopPropagation()
          connect(app)
        }}
      >
        Hinzufügen
      </button>
    )
  }

  const card = (app: AppInfo) => (
    <div
      key={app.id}
      className={`market-card ${!app.connected && app.available === 'no' ? 'off' : ''}`}
      role="button"
      tabIndex={0}
      onClick={() => open(app)}
      onKeyDown={(e) => (e.key === 'Enter' || e.key === ' ') && e.target === e.currentTarget && (e.preventDefault(), open(app))}
    >
      <AppIcon app={app} />
      <div className="market-text">
        <strong>{app.label}</strong>
        <span>{app.description}</span>
      </div>
      {action(app)}
    </div>
  )

  const section = (title: string, list: AppInfo[], more?: View) =>
    list.length > 0 && (
      <section className="market-section" key={title}>
        <div className="market-section-head">
          <h3>{title}</h3>
          {more && list.length > PREVIEW && <button className="link" onClick={() => setView(more)}>Alle anzeigen</button>}
        </div>
        <div className="market-grid">{list.slice(0, more ? PREVIEW : undefined).map(card)}</div>
      </section>
    )

  const renderBody = () => {
    // Die Skills brauchen die App-Liste nicht und erscheinen sofort
    if (!apps) return view.type === 'installed' && !query.trim() ? <SkillList onOpen={setSkillEdit} onNew={() => setSkillEdit('new')} revision={skillRevision} /> : null
    const q = query.trim().toLowerCase()
    if (q) {
      const hits = sorted(apps.filter((a) => `${a.label} ${a.description}`.toLowerCase().includes(q)))
      return hits.length ? <div className="market-grid">{hits.map(card)}</div> : <p className="muted market-empty">Keine App gefunden.</p>
    }
    if (view.type === 'installed') {
      return (
        <>
          <section className="market-section">
            <div className="market-section-head"><h3>Installiert</h3></div>
            {installed.length ? <div className="market-grid">{installed.map(card)}</div> : <p className="muted skill-empty">Noch keine App hinzugefügt.</p>}
          </section>
          <SkillList onOpen={setSkillEdit} onNew={() => setSkillEdit('new')} revision={skillRevision} />
        </>
      )
    }
    if (view.type === 'list') {
      const list = apps.filter((a) => (view.filter === 'featured' ? a.featured : a.category === view.filter))
      return <div className="market-grid">{sorted(list).map(card)}</div>
    }
    // Für dich: verbindbare Apps, die du noch nicht hast (ohne die schon unter „Empfohlen“ gezeigten)
    const forYou = apps.filter((a) => !a.connected && !a.featured && a.available === 'yes')
    return (
      <>
        {section('Für dich', forYou.slice(0, PREVIEW))}
        {section('Empfohlen', sorted(apps.filter((a) => a.featured)), { type: 'list', title: 'Empfohlen', filter: 'featured' })}
        {HOME_CATEGORIES.map((c) => section(CATEGORY_LABEL[c], sorted(apps.filter((a) => a.category === c)), { type: 'list', title: CATEGORY_LABEL[c], filter: c }))}
      </>
    )
  }

  const detailApp = view.type === 'detail' ? apps?.find((a) => a.id === view.id) : undefined
  const titleOf = (v: View): string => (v.type === 'installed' ? 'Apps und Skills verwalten' : v.type === 'list' ? v.title : v.type === 'detail' ? titleOf(v.back) : 'Marketplace')
  const back = view.type === 'detail' ? view.back : view.type === 'home' ? null : ({ type: 'home' } as View)

  return (
    <div className="overlay" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="dialog market" role="dialog" aria-label="Marketplace">
        <div className="market-head">
          {back && (
            <button className="market-back" onClick={() => setView(back)} aria-label="Zurück"><Icon name="back" size={18} /></button>
          )}
          <h2>{titleOf(view)}</h2>
          <span className="grow" />
          {view.type !== 'installed' && !detailApp && (
            <button className="market-installed" onClick={() => setView({ type: 'installed' })}>
              {installed.length > 0 && (
                <span className="market-stack">
                  {installed.slice(0, 4).map((a) => <AppIcon key={a.id} app={a} size={20} />)}
                </span>
              )}
              {installed.length} installiert <span className="market-chev">›</span>
            </button>
          )}
          <button className="market-close" onClick={onClose} aria-label="Schließen"><Icon name="close" size={16} /></button>
        </div>

        {!detailApp && (
          <div className="market-search">
            <span className="market-search-icon" aria-hidden><Icon name="search" size={16} /></span>
            <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Apps suchen" aria-label="Apps suchen" />
          </div>
        )}
        {error && <div className="banner">{error}</div>}

        <div className="market-body">
          {!apps && !error && view.type !== 'installed' && <p className="muted market-empty">Lade …</p>}
          {detailApp ? (
            <AppDetail app={detailApp} bots={bots} waiting={waiting === detailApp.id} onConnect={() => connect(detailApp)} onDisconnect={() => disconnect(detailApp)} onBots={(ids) => saveBots(detailApp, ids)} />
          ) : (
            renderBody()
          )}
        </div>
      </div>
      {skillEdit && (
        <SkillEditor
          skillId={skillEdit === 'new' ? null : skillEdit}
          bots={bots}
          onClose={() => {
            setSkillEdit(null)
            setSkillRevision((n) => n + 1)
          }}
        />
      )}
    </div>
  )
}

function AppDetail(props: { app: AppInfo; bots: Bot[]; waiting: boolean; onConnect: () => void; onDisconnect: () => void; onBots: (botIds: string[]) => void }) {
  const { app, bots } = props
  const toggle = (botId: string) => props.onBots(app.botIds.includes(botId) ? app.botIds.filter((id) => id !== botId) : [...app.botIds, botId])
  const all = app.botIds.length >= bots.length

  return (
    <div className="market-detail">
      <div className="market-detail-top">
        <AppIcon app={app} size={56} />
        <div className="market-text">
          <strong>{app.label}</strong>
          <span>{app.description}</span>
        </div>
        {app.connected ? (
          <button className="pill-btn" onClick={props.onDisconnect}>Entfernen</button>
        ) : app.soon || app.available === 'no' ? null : (
          <button className="market-add" onClick={props.onConnect} disabled={props.waiting}>{props.waiting ? 'Warte auf Anmeldung …' : 'Hinzufügen'}</button>
        )}
      </div>

      {app.soon && <p className="muted">{app.soon}.</p>}
      {!app.connected && !app.soon && app.available === 'no' && (
        <p className="muted">{app.label} lässt My Bot nicht automatisch anmelden (der Anbieter erlaubt das nur für eigens freigeschaltete Programme). Sobald sich das ändert, erscheint hier „Hinzufügen“.</p>
      )}
      {!app.connected && !app.soon && app.available !== 'no' && (
        <p className="muted">Beim Hinzufügen öffnet sich die Anmeldeseite von {app.label} im Browser. Danach wählst du hier, welche Bots {app.label} benutzen dürfen. Gilt für alle Bots, egal ob Claude, ChatGPT oder Google.</p>
      )}
      {app.error && (
        <div className="banner">
          {app.error} <button className="link" onClick={props.onConnect}>Neu verbinden</button>
        </div>
      )}

      {app.connected && <ToolSwitches app={app} />}

      {app.skills.length > 0 && (
        <div className="market-bots">
          <div className="market-section-head">
            <h3>{app.skills.length} {app.skills.length === 1 ? 'Skill' : 'Skills'}</h3>
          </div>
          <p className="muted app-skills-hint">{app.connected ? 'Im Chat mit / starten; Bots mit Zugriff nutzen sie auch von selbst.' : `Kommen mit, sobald ${app.label} verbunden ist.`}</p>
          <div className="skill-list">
            {app.skills.map((s) => (
              <div key={s.slug} className="skill-row static">
                <span className="skill-badge small"><SkillIcon /></span>
                <span className="skill-head-text">
                  <strong>{s.name}</strong>
                  <span className="muted">/{s.slug} · {s.description}</span>
                </span>
              </div>
            ))}
          </div>
        </div>
      )}

      {app.connected && (
        <div className="market-bots">
          <div className="market-section-head">
            <h3>{app.botIds.length ? `Dürfen ${app.label} benutzen` : `Noch kein Bot darf ${app.label} benutzen`}</h3>
            {bots.length > 0 && <button className="link" onClick={() => props.onBots(all ? [] : bots.map((b) => b.id))}>{all ? 'Keiner' : 'Alle'}</button>}
          </div>
          {bots.length === 0 && <p className="muted">Lege zuerst einen Bot an.</p>}
          <div className="app-bot-list">
            {bots.map((b) => (
              <button key={b.id} className={`app-bot ${app.botIds.includes(b.id) ? 'on' : ''}`} onClick={() => toggle(b.id)} aria-pressed={app.botIds.includes(b.id)}>
                <Avatar bot={b} size={18} />
                {b.name}
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  )
}

/**
 * Werkzeuge einer App mit einem Schalter je Werkzeug (wie bei Grok Bot „30 von 30 aktiviert“). Abgeschaltete Werkzeuge sieht
 * kein Bot, und Aufrufe werden abgewiesen. „Nur lesen“ lässt alles an, was laut App nichts verändert.
 */
function ToolSwitches({ app }: { app: AppInfo }) {
  const [tools, setTools] = useState<AppTool[] | null>(null)
  const [open, setOpen] = useState(false)
  const [error, setError] = useState('')
  useEffect(() => {
    api.appTools(app.id).then(setTools).catch((e: Error) => setError(e.message))
  }, [app.id])

  const save = (next: AppTool[]) => {
    setTools(next)
    setError('')
    api.setAppTools(app.id, next.filter((t) => !t.enabled).map((t) => t.name)).catch((e: Error) => setError(e.message))
  }
  const on = tools?.filter((t) => t.enabled).length ?? 0
  return (
    <div className="market-bots">
      <div className="market-section-head">
        <h3>Werkzeuge</h3>
        {tools && tools.length > 0 && (
          <span className="tool-quick">
            {tools.some((t) => t.readOnly) && <button className="link" onClick={() => save(tools.map((t) => ({ ...t, enabled: t.readOnly })))}>Nur lesen</button>}
            <button className="link" onClick={() => save(tools.map((t) => ({ ...t, enabled: true })))}>Alle</button>
          </span>
        )}
      </div>
      {error && <p className="muted">{error}</p>}
      {!tools && !error && <p className="muted">Lade …</p>}
      {tools && tools.length > 0 && (
        <div className="tool-card">
          <button className="tool-card-head" onClick={() => setOpen(!open)} aria-expanded={open}>
            <span>{on} von {tools.length} aktiviert</span>
            <span className={`chev ${open ? '' : 'closed'}`}>⌄</span>
          </button>
          {open &&
            tools.map((t) => (
              <label key={t.name} className="tool-row" title={t.description}>
                <span className="tool-text">
                  <span>{t.title}</span>
                  <span className="muted">{t.readOnly ? 'liest nur' : 'kann ändern'}{t.title !== t.name ? ` · ${t.name}` : ''}</span>
                </span>
                <input
                  type="checkbox"
                  className="switch"
                  checked={t.enabled}
                  onChange={() => save(tools.map((x) => (x.name === t.name ? { ...x, enabled: !x.enabled } : x)))}
                />
              </label>
            ))}
        </div>
      )}
    </div>
  )
}
