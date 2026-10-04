import { useEffect, useState } from 'react'
import { api, botFileUrl, type Bot, type Conversation, type ProviderInfo, type WorkspaceFile } from './api'
import { Avatar, GroupAvatar } from './Avatar'
import { BotForm } from './BotForm'
import { ComputerTab } from './ComputerTab'
import { RoutinesTab } from './RoutinesTab'

type Tab = 'details' | 'library' | 'computer' | 'members'

const formatSize = (n: number) => (n < 1024 ? `${n} B` : n < 1024 ** 2 ? `${(n / 1024).toFixed(1)} KB` : `${(n / 1024 ** 2).toFixed(1)} MB`)

interface Props {
  conversation: Conversation
  bots: Bot[]
  providers: ProviderInfo[]
  onClose: () => void
  onChanged: () => void
  onDeleted: () => void
  /** Zählt hoch, sobald der Server Änderungen meldet. */
  revision: number
}

/** Rechtes Panel: bei Bots Details · Bibliothek · Computer, bei Gruppen Details · Bibliothek · Mitglieder. */
export function RightPanel({ conversation, bots, providers, onClose, onChanged, onDeleted, revision }: Props) {
  const [tab, setTab] = useState<Tab>('details')
  const members = conversation.botIds.map((id) => bots.find((b) => b.id === id)).filter((b): b is Bot => !!b)
  const bot = conversation.kind === 'dm' ? members[0] : undefined
  const tabs: [Tab, string][] = bot
    ? [['details', 'Details'], ['library', 'Bibliothek'], ['computer', 'Computer']]
    : [['details', 'Details'], ['library', 'Bibliothek'], ['members', 'Mitglieder']]

  return (
    <aside className="right">
      <div className="right-top">
        <button className="circle" title="Details ausblenden" onClick={onClose}>▥</button>
      </div>

      <div className="right-head">
        {bot ? <Avatar bot={bot} size={72} /> : <GroupAvatar bots={members} size={72} />}
        <h2>{conversation.title}</h2>
        <span className="muted">{bot ? bot.role || 'Teammate' : `${members.length} Teammates`}</span>
      </div>

      <div className="tabs">
        {tabs.map(([id, label]) => (
          <button key={id} className={tab === id ? 'on' : ''} onClick={() => setTab(id)}>{label}</button>
        ))}
      </div>

      <div className="right-body">
        {bot && tab === 'details' && (
          <div className="details">
            <section>
              <h4>Routinen</h4>
              <RoutinesTab botId={bot.id} revision={revision} />
            </section>
            <section>
              <h4>Einstellungen</h4>
              <BotForm key={bot.id} bot={bot} providers={providers} onSaved={onChanged} onDeleted={onDeleted} />
            </section>
          </div>
        )}
        {!bot && tab === 'details' && <GroupDetails conversation={conversation} onChanged={onChanged} onDeleted={onDeleted} />}
        {tab === 'library' && <Library botId={bot?.id} revision={revision} />}
        {bot && tab === 'computer' && (
          <ComputerTab bot={bot} revision={revision} />
        )}
        {!bot && tab === 'members' && (
          <div className="member-list">
            {members.map((m) => (
              <div key={m.id} className="member">
                <Avatar bot={m} size={30} />
                <strong>{m.name}</strong>
                {m.role && <span className="pill">{m.role}</span>}
              </div>
            ))}
          </div>
        )}
      </div>
    </aside>
  )
}

function GroupDetails({ conversation, onChanged, onDeleted }: { conversation: Conversation; onChanged: () => void; onDeleted: () => void }) {
  const [title, setTitle] = useState(conversation.title)
  const [saved, setSaved] = useState(false)
  const [error, setError] = useState('')

  const save = async () => {
    setError('')
    try {
      await api.patchChat(conversation.id, { title })
      setSaved(true)
      setTimeout(() => setSaved(false), 1500)
      onChanged()
    } catch (e) {
      setError((e as Error).message)
    }
  }

  const remove = async () => {
    if (!confirm(`Gruppe „${conversation.title}“ löschen? Die Teammates bleiben erhalten.`)) return
    await api.deleteChat(conversation.id)
    onDeleted()
  }

  return (
    <div className="form">
      <label>Name der Gruppe<input value={title} onChange={(e) => setTitle(e.target.value)} maxLength={60} /></label>
      {error && <div className="banner">{error}</div>}
      <div className="actions">
        <button className="danger" onClick={remove}>Löschen</button>
        <span className="grow" />
        <button disabled={!title.trim() || title === conversation.title} onClick={save}>{saved ? 'Gespeichert ✓' : 'Speichern'}</button>
      </div>
    </div>
  )
}

/** Dateien eines Bots; ohne botId der gemeinsame Ordner aller Teammates (Gruppen). */
function Library({ botId, revision }: { botId?: string; revision: number }) {
  const [files, setFiles] = useState<WorkspaceFile[] | null>(null)
  useEffect(() => {
    ;(botId ? api.files(botId) : api.sharedFiles()).then(setFiles).catch(() => setFiles([]))
  }, [botId, revision])

  if (!files) return <p className="muted">Lade …</p>
  if (files.length === 0) {
    return (
      <p className="muted">
        {botId ? 'Noch keine Dateien. Dateien, die dieser Teammate erstellt, erscheinen hier.' : 'Noch keine gemeinsamen Dateien. Teammates können sie im Ordner /shared ablegen.'}
      </p>
    )
  }
  return (
    <ul className="files">
      {files.map((f) => (
        <li key={f.path}>
          {botId ? (
            <a className="file-name" href={botFileUrl(botId, f.path)} download={f.path.split('/').pop()} title="Herunterladen">{f.path}</a>
          ) : (
            <span className="file-name">{f.path}</span>
          )}
          <span className="muted">{formatSize(f.size)}</span>
        </li>
      ))}
    </ul>
  )
}
