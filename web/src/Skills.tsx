import { useEffect, useState } from 'react'
import { Icon } from './icons'
import { createPortal } from 'react-dom'
import { api, type Bot, type Skill } from './api'

// Private Skills wie bei Grok Bot: Rezepte für wiederkehrende Aufgaben. Der Editor ist ein großer Dialog (Name, Beschreibung,
// Anweisungen, Speichern, Skill löschen); die Liste steht im Marketplace unter „Apps und Skills verwalten“.

const APP_LABELS: Record<string, string> = { gmail: 'Gmail', gcal: 'Google Kalender', gdrive: 'Google Drive', notion: 'Notion', linear: 'Linear' }
const appLabel = (id: string) => APP_LABELS[id] ?? id

export const SkillIcon = ({ size = 18 }: { size?: number }) => (
  <svg viewBox="0 0 24 24" width={size} height={size} fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round" aria-hidden>
    <path d="M12 2.5 20.5 7v10L12 21.5 3.5 17V7z" />
    <path d="M3.5 7 12 11.5 20.5 7M12 11.5v10" />
  </svg>
)

/**
 * Skill bearbeiten oder neu anlegen (skill = null). Speichern ist erst aktiv, wenn sich etwas geändert hat.
 * Als Portal an <body>, damit es über allen anderen Ebenen liegt (auch über dem Marketplace).
 */
export function SkillEditor({ skillId, bots, onClose, onBack }: { skillId: string | null; bots?: Bot[]; onClose: () => void; onBack?: () => void }) {
  const [skill, setSkill] = useState<Skill | null>(null)
  const [missing, setMissing] = useState(false)
  const [name, setName] = useState('')
  const [description, setDescription] = useState('')
  const [instructions, setInstructions] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    if (!skillId) return
    api
      .skills()
      .then((list) => {
        const s = list.find((x) => x.id === skillId)
        if (!s) return setMissing(true)
        setSkill(s)
        setName(s.name)
        setDescription(s.description)
        setInstructions(s.instructions)
      })
      .catch((e: Error) => setError(e.message))
  }, [skillId])

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && !busy && onClose()
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [busy, onClose])

  const readOnly = !!skill?.app
  const changed = readOnly ? false : skill ? name !== skill.name || description !== skill.description || instructions !== skill.instructions : !!(name.trim() && instructions.trim())
  const creator = skill?.created_by ? bots?.find((b) => b.id === skill.created_by)?.name : null

  const save = async () => {
    setBusy(true)
    setError('')
    try {
      const saved = skill ? await api.updateSkill(skill.id, { name, description, instructions }) : await api.createSkill({ name, description, instructions })
      setSkill(saved)
      setName(saved.name)
      setDescription(saved.description)
      setInstructions(saved.instructions)
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setBusy(false)
    }
  }

  const remove = async () => {
    if (!skill || !confirm(`Skill „${skill.name}“ löschen? Deine Bots können ihn danach nicht mehr verwenden.`)) return
    await api.deleteSkill(skill.id).catch((e: Error) => setError(e.message))
    ;(onBack ?? onClose)()
  }

  const title = skill?.name || (skillId ? '' : 'Neuer Skill')
  return createPortal(
    <div className="overlay skill-layer" onMouseDown={(e) => e.target === e.currentTarget && !busy && onClose()}>
      <div className="dialog skill-dialog" role="dialog" aria-label={title || 'Skill'}>
        <div className="market-head skill-top">
          {onBack ? <button className="market-back" onClick={onBack} aria-label="Zurück"><Icon name="back" size={18} /></button> : <span className="skill-top-spacer" />}
          <h2>{title}</h2>
          <button className="market-close" onClick={onClose} aria-label="Schließen"><Icon name="close" size={16} /></button>
        </div>

        {missing ? (
          <p className="muted market-empty">Diesen Skill gibt es nicht mehr.</p>
        ) : (
          <div className="skill-body">
            <div className="skill-head">
              <span className="skill-badge"><SkillIcon size={24} /></span>
              <span className="skill-head-text">
                <strong>{name || 'Neuer Skill'}</strong>
                <span className="muted">{readOnly ? `Skill der App ${appLabel(skill!.app!)}` : 'Privater Skill'}{creator ? ` · angelegt von ${creator}` : ''}{skill ? ` · im Chat mit /${skill.slug}` : ''}</span>
              </span>
              <span className="grow" />
              {skill && !readOnly && <button className="skill-delete" onClick={remove}>Skill löschen</button>}
            </div>
            <label className="field">
              Name
              <input value={name} onChange={(e) => setName(e.target.value)} maxLength={60} placeholder="z. B. Wochenbericht" readOnly={readOnly} />
            </label>
            <label className="field">
              Beschreibung
              <input value={description} onChange={(e) => setDescription(e.target.value)} maxLength={300} placeholder="Wann passt dieser Skill? Ein Satz." readOnly={readOnly} />
            </label>
            <label className="field skill-instructions">
              Anweisungen
              <textarea
                value={instructions}
                onChange={(e) => setInstructions(e.target.value)}
                readOnly={readOnly}
                placeholder={'# Zweck\nWas soll am Ende herauskommen?\n\n## Angaben\n- Was der Bot von dir braucht\n\n## Schritte\n1. …\n2. …'}
              />
            </label>
          </div>
        )}
        {error && <div className="banner">{error}</div>}
        <div className="skill-foot">
          <span className="muted grow">{!skill && !missing ? 'Du kannst auch einfach deinen Bot bitten, einen Skill für dich anzulegen.' : readOnly ? 'Kommt mit der App und lässt sich nicht ändern.' : ''}</span>
          {!missing && !readOnly && <button disabled={!changed || busy} onClick={save}>{busy ? 'Speichert …' : 'Speichern'}</button>}
        </div>
      </div>
    </div>,
    document.body,
  )
}

/** Liste der privaten Skills (im Marketplace unter „Apps und Skills verwalten“). */
export function SkillList({ onOpen, onNew, revision }: { onOpen: (id: string) => void; onNew: () => void; revision?: number }) {
  const [skills, setSkills] = useState<Skill[] | null>(null)
  useEffect(() => {
    api.skills().then(setSkills).catch(() => setSkills([]))
  }, [revision])
  return (
    <section className="market-section">
      <div className="market-section-head">
        <h3>Private Skills</h3>
        <button className="link" onClick={onNew}>+ Neuer Skill</button>
      </div>
      {skills && skills.length === 0 && <p className="muted skill-empty">Noch keine privaten Skills. Bitte deinen Bot, einen für dich zu erstellen, oder leg selbst einen an.</p>}
      <div className="skill-list">
        {skills?.map((s) => (
          <button key={s.id} className="skill-row" onClick={() => onOpen(s.id)}>
            <span className="skill-badge small"><SkillIcon /></span>
            <span className="skill-head-text">
              <strong>{s.name}</strong>
              <span className="muted">/{s.slug}{s.description ? ` · ${s.description}` : ''}</span>
            </span>
            <span className="market-chev">›</span>
          </button>
        ))}
      </div>
    </section>
  )
}
