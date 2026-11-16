import { useEffect, useState } from 'react'
import { api, botFileUrl, fileUrl, sharedFileUrl, formatBytes, type Bot, type Conversation, type LibraryFile, type PageMeta, type ProviderInfo, type WorkspaceFile } from './api'
import { PageView } from './PageView'
import { Icon } from './icons'
import { Avatar, GroupAvatar } from './Avatar'
import { BotForm } from './BotForm'
import { BotHeader } from './BotHeader'
import { ComputerTab } from './ComputerTab'
import { FileIcon, FilePreview, groupByDate, type FileRef } from './Files'
import { ChatExport } from './Export'
import { MailAddress } from './MailAddress'
import { ContextMenu } from './ContextMenu'
import { useLongPress } from './mobile'

type Tab = 'details' | 'library' | 'computer' | 'members'

interface Props {
  conversation: Conversation
  bots: Bot[]
  providers: ProviderInfo[]
  onClose: () => void
  onChanged: () => void
  onDeleted: () => void
  /** Zählt hoch, sobald der Server Änderungen meldet. */
  revision: number
  /** Ohne Reiter „Computer“ (im Hauptbot-Bereich ist er unten in der Leiste) */
  noComputer?: boolean
}

/** Rechtes Panel: bei Bots Details · Bibliothek · Computer, bei Gruppen Details · Bibliothek · Mitglieder. */
export function RightPanel({ conversation, bots, providers, onClose, onChanged, onDeleted, revision, noComputer }: Props) {
  const [tab, setTab] = useState<Tab>('details')
  const members = conversation.botIds.map((id) => bots.find((b) => b.id === id)).filter((b): b is Bot => !!b)
  const bot = conversation.kind === 'dm' ? members[0] : undefined
  const tabs: [Tab, string][] = bot
    ? [['details', 'Details'], ['library', 'Bibliothek'], ...(noComputer ? [] : [['computer', 'Computer'] as [Tab, string]])]
    : [['details', 'Details'], ['library', 'Bibliothek'], ['members', 'Mitglieder']]

  return (
    <aside className="right">
      <div className="right-top">
        <button className="circle" title="Details ausblenden" aria-label="Details ausblenden" onClick={onClose}><Icon name="close" size={18} /></button>
      </div>

      {bot ? (
        <BotHeader bot={bot} onSaved={onChanged} />
      ) : (
        <div className="right-head">
          <GroupAvatar bots={members} size={72} />
          <h2>{conversation.title}</h2>
          <span className="muted">{members.length} Teammates</span>
        </div>
      )}

      <div className="tabs">
        {tabs.map(([id, label]) => (
          <button key={id} className={tab === id ? 'on' : ''} onClick={() => setTab(id)}>{label}</button>
        ))}
      </div>

      <div className="right-body">
        {bot && tab === 'details' && (
          <div className="details">
            <MailAddress bot={bot} />
            <section>
              <h4>Chat exportieren</h4>
              <ChatExport chatId={conversation.id} />
            </section>
            <section>
              <h4>Einstellungen</h4>
              <BotForm key={bot.id} bot={bot} providers={providers} onSaved={onChanged} onDeleted={onDeleted} />
            </section>
          </div>
        )}
        {!bot && tab === 'details' && (
          <>
            <GroupDetails conversation={conversation} onChanged={onChanged} onDeleted={onDeleted} />
            <div className="details">
              <section>
                <h4>Chat exportieren</h4>
                <ChatExport chatId={conversation.id} />
              </section>
            </div>
          </>
        )}
        {tab === 'library' && <Library botId={bot?.id} chatId={conversation.id} revision={revision} bots={bots} memberIds={conversation.botIds} />}
        {bot && tab === 'computer' && (
          <ComputerTab bot={bot} />
        )}
        {!bot && tab === 'members' && <GroupMembers conversation={conversation} members={members} bots={bots} onChanged={onChanged} />}
      </div>
    </aside>
  )
}

