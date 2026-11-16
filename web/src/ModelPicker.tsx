import { useEffect, useState } from 'react'
import { Icon } from './icons'
import { api, type Bot, type ProviderInfo } from './api'
import { Avatar } from './Avatar'

/** Lesbarer Name des Modells, mit dem ein Bot gerade arbeitet (z. B. „Claude Sonnet 5.5“). */
export function modelLabel(bot: Bot, providers: ProviderInfo[]): string {
  const p = providers.find((x) => x.id === bot.provider)
  const m = p?.models.find((x) => x.id === bot.model)
  if (m) return m.label
  return bot.model || `${p?.label ?? bot.provider}, Standard`
}

interface Option {
  provider: ProviderInfo
  id: string
  label: string
}

/**
 * Menü über dem Eingabefeld, geöffnet mit „/model“: zeigt das aktuelle Modell und wechselt es.
 * Im Gruppenchat wird zuerst der Bot gewählt. Bedienbar mit Maus oder ↑ ↓ Enter, Esc schließt.
 */
export function ModelPicker(props: { bots: Bot[]; onClose: () => void; onChanged: (bot: Bot, label: string) => void }) {
  const [providers, setProviders] = useState<ProviderInfo[] | null>(null)
  const [error, setError] = useState('')
  const [bot, setBot] = useState<Bot | null>(props.bots.length === 1 ? props.bots[0] : null)
  const [active, setActive] = useState(0)

  useEffect(() => {
    api.providers().then(setProviders).catch((e) => setError(e.message))
  }, [])

  const options: Option[] = (providers ?? []).flatMap((p) => p.models.map((m) => ({ provider: p, id: m.id, label: m.label })))
  const isCurrent = (o: Option) => !!bot && o.provider.id === bot.provider && o.id === bot.model
  const count = bot ? options.length : props.bots.length

  // Beim Öffnen der Modellliste das aktuelle Modell vorauswählen
  useEffect(() => {
    if (!bot) return setActive(0)
    const i = options.findIndex(isCurrent)
    setActive(i >= 0 ? i : 0)
  }, [bot?.id, providers])

  const choose = async (o: Option) => {
    if (!bot) return
    if (isCurrent(o)) return props.onClose()
    try {
      const updated = await api.updateBot(bot.id, { provider: o.provider.id, model: o.id })
      props.onChanged(updated, o.label)
    } catch (e) {
      setError((e as Error).message)
    }
  }

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (['Escape', 'ArrowDown', 'ArrowUp', 'Enter'].includes(e.key)) e.stopPropagation() // nicht an das Eingabefeld weiterreichen
      if (e.key === 'Escape') {
        e.preventDefault()
        if (bot && props.bots.length > 1) setBot(null)
        else props.onClose()
      } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault()
        if (count) setActive((a) => (a + (e.key === 'ArrowDown' ? 1 : count - 1)) % count)
      } else if (e.key === 'Enter') {
        e.preventDefault()
        if (!bot) setBot(props.bots[active] ?? null)
        else if (options[active]) choose(options[active])
      }
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  })

  return (
    <div className="model-picker" role="dialog" aria-label="Modell wechseln">
      <div className="model-picker-head">
        <strong>{bot ? `Modell für ${bot.name}` : 'Für welchen Bot?'}</strong>
        {bot && providers && <span className="muted">Aktuell: {modelLabel(bot, providers)}</span>}
        <span className="grow" />
        <button className="icon" onClick={props.onClose} title="Schließen (Esc)" aria-label="Schließen"><Icon name="close" size={16} /></button>
      </div>
      {error && <div className="banner">{error}</div>}
      <div className="model-picker-list">
        {!bot &&
          props.bots.map((b, i) => (
            <button key={b.id} className={`model-option ${i === active ? 'active' : ''}`} onMouseEnter={() => setActive(i)} onClick={() => setBot(b)}>
              <Avatar bot={b} size={22} />
              <span className="grow">{b.name}</span>
              <span className="muted">{providers ? modelLabel(b, providers) : ''}</span>
            </button>
          ))}
        {bot && !providers && !error && <div className="muted model-picker-empty">Lade Modelle …</div>}
        {bot &&
          options.map((o, i) => (
            <div key={`${o.provider.id}:${o.id}`}>
              {(i === 0 || options[i - 1].provider.id !== o.provider.id) && <div className="model-group">{o.provider.label}</div>}
              <button className={`model-option ${i === active ? 'active' : ''}`} onMouseEnter={() => setActive(i)} onClick={() => choose(o)}>
                <span className="grow">{o.label}</span>
                {isCurrent(o) && <span className="model-check"><Icon name="check" size={16} /></span>}
              </button>
            </div>
          ))}
      </div>
    </div>
  )
}
