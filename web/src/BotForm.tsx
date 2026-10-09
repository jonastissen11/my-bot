import { useEffect, useState } from 'react'
import { api, type Bot, type ProviderInfo } from './api'
import { Avatar, PALETTE, SHAPES, botColor } from './Avatar'
import { modelLabel } from './ModelPicker'

/** Formular für Name, Rolle, Anweisungen, Farbe und Form (das Modell wechselt man im Chat mit /model); ohne `bot` legt es einen neuen Bot an. */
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
  const [error, setError] = useState('')
  const [saved, setSaved] = useState(false)

  useEffect(() => {
    if (bot) api.memory(bot.id).then((m) => setMemory(m.content)).catch(() => {})
  }, [bot?.id])

  const previewBot = { id: bot?.id ?? 'neu', color, shape, avatar: bot?.avatar }

  const save = async () => {
    setError('')
    try {
      const data = { name, role, instructions, color, shape }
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

  /** Eigenes Bild: mittig quadratisch zuschneiden und auf 256 Pixel verkleinern, dann hochladen. */
  const pickPhoto = async (file: File | undefined) => {
    if (!file || !bot) return
    setError('')
    try {
      const img = await createImageBitmap(file)
      const side = Math.min(img.width, img.height)
      const canvas = document.createElement('canvas')
      canvas.width = canvas.height = 256
      canvas.getContext('2d')!.drawImage(img, (img.width - side) / 2, (img.height - side) / 2, side, side, 0, 0, 256, 256)
      const blob = await new Promise<Blob | null>((r) => canvas.toBlob(r, 'image/png'))
      if (!blob) throw new Error('Das Bild konnte nicht verarbeitet werden')
      props.onSaved(await api.uploadAvatar(bot.id, blob))
    } catch (e) {
      setError(e instanceof Error && e.name !== 'InvalidStateError' ? e.message : 'Das ist kein Bild, das ich öffnen kann')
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
      <label>Label<input value={role} onChange={(e) => setRole(e.target.value)} maxLength={40} placeholder="z. B. Recherche, Trainer, Sekretärin" /></label>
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

      <div className="look" role="group" aria-label="Aussehen">
        <span className="muted">Aussehen</span>
        <div className="shapes">
          {SHAPES.map((s) => (
            <button key={s.id} type="button" className={`shape ${shape === s.id ? 'on' : ''}`} title={s.label} onClick={() => setShape(s.id)}>
              <Avatar bot={{ ...previewBot, shape: s.id }} size={34} />
            </button>
          ))}
        </div>
        {bot && (
          <div className="photo-row">
            <label className="pill-btn" title="Eigenes Bild statt der Figur">
              Eigenes Bild …
              <input type="file" accept="image/png,image/jpeg,image/webp,image/gif" onChange={(e) => { pickPhoto(e.target.files?.[0]); e.target.value = '' }} />
            </label>
            {bot.avatar && <button type="button" className="pill-btn" onClick={() => api.removeAvatar(bot.id).then(props.onSaved).catch((e: Error) => setError(e.message))}>Zur Figur zurück</button>}
          </div>
        )}
        <div className="swatches">
          {PALETTE.map((c) => (
            <button key={c} type="button" className={`swatch ${botColor(previewBot) === c ? 'on' : ''}`} style={{ background: c }} onClick={() => setColor(c)} title={c} />
          ))}
          <label className={`swatch custom ${!PALETTE.includes(botColor(previewBot)) ? 'on' : ''}`} title="Eigene Farbe" style={{ background: PALETTE.includes(botColor(previewBot)) ? undefined : botColor(previewBot) }}>
            <input type="color" value={botColor(previewBot)} onChange={(e) => setColor(e.target.value)} />
          </label>
        </div>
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