/** Mitglieder einer Gruppe: Teammates entfernen und weitere hinzufügen. */
function GroupMembers({ conversation, members, bots, onChanged }: { conversation: Conversation; members: Bot[]; bots: Bot[]; onChanged: () => void }) {
  const [busy, setBusy] = useState('')
  const [error, setError] = useState('')
  /** Menü eines Mitglieds (Rechtsklick oder Langdruck): ersetzen oder entfernen. */
  const [menu, setMenu] = useState<{ x: number; y: number; bot: Bot } | null>(null)
  const longPress = useLongPress()
  const others = bots.filter((b) => !conversation.botIds.includes(b.id))

  const replace = async (bot: Bot, next: Bot) => {
    setError('')
    setBusy(bot.id)
    try {
      await api.replaceGroupBot(conversation.id, bot.id, next.id)
      onChanged()
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setBusy('')
    }
  }

  const change = async (bot: Bot, add: boolean) => {
    if (!add && !confirm(`${bot.name} aus der Gruppe entfernen? Der Teammate selbst und sein eigener Chat bleiben erhalten.`)) return
    setError('')
    setBusy(bot.id)
    try {
      await (add ? api.addGroupBot(conversation.id, bot.id) : api.removeGroupBot(conversation.id, bot.id))
      onChanged()
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setBusy('')
    }
  }

  return (
    <div className="details">
      {error && <div className="banner">{error}</div>}
      <section>
        <h4>In der Gruppe</h4>
        <p className="muted">Rechtsklick auf einen Teammate (am Handy lange drücken): durch anderen Bot ersetzen.</p>
        <div className="member-list">
          {members.map((m) => (
            <div
              key={m.id}
              className="member"
              title="Rechtsklick: durch anderen Bot ersetzen"
              onContextMenu={(e) => {
                e.preventDefault()
                setMenu({ x: e.clientX, y: e.clientY, bot: m })
              }}
              {...longPress.bind((x, y) => setMenu({ x, y, bot: m }))}
            >
              <Avatar bot={m} size={30} />
              <strong>{m.name}</strong>
              {m.role && <span className="pill">{m.role}</span>}
              <span className="grow" />
              <button
                className="pill-btn"
                disabled={!!busy || members.length <= 2}
                title={members.length <= 2 ? 'Eine Gruppe braucht mindestens zwei Teammates' : undefined}
                onClick={() => change(m, false)}
              >
                Entfernen
              </button>
            </div>
          ))}
        </div>
      </section>
      {menu && (
        <ContextMenu
          x={menu.x}
          y={menu.y}
          onClose={() => setMenu(null)}
          // Flache Liste statt Untermenü: passt auch am rechten Rand und am Handy
          header={<div className="menu-title">{menu.bot.name} ersetzen durch</div>}
          items={[
            ...(others.length
              ? others.map((b) => ({ label: b.name, icon: <Avatar bot={b} size={18} />, onClick: () => replace(menu.bot, b) }))
              : [{ label: 'Alle Bots sind schon in der Gruppe', icon: '' }]),
            ...(members.length > 2 ? [{ label: 'Aus der Gruppe entfernen', icon: <Icon name="close" />, danger: true, divider: true, onClick: () => change(menu.bot, false) }] : []),
          ]}
        />
      )}
      {others.length > 0 && (
        <section>
          <h4>Hinzufügen</h4>
          <div className="member-list">
            {others.map((b) => (
              <div key={b.id} className="member">
                <Avatar bot={b} size={30} />
                <strong>{b.name}</strong>
                {b.role && <span className="pill">{b.role}</span>}
                <span className="grow" />
                <button className="pill-btn" disabled={!!busy} onClick={() => change(b, true)}>Hinzufügen</button>
              </div>
            ))}
          </div>
        </section>
      )}
    </div>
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

/**
 * Bibliothek: Dateien, die Bots im Chat gezeigt haben, nach Datum (Heute, Gestern …). Antippen öffnet die Vorschau.
 * Darunter aufklappbar alles, was im Ordner liegt (beim Bot sein Arbeitsordner, bei Gruppen der gemeinsame Ordner).
 */
function Library({ botId, chatId, revision, bots, memberIds }: { botId?: string; chatId: string; revision: number; bots: Bot[]; memberIds: string[] }) {
  const [shown, setShown] = useState<LibraryFile[] | null>(null)
  // Seiten (Berichte, Dashboards): beim Einzelchat die des Bots, in Gruppen die aller Mitglieder
  const [pages, setPages] = useState<PageMeta[]>([])
  const [pageOpen, setPageOpen] = useState<string | null>(null)
  useEffect(() => {
    api.pages(botId).then((all) => setPages(botId ? all : all.filter((p) => p.bot_id && memberIds.includes(p.bot_id)))).catch(() => setPages([]))
  }, [botId, revision, memberIds.join(',')])
  const [folder, setFolder] = useState<WorkspaceFile[] | null>(null)
  const [open, setOpen] = useState(false)
  const [preview, setPreview] = useState<FileRef | null>(null)

  useEffect(() => {
    api.library(botId ? { bot: botId } : { chat: chatId }).then(setShown).catch(() => setShown([]))
  }, [botId, chatId, revision])
  useEffect(() => {
    if (open) (botId ? api.files(botId) : api.sharedFiles()).then(setFolder).catch(() => setFolder([]))
  }, [open, botId, revision])

  if (!shown) return <p className="panel-empty">Lade …</p>
  const time = (t: number) =>
    new Date(t).toLocaleString('de-DE', Date.now() - t < 86_400_000 ? { hour: '2-digit', minute: '2-digit' } : { day: 'numeric', month: 'short' })
  return (
    <div className="library">
      {pages.length > 0 && (
        <section>
          <h4>Seiten</h4>
          {pages.map((p) => (
            <button key={p.id} className="lib-row" onClick={() => setPageOpen(p.id)}>
              <span className="lib-page-icon"><Icon name="file" size={20} /></span>
              <span className="lib-text">
                <strong>{p.title}</strong>
                <span className="muted">{p.updated_by === 'user' ? 'von dir bearbeitet' : 'Seite'} · {time(p.updated_at)}</span>
              </span>
            </button>
          ))}
        </section>
      )}
      {pageOpen && <PageView pageId={pageOpen} bots={bots} onClose={() => { setPageOpen(null); api.pages(botId).then((all) => setPages(botId ? all : all.filter((p) => p.bot_id && memberIds.includes(p.bot_id)))).catch(() => {}) }} />}
      {shown.length === 0 && pages.length > 0 ? null : shown.length === 0 ? (
        <p className="panel-empty">
          {botId ? 'Dateien, die dieser Teammate erstellt und dir zeigt, erscheinen hier.' : 'Dateien, die Teammates in dieser Gruppe zeigen, erscheinen hier.'}
        </p>
      ) : (
        groupByDate(shown, (f) => f.created_at).map(([label, items]) => (
          <section key={label}>
            <h4>{label}</h4>
            {items.map((f) => (
              <button key={f.id + f.messageId} className="lib-row" onClick={() => setPreview({ name: f.name, url: fileUrl(f.id), size: f.size, mime: f.mime })}>
                <FileIcon name={f.name} size={32} />
                <span className="lib-text">
                  <strong>{f.name}</strong>
                  <span className="muted">{formatBytes(f.size)} · {time(f.created_at)}</span>
                </span>
              </button>
            ))}
          </section>
        ))
      )}

      <button className="lib-folder" onClick={() => setOpen(!open)} aria-expanded={open}>
        <span>{open ? '▾' : '▸'}</span> {botId ? 'Alles im Ordner des Bots' : 'Gemeinsamer Ordner'}
      </button>
      {open &&
        (!folder ? (
          <p className="panel-empty">Lade …</p>
        ) : folder.length === 0 ? (
          <p className="panel-empty">{botId ? 'Der Ordner ist noch leer.' : 'Noch keine gemeinsamen Dateien. Teammates können sie im Ordner /shared ablegen.'}</p>
        ) : (
          groupByDate(folder, (f) => f.modified).map(([label, items]) => (
            <section key={label}>
              <h4>{label}</h4>
              {items.map((f) => (
                <button
                  key={f.path}
                  className="lib-row"
                  onClick={() => setPreview({ name: f.path.split('/').pop()!, url: botId ? botFileUrl(botId, f.path) : sharedFileUrl(f.path), size: f.size })}
                >
                  <FileIcon name={f.path} size={32} />
                  <span className="lib-text">
                    <strong>{f.path}</strong>
                    <span className="muted">{formatBytes(f.size)} · {time(f.modified)}</span>
                  </span>
                </button>
              ))}
            </section>
          ))
        ))}
      {preview && <FilePreview file={preview} onClose={() => setPreview(null)} />}
    </div>
  )
}
