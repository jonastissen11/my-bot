import { useEffect, useRef, useState, type ReactNode } from 'react'
import { api, type Bot } from './api'
import { Avatar, PALETTE, SHAPES, botColor } from './Avatar'
import { Icon } from './icons'

type Look = { id: string; color: string; shape: string; avatar?: string }

/** Auswahl von Form und Farbe (wie bei Grok Bot); `extra` steht zwischen Formen und Farben, z. B. „Eigenes Bild …“. */
export function LookPicker({ look, onShape, onColor, extra }: { look: Look; onShape: (id: string) => void; onColor: (c: string) => void; extra?: ReactNode }) {
  const color = botColor(look)
  return (
    <div className="look" role="group" aria-label="Aussehen">
      <div className="shapes">
        {SHAPES.map((s) => (
          <button key={s.id} type="button" className={`shape ${look.shape === s.id ? 'on' : ''}`} title={s.label} onClick={() => onShape(s.id)}>
            <Avatar bot={{ ...look, avatar: undefined, shape: s.id }} size={34} />
          </button>
        ))}
      </div>
      {extra}
      <div className="swatches">
        {PALETTE.map((c) => (
          <button key={c} type="button" className={`swatch ${color === c ? 'on' : ''}`} style={{ background: c }} onClick={() => onColor(c)} title={c} />
        ))}
        <label className={`swatch custom ${!PALETTE.includes(color) ? 'on' : ''}`} title="Eigene Farbe" style={{ background: PALETTE.includes(color) ? undefined : color }}>
          <input type="color" value={color} onChange={(e) => onColor(e.target.value)} />
        </label>
      </div>
    </div>
  )
}

/** Eigenes Bild: mittig quadratisch zuschneiden und auf 256 Pixel verkleinern. */
async function squarePhoto(file: File): Promise<Blob> {
  const img = await createImageBitmap(file)
  const side = Math.min(img.width, img.height)
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = 256
  canvas.getContext('2d')!.drawImage(img, (img.width - side) / 2, (img.height - side) / 2, side, side, 0, 0, 256, 256)
  const blob = await new Promise<Blob | null>((r) => canvas.toBlob(r, 'image/png'))
  if (!blob) throw new Error('Das Bild konnte nicht verarbeitet werden')
  return blob
}

/**
 * Kopf im rechten Panel wie bei Grok Bot: Name und Label direkt anklicken und bearbeiten,
 * ein Klick auf die Figur klappt Form, Farbe und eigenes Bild auf. Alles speichert sofort.
 */
export function BotHeader({ bot, onSaved }: { bot: Bot; onSaved: () => void }) {
  const [name, setName] = useState(bot.name)
  const [role, setRole] = useState(bot.role)
  const [look, setLook] = useState({ color: bot.color, shape: bot.shape })
  const [lookOpen, setLookOpen] = useState(false)
  const [error, setError] = useState('')
  const lookTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)

  // Änderungen von außen übernehmen (z. B. vom Server oder aus einem anderen Fenster)
  useEffect(() => setName(bot.name), [bot.id, bot.name])
  useEffect(() => setRole(bot.role), [bot.id, bot.role])
  useEffect(() => setLook({ color: bot.color, shape: bot.shape }), [bot.id, bot.color, bot.shape])
  useEffect(() => setLookOpen(false), [bot.id])
  useEffect(() => () => clearTimeout(lookTimer.current), [])

  const save = async (data: Partial<Bot>) => {
    setError('')
    try {
      await api.updateBot(bot.id, data)
      onSaved()
    } catch (e) {
      setError((e as Error).message)
    }
  }

  const saveName = () => {
    const n = name.trim()
    if (!n) return setName(bot.name) // leerer Name geht nicht, dann bleibt der alte
    if (n !== bot.name) save({ name: n })
  }
  const saveRole = () => {
    if (role.trim() !== bot.role) save({ role: role.trim() })
  }

  /** Farbe und Form: sofort anzeigen, kurz gesammelt speichern (der Farbregler meldet beim Ziehen sehr oft). */
  const changeLook = (patch: Partial<typeof look>) => {
    const next = { ...look, ...patch }
    setLook(next)
    clearTimeout(lookTimer.current)
    lookTimer.current = setTimeout(() => save(next), 350)
  }

  const pickPhoto = async (file: File | undefined) => {
    if (!file) return
    setError('')
    try {
      await api.uploadAvatar(bot.id, await squarePhoto(file))
      onSaved()
    } catch (e) {
      setError(e instanceof Error && e.name !== 'InvalidStateError' ? e.message : 'Das ist kein Bild, das ich öffnen kann')
    }
  }

  // Enter speichert (verlässt das Feld), Escape verwirft
  const keys = (reset: () => void) => (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter') e.currentTarget.blur()
    if (e.key === 'Escape') {
      reset()
      setTimeout(() => (e.target as HTMLInputElement).blur())
    }
  }

  const preview = { id: bot.id, ...look, avatar: bot.avatar }
  return (
    <div className="right-head bot-head">
      <button
        type="button"
        className={`avatar-edit ${lookOpen ? 'on' : ''}`}
        title="Aussehen ändern"
        aria-expanded={lookOpen}
        onClick={() => setLookOpen(!lookOpen)}
      >
        <Avatar bot={preview} size={72} />
        <span className="avatar-pen" aria-hidden><Icon name="pen" size={13} /></span>
      </button>

      <input
        className="inline-edit inline-name"
        value={name}
        maxLength={40}
        aria-label="Name"
        title="Name ändern"
        onChange={(e) => setName(e.target.value)}
        onBlur={saveName}
        onKeyDown={keys(() => setName(bot.name))}
      />
      <input
        className="inline-edit inline-label"
        value={role}
        maxLength={40}
        aria-label="Label"
        title="Label ändern, z. B. Recherche, Trainer, Sekretärin"
        placeholder="Label hinzufügen"
        onChange={(e) => setRole(e.target.value)}
        onBlur={saveRole}
        onKeyDown={keys(() => setRole(bot.role))}
      />

      {lookOpen && (
        <div className="look-pop">
          <LookPicker
            look={preview}
            onShape={(shape) => changeLook({ shape })}
            onColor={(color) => changeLook({ color })}
            extra={
              <div className="photo-row">
                <label className="pill-btn" title="Eigenes Bild statt der Figur">
                  Eigenes Bild …
                  <input type="file" accept="image/png,image/jpeg,image/webp,image/gif" onChange={(e) => { pickPhoto(e.target.files?.[0]); e.target.value = '' }} />
                </label>
                {bot.avatar && (
                  <button type="button" className="pill-btn" onClick={() => api.removeAvatar(bot.id).then(onSaved).catch((e: Error) => setError(e.message))}>
                    Zur Figur zurück
                  </button>
                )}
              </div>
            }
          />
        </div>
      )}
      {error && <div className="banner">{error}</div>}
    </div>
  )
}
