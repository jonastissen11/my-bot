import { useEffect, useState } from 'react'
import { api, type Bot, type ProviderInfo } from './api'
import { PALETTE, botColor } from './Avatar'
import { modelLabel } from './ModelPicker'

/** Formular für Name, Rolle, Anweisungen und Farbe (das Modell wechselt man im Chat mit /model); ohne `bot` legt es einen neuen Bot an. */
export function BotForm(props: {
  bot: Bot | null
  providers: ProviderInfo[]
  onSaved: (bot: Bot & { chatId?: string }) => void
  onDeleted?: () => void
  onCancel?: () => void
}) {
  const { bot, providers } = props
  const firstModel = (providerId: string) => providers.find((p) => p.id === providerId)?.models[0]?.id ?? ''
  const [name, setName] = useState(bot?.name ?? '')
  const [role, setRole] = useState(bot?.role ?? '')
  const [instructions, setInstructions] = useState(bot?.instructions ?? '')
  const [color, setColor] = useState(bot?.color ?? '')
  const [memory, setMemory] = useState('')
  const [error, setError] = useState('')
  const [saved, setSaved] = useState(false)

  useEffect(() => {
    if (bot) api.memory(bot.id).then((m) => setMemory(m.content)).catch(() => {})
  }, [bot?.id])

  const previewBot = { id: bot?.id ?? 'neu', color }

  const save = async () => {
    setError('')
    try {
      const data = { name, role, instructions, color }
      if (bot) {
        const updated = await api.updateBot(bot.id, data)
        await api.saveMemory(bot.id, memory)
        setSaved(true)
        setTimeout(() => setSaved(false), 1500)
        props.onSaved(updated)
      } else {
        // Neue Bots starten mit dem ersten Modell des ersten Anbieters; wechseln im Chat mit /model
        const provider = providers[0]?.id ?? 'claude'
        props.onSaved(await api.createBot({ ...data, provider, model: firstModel(provider) }))
      }
    } catch (e) {
      setError((e as Error).message)
    }
  }

  const remove = async () => {
    if (!bot || !confirm(`„${bot.name}“ samt Chat und Gedächtnis wirklich löschen?`)) return
    await api.deleteBot(bot.id)
    props.onDeleted?.()
  }

  return (
    <div className="form">
      <label>Name<input value={name} onChange={(e) => setName(e.target.value)} maxLength={40} autoFocus={!bot} /></label>
      <label>Rolle<input value={role} onChange={(e) => setRole(e.target.value)} placeholder="z. B. Recherche, Trainer, Sekretärin" /></label>
      <label>
        Anweisungen
        <textarea value={instructions} onChange={(e) => setInstructions(e.target.value)} rows={4} placeholder="Wie soll sich dieser Teammate verhalten?" />
      </label>

      {bot && (
        <p className="muted form-hint">
          Modell: <strong>{modelLabel(bot, providers)}</strong> · wechseln im Chat mit <code>/model</code>
        </p>
      )}

      <div className="swatches" role="group" aria-label="Farbe">
        <span className="muted">Farbe</span>
        {PALETTE.map((c) => (
          <button key={c} type="button" className={`swatch ${botColor(previewBot) === c ? 'on' : ''}`} style={{ background: c }} onClick={() => setColor(c)} title={c} />
        ))}
      </div>

      {bot && (
        <label>
          Gedächtnis
          <textarea value={memory} onChange={(e) => setMemory(e.target.value)} rows={6} placeholder="Der Teammate ergänzt das selbst. Hier kannst du es korrigieren." />
        </label>
      )}

      {error && <div className="banner">{error}</div>}
      <div className="actions">
        {bot && <button className="danger" onClick={remove}>Löschen</button>}
        <span className="grow" />
        {props.onCancel && <button className="secondary" onClick={props.onCancel}>Abbrechen</button>}
        <button onClick={save}>{saved ? 'Gespeichert ✓' : bot ? 'Speichern' : 'Anlegen'}</button>
      </div>
    </div>
  )
}
