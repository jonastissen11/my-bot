import { useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import type { Bot } from './api'
import { Avatar } from './Avatar'

// Kleine Dialoge, die überall gebraucht werden. Die Einstellungen (Dialogs.tsx) laden erst, wenn man sie öffnet.

export function Modal(props: { title: string; onClose: () => void; children: ReactNode }) {
  // direkt in <body>, damit kein Elternteil den Dialog abschneidet (z. B. die ausgeblendeten Ränder im rechten Panel)
  return createPortal(
    <div className="overlay" onMouseDown={(e) => e.target === e.currentTarget && props.onClose()}>
      <div className="dialog" role="dialog" aria-label={props.title}>
        <h2>{props.title}</h2>
        {props.children}
      </div>
    </div>,
    document.body,
  )
}

export function GroupDialog(props: { bots: Bot[]; onClose: () => void; onCreate: (botIds: string[], title: string) => void }) {
  const [selected, setSelected] = useState<string[]>([])
  const [title, setTitle] = useState('')
  const toggle = (id: string) => setSelected((s) => (s.includes(id) ? s.filter((x) => x !== id) : [...s, id]))

  return (
    <Modal title="Neue Gruppe" onClose={props.onClose}>
      <label className="field">
        Name (optional)
        <input value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Leer = Namen der Teammates" />
      </label>
      <p className="muted">Wähle mindestens zwei Teammates. Mit @Name sprichst du einen gezielt an, und sie können sich gegenseitig ansprechen.</p>
      <div className="pick-list">
        {props.bots.map((b) => (
          <label key={b.id} className="check">
            <input type="checkbox" checked={selected.includes(b.id)} onChange={() => toggle(b.id)} />
            <Avatar bot={b} size={32} />
            <strong>{b.name}</strong>
            <span className="muted">{b.role || b.provider}</span>
          </label>
        ))}
      </div>
      <div className="actions">
        <span className="grow" />
        <button className="secondary" onClick={props.onClose}>Abbrechen</button>
        <button disabled={selected.length < 2} onClick={() => props.onCreate(selected, title)}>Gruppe erstellen</button>
      </div>
    </Modal>
  )
}

/** Kleiner Dialog mit einem Textfeld (Bereich anlegen, umbenennen). */
export function PromptDialog(props: {
  title: string
  label: string
  initial?: string
  confirm: string
  onClose: () => void
  onSubmit: (value: string) => void
}) {
  const [value, setValue] = useState(props.initial ?? '')
  const submit = () => value.trim() && props.onSubmit(value.trim())
  return (
    <Modal title={props.title} onClose={props.onClose}>
      <label className="field">
        {props.label}
        <input value={value} autoFocus onChange={(e) => setValue(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && submit()} />
      </label>
      <div className="actions">
        <span className="grow" />
        <button className="secondary" onClick={props.onClose}>Abbrechen</button>
        <button disabled={!value.trim()} onClick={submit}>{props.confirm}</button>
      </div>
    </Modal>
  )
}
