import { useEffect, useState } from 'react'
import { api, type Bot, type ProviderInfo } from './api'
import { LookPicker } from './BotHeader'
import { modelLabel } from './ModelPicker'

/** Formular für Anweisungen und Gedächtnis (Name, Label und Aussehen ändert man oben im Panel, das Modell im Chat mit /model); ohne `bot` legt es einen neuen Bot an, dann mit Name, Label und Aussehen. */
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
  const [shape, setShape] = useState(bot?.shape ?? '')
  const [memory, setMemory] = useState('')
  // Stand beim Laden: Gespeichert wird nur, was Jonas hier geändert hat. Sonst überschriebe „Speichern“ mit dem alten Stand,
  // was der Bot sich inzwischen gemerkt oder beim Kennenlernen als Anweisungen festgehalten hat.
  const [loadedMemory, setLoadedMemory] = useState('')
  const [loadedInstructions, setLoadedInstructions] = useState(bot?.instructions ?? '')
  const [error, setError] = useState('')
  const [saved, setSaved] = useState(false)

  useEffect(() => {
    if (bot)
      api
        .memory(bot.id)
        .then((m) => {
          setMemory(m.content)
          setLoadedMemory(m.content)
        })
        .catch(() => {})
  }, [bot?.id])

  // Neue Anweisungen vom Bot übernehmen, solange hier nichts bearbeitet ist
  useEffect(() => {
    if (!bot || instructions !== loadedInstructions) return
    setInstructions(bot.instructions)
    setLoadedInstructions(bot.instructions)
  }, [bot?.instructions])

  const previewBot = { id: bot?.id ?? 'neu', color, shape, avatar: bot?.avatar }

  const save = async () => {
    setError('')
    try {
      const data = { name, role, instructions, color, shape }
      if (bot) {
        // nur die Anweisungen: Name, Label und Aussehen speichert der Kopf des Panels selbst
        const updated = instructions !== loadedInstructions ? await api.updateBot(bot.id, { instructions }) : bot
        setLoadedInstructions(instructions)
        if (memory !== loadedMemory) {
          const current = (await api.memory(bot.id)).content
          if (current !== loadedMemory && !confirm(`${bot.name} hat sich inzwischen etwas Neues gemerkt. Trotzdem deine Fassung speichern? (Das Neue geht dann verloren.)`)) {
            setMemory(current)
            setLoadedMemory(current)
            return
          }
          await api.saveMemory(bot.id, memory)
          setLoadedMemory(memory)
        }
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
      {/* Beim vorhandenen Bot stehen Name, Label und Aussehen oben im Kopf des Panels */}
      {!bot && <label>Name<input value={name} onChange={(e) => setName(e.target.value)} maxLength={40} autoFocus /></label>}
      {!bot && <label>Label<input value={role} onChange={(e) => setRole(e.target.value)} maxLength={40} placeholder="z. B. Recherche, Trainer, Sekretärin" /></label>}
      <label>
        Anweisungen
        <textarea value={instructions} onChange={(e) => setInstructions(e.target.value)} rows={4} placeholder="Wie soll sich dieser Teammate verhalten?" />
      </label>

      {bot && (
        <button
          type="button"
          className={`pill-btn primary-toggle ${bot.primary ? 'on' : ''}`}
          title="Der Hauptbot ist deine erste Anlaufstelle und denkt mit (Einstellungen → Hauptbot)"
          onClick={() => api.saveSettings({ primaryBotId: bot.primary ? null : bot.id }).then(() => props.onSaved(bot)).catch((e: Error) => setError(e.message))}
        >
          {bot.primary ? '★ Hauptbot' : '☆ Als Hauptbot festlegen'}
        </button>
      )}

      {bot && (
        <p className="muted form-hint">
          Modell: <strong>{modelLabel(bot, providers)}</strong> · wechseln im Chat mit <code>/model</code>
        </p>
      )}

      {!bot && (
        <div className="look-field">
          <span className="muted">Aussehen</span>
          <LookPicker look={previewBot} onShape={setShape} onColor={setColor} />
        </div>
      )}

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
