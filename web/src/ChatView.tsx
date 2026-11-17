import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import Markdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import { CodeBlock } from './CodeBlock'
import { formatWhen, lateText } from './RoutinesTab'
import { REACTIONS, api, fileUrl, isAlreadyDecided, formatBytes, isImageMime, isNothingReply, parseApproval, parseAttachments, parseLateInfo, parseLogin, parseQuestion, parseSkillLink, parsePageLink, type Skill, parseReactions, parseSteps, watchChat, type Attachment, type Bot, type LinkPreview, type ChatDetail, type Message, type Question, type Routine, type Step } from './api'
import { Avatar, GroupAvatar, botColor, textOn } from './Avatar'
import { ContextMenu } from './ContextMenu'
import { FileCard, FilePreview } from './Files'
import { LoginCard } from './LoginCard'
import { SkillEditor, SkillIcon } from './Skills'
import { DemoRecorder } from './Demo'
import { PageView } from './PageView'
import { ModelPicker } from './ModelPicker'
import { RoutineDialog, RoutineIcon } from './RoutinesTab'
import { useLongPress } from './mobile'
import { dropQueued, enqueue, isOffline, queuedFor, type Queued } from './outbox'
import { MAX_SECONDS, canDictate, isAudioFile, startRecording, transcribeFile, type Recording } from './dictation'
import { Icon } from './icons'
import { canSpeak, stopSpeaking, toggleSpeak } from './speak'
import { CallView } from './Call'

const pad = (n: number) => String(n).padStart(2, '0')
const GAP = 60 * 60 * 1000
/** Vorschläge im leeren Chat (antippen setzt sie ins Eingabefeld) */
const SUGGESTIONS = ['Was kannst du alles für mich tun?', 'Fass meine Mails von heute zusammen', 'Plan meine Woche mit mir', 'Bau mir eine Seite mit meinen Terminen']
const GROUP_SUGGESTIONS = ['Stellt euch kurz vor', 'Wer von euch übernimmt was?', 'Plant zusammen mein Wochenende']
/** So viele ältere Nachrichten kommen beim Hochscrollen jeweils dazu. */
const OLDER_PAGE = 60

/** „Heute 14:05", „Gestern 22:45", sonst Wochentag bzw. Datum mit Uhrzeit. */
function separatorLabel(ts: number): string {
  const d = new Date(ts)
  const time = `${pad(d.getHours())}:${pad(d.getMinutes())}`
  const startOfDay = (x: Date) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime()
  const days = Math.round((startOfDay(new Date()) - startOfDay(d)) / 86_400_000)
  if (days === 0) return `Heute ${time}`
  if (days === 1) return `Gestern ${time}`
  if (days < 7) return `${d.toLocaleDateString('de-DE', { weekday: 'long' })} ${time}`
  return `${pad(d.getDate())}.${pad(d.getMonth() + 1)}.${d.getFullYear()} ${time}`
}

/** „14:05“ */
const clock = (ts: number) => {
  const d = new Date(ts)
  return `${pad(d.getHours())}:${pad(d.getMinutes())}`
}

/** Text der „Keine Antwort erhalten“-Zeile (wie auf dem Server, siehe orchestrator.ts). */
const EMPTY_ANSWER = 'Keine Antwort erhalten.'

/** Entwurf pro Chat im Gerät (nicht auf dem Server: jedes Gerät hat seinen eigenen). */
const draftKey = (chatId: string) => `mybot:draft:${chatId}`
const readDraft = (chatId: string) => {
  try {
    return localStorage.getItem(draftKey(chatId)) ?? ''
  } catch {
    return ''
  }
}
const writeDraft = (chatId: string, text: string) => {
  try {
    if (text.trim()) localStorage.setItem(draftKey(chatId), text)
    else localStorage.removeItem(draftKey(chatId))
  } catch {
    // Speicher voll oder gesperrt: dann eben ohne Entwurf
  }
}

const escapeRegex = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/** Macht aus „@Name" einen Markdown-Link auf den Bot, der später als Chip dargestellt wird. */
function withMentions(text: string, bots: Bot[]): string {
  let out = text
  for (const bot of [...bots].sort((a, b) => b.name.length - a.name.length)) {
    const re = new RegExp(`(^|[^\\p{L}\\p{N}_])@${escapeRegex(bot.name)}(?![\\p{L}\\p{N}_])`, 'giu')
    out = out.replace(re, (_, pre: string) => `${pre}[${bot.name}](mention:${bot.id})`)
  }
  return out
}

const MicIcon = () => (
  <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <rect x="9" y="2" width="6" height="12" rx="3" />
    <path d="M5 11a7 7 0 0 0 14 0M12 18v4" />
  </svg>
)

/** Link auf eine Datei im Ordner eines Bots (z. B. „file:///workspaces/<id>/Liste.txt“) → Download über die App. */
const botFileUrl = (url: string) => {
  const m = /^(?:file:\/\/)?\/workspaces\/([0-9a-f-]{36})\/(.+)$/i.exec(url)
  if (!m) return null
  let path = m[2]
  try {
    path = decodeURIComponent(path)
  } catch {
    // schon unkodiert
  }
  return `/api/bots/${m[1]}/file?path=${encodeURIComponent(path)}`
}
/** Erlaubte Links; ein kurzer Dateiname ohne Pfad (z. B. „Liste.txt“) zeigt auf den Ordner des Bots, der die Nachricht schrieb. */
const safeUrl = (url: string, fileBot?: string) => {
  const file = botFileUrl(url)
  if (file) return file
  if (url.startsWith('mention:') || /^(https?:|mailto:|#|\/(?!\/))/i.test(url)) return url
  if (fileBot && url && !/^[a-z][a-z0-9+.-]*:/i.test(url) && !url.startsWith('..')) return botFileUrl(`/workspaces/${fileBot}/${url.replace(/^\.\//, '')}`) ?? ''
  return ''
}

/**
 * Zentrierte Zeile zwischen den Blasen, wie bei Grok Bot: „Nachricht gesendet ◉ Name“ bzw. „Nachricht erhalten ◉ Name“.
 * Ein Klick öffnet das private Gespräch der beiden Bots.
 */
function BotLinkLine({ label, bot, failed, title, onClick }: { label: string; bot?: Bot; failed?: boolean; title?: string; onClick?: () => void }) {
  return (
    <div className={`bot-link ${failed ? 'failed' : ''}`}>
      <button onClick={onClick} disabled={!onClick || failed} title={title ?? 'Gespräch der beiden Bots ansehen'}>
        <span>{label}</span>
        {bot && <Avatar bot={bot} size={20} />}
        <span className="bot-link-name">{bot?.name ?? title}</span>
      </button>
    </div>
  )
}

/** Eine Nachricht zwischen zwei Bots, als Zeile im Chat oder Eintrag einer zusammengefassten Gruppe. */
type TalkItem = { key: string; label: string; bot?: Bot; failed?: boolean; title?: string; text?: string; botIds: string[]; onClick?: () => void }

/** Mehrere Bot-zu-Bot-Nachrichten hintereinander, wie bei Grok Bot zu einer grauen Zeile gebündelt:
 *  „3 Nachrichten mit (Figuren) 2 Bots“. Antippen klappt die einzelnen Nachrichten auf. */
function BotTalk({ items, allBots }: { items: TalkItem[]; allBots: Bot[] }) {
  const [open, setOpen] = useState(false)
  const ids = [...new Set(items.flatMap((i) => i.botIds))]
  const members = ids.map((id) => allBots.find((b) => b.id === id)).filter((b): b is Bot => !!b)
  return (
    <div className={`bot-talk ${open ? 'open' : ''}`}>
      <div className="bot-link">
        <button onClick={() => setOpen((o) => !o)} aria-expanded={open} title={open ? 'Nachrichten einklappen' : 'Nachrichten aufklappen'}>
          <span>{items.length} Nachrichten mit</span>
          <span className="talk-avatars">
            {members.slice(0, 4).map((b) => <Avatar key={b.id} bot={b} size={20} />)}
          </span>
          <span>{ids.length} Bots</span>
        </button>
      </div>
      {open && (
        <div className="talk-items">
          {items.map((i) => (
            <button key={i.key} className={`talk-item ${i.failed ? 'failed' : ''}`} onClick={i.onClick} disabled={!i.onClick || i.failed} title={i.title ?? 'Gespräch der beiden Bots ansehen'}>
              <span className="talk-head">
                <span>{i.label}</span>
                {i.bot && <Avatar bot={i.bot} size={18} />}
                <span className="bot-link-name">{i.bot?.name ?? i.title}</span>
              </span>
              {i.text && <span className="talk-text">{i.text.replace(/\s+/g, ' ')}</span>}
            </button>
          ))}
        </div>
      )}
    </div>
  )
}

/** Zeile für eine Aktion des Bots, wie bei Grok Bot: „Routine erstellt ⟳ Name“ (antippen öffnet die Routine), „Umbenannt in Name“. */
function ActionLine({ line, onOpenRoutine }: { line: NonNullable<Step['line']>; onOpenRoutine: (name: string) => void }) {
  const open = line.routine && line.name ? () => onOpenRoutine(line.name as string) : undefined
  return (
    <div className="bot-link action-line">
      <button onClick={open} disabled={!open} title={open ? 'Routine ansehen' : undefined}>
        <span>{line.text}</span>
        {line.routine && <RoutineIcon />}
        {line.name && <span className="bot-link-name">{line.name}</span>}
      </button>
    </div>
  )
}

/** Höchstens so viele Quellen-Kärtchen unter einer Antwort. */
const MAX_SOURCES = 6

/** Webseiten, die eine Antwort als Links nennt (eine pro Seite), für die Quellen-Kärtchen. */
export function sourcesOf(text: string): { url: string; host: string }[] {
  const seen = new Set<string>()
  const out: { url: string; host: string }[] = []
  for (const m of text.matchAll(/\]\((https?:\/\/[^\s)]+)\)|<(https?:\/\/[^\s>]+)>|(?<![(<\w])(https?:\/\/[^\s<>()\]]+[^\s<>()\].,;:!?'"])/g)) {
    const url = m[1] ?? m[2] ?? m[3]
    let host = ''
    try {
      host = new URL(url).hostname.replace(/^www\./, '')
    } catch {
      continue
    }
    if (!host || seen.has(host)) continue
    seen.add(host)
    out.push({ url, host })
    if (out.length >= MAX_SOURCES) break
  }
  return out
}

/** Kleine Kärtchen mit Logo der Webseite unter Antworten aus dem Internet (wie bei Grok Bot). */
function SourceChips({ sources }: { sources: { url: string; host: string }[] }) {
  return (
    <div className="sources">
      {sources.map((s) => (
        <a key={s.host} className="source-chip" href={s.url} target="_blank" rel="noreferrer" title={s.url}>
          <SourceIcon host={s.host} />
          <span>{s.host}</span>
        </a>
      ))}
    </div>
  )
}

/** Vorschauen, die schon geladen wurden (eine Anfrage pro Link und Sitzung) */
const previews = new Map<string, Promise<LinkPreview>>()

/** Karte für einen Link in einer Antwort: Titel, Text und Bild der Seite (wie bei Grok Bot). Ohne Titel keine Karte. */
function LinkCard({ url }: { url: string }) {
  const [p, setP] = useState<LinkPreview | null>(null)
  const [noImage, setNoImage] = useState(false)
  useEffect(() => {
    let job = previews.get(url)
    if (!job) {
      job = api.linkPreview(url).catch(() => ({ url, title: '', description: '', image: null, site: '' }))
      previews.set(url, job)
    }
    let alive = true
    job.then((x) => alive && setP(x))
    return () => {
      alive = false
    }
  }, [url])
  if (!p?.title) return null
  const host = (() => {
    try {
      return new URL(p.url).hostname.replace(/^www\./, '')
    } catch {
      return ''
    }
  })()
  return (
    <a className="link-card" href={url} target="_blank" rel="noreferrer">
      {p.image && !noImage && <img src={p.image} alt="" loading="lazy" referrerPolicy="no-referrer" onError={() => setNoImage(true)} />}
      <span className="link-card-text">
        <span className="link-card-site">{host && <SourceIcon host={host} />}{p.site}</span>
        <strong>{p.title}</strong>
        {p.description && <span className="muted">{p.description}</span>}
      </span>
    </a>
  )
}

/** Logo der Webseite (ihr eigenes favicon); lädt es nicht, steht dort der Anfangsbuchstabe. */
function SourceIcon({ host }: { host: string }) {
  const [failed, setFailed] = useState(false)
  if (failed) return <span className="source-letter">{host[0]?.toUpperCase()}</span>
  return <img src={`https://${host}/favicon.ico`} alt="" width={14} height={14} loading="lazy" referrerPolicy="no-referrer" onError={() => setFailed(true)} />
}

/** Die kurze Ankündigung, mit der ein Bot seine Arbeit beginnt („Ich schau nach.“); lange Zwischentexte zählen nicht. */
const MAX_ANNOUNCEMENT = 200
export const announcementOf = (steps: Step[]) => {
  const first = steps.find((s) => s.id === 'note-1')?.title.trim()
  return first && first.length <= MAX_ANNOUNCEMENT ? first : ''
}

/** Eine Datei in der Eingabe: wird sofort hochgeladen und beim Senden an die Nachricht gehängt. */
interface Pending {
  key: string
  name: string
  size: number
  previewUrl?: string
  status: 'uploading' | 'ready' | 'error'
  id?: string
  error?: string
  /** Sprachmemo oder Meeting-Aufnahme: daraus lässt sich eine Mitschrift machen */
  audio?: File
  /** Stand der Mitschrift, z. B. „Teil 2 von 5“ */
  transcribing?: string
}

/** Dateien einer Nachricht: Bilder als Vorschau, alles andere als Dateikarte. Antippen öffnet die große Vorschau. */
function AttachmentList({ items, onOpen, side }: { items: Attachment[]; onOpen: (a: Attachment) => void; side: 'user' | 'bot' }) {
  const images = items.filter((a) => isImageMime(a.mime))
  const others = items.filter((a) => !isImageMime(a.mime))
  return (
    <div className={`attachments ${side}`}>
      {images.length > 0 && (
        <div className="att-images">
          {images.map((a) => (
            <button key={a.id} className="att-image" onClick={() => onOpen(a)} title={a.name}>
              <img src={fileUrl(a.id)} alt={a.name} loading="lazy" />
            </button>
          ))}
        </div>
      )}
      {others.map((a) => (
        <FileCard key={a.id} file={{ name: a.name, url: fileUrl(a.id), size: a.size, mime: a.mime }} onOpen={() => onOpen(a)} />
      ))}
    </div>
  )
}

const REMARK = [remarkGfm]

/** Markdown mit @-Erwähnungen als farbige Chips mit Avatar, Tabellen, Häkchen-Listen und farbigem Code. */
export function Rich({ text, bots, fileBot }: { text: string; bots: Bot[]; fileBot?: string | null }) {
  const prepared = useMemo(() => (bots.length > 1 ? withMentions(text, bots) : text), [text, bots])
  return (
    <Markdown
      remarkPlugins={REMARK}
      urlTransform={(url) => safeUrl(url, fileBot ?? undefined)}
      components={{
        // Tabellen: am Handy seitlich wischbar statt über den Rand hinaus
        table: ({ children }) => (
          <div className="table-wrap">
            <table>{children}</table>
          </div>
        ),
        // Code-Blöcke farbig mit Kopier-Knopf; `kurzer Code` im Satz bleibt wie er ist
        pre: ({ children }) => {
          const child = (Array.isArray(children) ? children[0] : children) as { props?: { className?: string; children?: unknown } } | undefined
          const code = String(child?.props?.children ?? '').replace(/\n$/, '')
          const lang = /language-([\w+-]+)/.exec(child?.props?.className ?? '')?.[1] ?? ''
          return <CodeBlock code={code} lang={lang} />
        },
        a: ({ href, children }) => {
          if (href?.startsWith('mention:')) {
            const bot = bots.find((b) => b.id === href.slice(8))
            if (bot) {
              return (
                <span className="mention" style={{ color: botColor(bot) }}>
                  <Avatar bot={bot} size={16} />
                  {bot.name}
                </span>
              )
            }
          }
          return <a href={href} target="_blank" rel="noreferrer">{children}</a>
        },
      }}
    >
      {prepared}
    </Markdown>
  )
}

interface Props {
  chatId: string
  /** Alle Teammates, auch die, die nicht in diesem Chat sind (für Absender privater Nachrichten). */
  allBots: Bot[]
  /** Öffnet das private Gespräch zweier Bots. */
  onOpenPair: (a: string, b: string) => void
  /** Nur am Handy: zurück zur Liste. */
  onBack?: () => void
  rightOpen: boolean
  onToggleRight: () => void
  /** Eigenes Fenster der Desktop-App (ohne Knopf zum Lösen) */
  solo?: boolean
  onChanged: () => void
  /** Aus der Suche: diese Nachricht anspringen bzw. diese Routine öffnen. */
  focus?: { messageId?: string; routineId?: string; at: number }
  /** Mitglieder laut Chatliste; ändern sie sich (Teammate hinzugefügt/entfernt), wird der Chat neu geladen. */
  memberKey?: string
  /** false = am Handy liegt die Chatliste darüber: dann nicht live zuhören, damit Push und Ungelesen-Punkt kommen. */
  live?: boolean
  /** Ein Hauptbot für alles: eigene Kopfzeile (Menü, Bot, Konto) statt Avatar mit Name */
  top?: React.ReactNode
}

interface Speaker {
  botId: string
  text: string
  /** Was der Bot gerade tut (letzter Arbeitsschritt), für die Live-Zeile unter der Blase. */
  activity?: string
  /** Seine kurze Ankündigung vor der Arbeit („Ich schau nach.“), bleibt während der Arbeit stehen. */
  announcement?: string
}

const basename = (path: string) => path.split('/').filter(Boolean).pop() ?? path
const short = (text: string, n = 70) => (text.length > n ? `${text.slice(0, n)}…` : text)

/** Ein Arbeitsschritt in Alltagssprache, z. B. „sucht im Web: Öffnungszeiten …“. */
export function activityText(step: Step): string {
  const t = step.title.replace(/\s+/g, ' ').trim()
  switch (step.kind) {
    case 'web':
      return /^https?:/i.test(t) ? `liest ${short(t.replace(/^https?:\/\/(www\.)?/i, ''), 50)}` : `sucht im Web: ${short(t)}`
    case 'edit':
      return `schreibt ${basename(t) || 'eine Datei'}`
    case 'read':
      return `liest ${basename(t) || 'eine Datei'}`
    case 'search':
      return 'durchsucht Dateien'
    case 'command':
      return 'arbeitet im Terminal'
    case 'send':
      return `schreibt ${t}`
    case 'note':
      return short(t, 90)
    default:
      if (/^browser|browser_/.test(t)) return 'arbeitet im Browser'
      if (/notion/i.test(t)) return 'arbeitet in Notion'
      return 'arbeitet'
  }
}

/** Was bei einem Fehler des Bots weiterhilft: ein passender Knopf statt nur rotem Text. */
export function errorHelp(text: string): { action?: 'settings' | 'details'; label?: string; retry: boolean } {
  if (/nicht angemeldet|not logged in|authentication|401/i.test(text)) return { action: 'settings', label: 'Anmeldung prüfen', retry: true }
  if (/Nutzungslimit|usage limit|rate limit|quota|429/i.test(text)) return { action: 'details', label: 'Anderes Modell wählen', retry: true }
  if (/Arbeitsrechner|docker|container/i.test(text)) return { action: 'details', label: 'Arbeitsrechner ansehen', retry: true }
  if (/existiert nicht mehr|Anbieter/i.test(text)) return { action: 'details', label: 'Modell wählen', retry: false }
  return { retry: true }
}

/** Öffnet die Einstellungen (App.tsx hört darauf). */
const openSettings = () => window.dispatchEvent(new CustomEvent('mybot:settings'))

export function ChatView({ chatId, allBots, onOpenPair, onBack, rightOpen, onToggleRight, onChanged, focus, memberKey, live = true, solo = false, top }: Props) {
  const [chat, setChat] = useState<ChatDetail | null>(null)
  // Angefangener Text bleibt pro Chat stehen (Chatwechsel, Neuladen)
  const [input, setInput] = useState(() => readDraft(chatId))
  const [running, setRunning] = useState(false)
  const [calling, setCalling] = useState(false)
  const [speaker, setSpeaker] = useState<Speaker | null>(null)
  const [error, setError] = useState('')
  const [notes, setNotes] = useState<string[]>([])
  const [copied, setCopied] = useState<string | null>(null)
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null)
  const [picker, setPicker] = useState(false)
  // Private Skills fürs /-Menü und für die Anzeige von Skill-Aufrufen; skillEdit öffnet den Editor
  const [skills, setSkills] = useState<Skill[]>([])
  const [skillEdit, setSkillEdit] = useState<string | null>(null)
  /** Offene Seite (Bericht, Dashboard) eines Bots */
  const [pageOpen, setPageOpen] = useState<string | null>(null)
  // „Eine Aufgabe beibringen“: Aufnahme auf dem Bildschirm des Bots
  const [demoOpen, setDemoOpen] = useState(false)
  const [slashIndex, setSlashIndex] = useState(0)
  const [slashClosed, setSlashClosed] = useState(false)
  const [files, setFiles] = useState<Pending[]>([])
  /** Ohne Netz vorgemerkte Nachrichten dieses Chats */
  const [queued, setQueued] = useState<Queued[]>(() => queuedFor(chatId))
  useEffect(() => {
    const update = () => {
      const before = queued.length
      const now = queuedFor(chatId)
      setQueued(now)
      if (now.length < before) load()
    }
    window.addEventListener('mybot:outbox', update)
    return () => window.removeEventListener('mybot:outbox', update)
  })
  const [dragging, setDragging] = useState(false)
  const [lightbox, setLightbox] = useState<Attachment | null>(null)
  const [routineEdit, setRoutineEdit] = useState<{ routine: Routine } | null>(null)
  const [routineError, setRoutineError] = useState('')
  /** Deine letzte Nachricht, die du gerade bearbeitest (Hinweis über dem Eingabefeld). */
  const [editing, setEditing] = useState<Message | null>(null)
  /** Antwort, die gerade vorgelesen wird. */
  const [speaking, setSpeaking] = useState<string | null>(null)
  /** Nachricht, deren Uhrzeit gerade zu sehen ist (antippen). */
  const [timeShown, setTimeShown] = useState<string | null>(null)
  /** Nachricht, auf die du gerade antwortest (Zitat über dem Eingabefeld). */
  const [replyTo, setReplyTo] = useState<Message | null>(null)
  /** Menü einer Nachricht (Reaktionen, Antworten, Kopieren). */
  const [msgMenu, setMsgMenu] = useState<{ x: number; y: number; m: Message } | null>(null)
  /** Ab hier ist es neu seit deinem letzten Besuch („NEU“-Trenner); null = nichts Neues. */
  const [newSince, setNewSince] = useState<number | null>(null)
  const longPress = useLongPress()

  /** Öffnet die Routine eines Bots dieses Chats zum Bearbeiten (die Nachricht kennt nur ihren Namen). */
  // Suchtreffer: Nachricht kurz hervorheben, Routine im Bearbeiten-Dialog öffnen
  const loaded = !!chat
  useEffect(() => {
    if (!focus || !loaded) return
    if (focus.messageId) {
      const flash = () => {
        // Karten ohne Text (Frage, Freigabe) haben keine eigene Blase: dann die ganze Zeile
        const el = document.getElementById(`msg-${focus.messageId}`) ?? document.querySelector<HTMLElement>(`[data-msg="${CSS.escape(focus.messageId!)}"]`)
        if (!el) return
        el.scrollIntoView({ block: 'center', behavior: 'smooth' })
        el.classList.add('flash')
        setTimeout(() => el.classList.remove('flash'), 2200)
      }
      let timer: ReturnType<typeof setTimeout> | undefined
      // Steht der Treffer weiter oben als das Geladene, erst bis dorthin nachladen
      if (!chat?.messages.some((m) => m.id === focus.messageId)) {
        api.chat(chatId, { from: focus.messageId }).then((c) => {
          oldest.current = c.messages[0]?.id ?? null
          const el = scroller.current
          if (el) keepFromEnd.current = el.scrollHeight - el.scrollTop
          setChat(c)
          timer = setTimeout(flash, 150)
        }).catch(() => {})
      } else timer = setTimeout(flash, 150)
      return () => clearTimeout(timer)
    }
    if (focus.routineId) {
      ;(async () => {
        for (const b of chat?.bots ?? []) {
          const found = (await api.routines(b.id).catch(() => [])).find((r) => r.id === focus.routineId)
          if (found) return setRoutineEdit({ routine: found })
        }
        setRoutineError('Diese Routine gibt es nicht mehr.')
        setTimeout(() => setRoutineError(''), 4000)
      })()
    }
  }, [focus?.at, loaded])

  const openRoutine = async (name: string) => {
    setRoutineError('')
    for (const b of chat?.bots ?? []) {
      const found = (await api.routines(b.id).catch(() => [])).find((r) => r.name === name)
      if (found) return setRoutineEdit({ routine: found })
    }
    setRoutineError(`Die Routine „${name}“ gibt es nicht mehr.`)
    setTimeout(() => setRoutineError(''), 4000)
  }
  const [dictation, setDictation] = useState<'idle' | 'recording' | 'transcribing'>('idle')
  const [recSeconds, setRecSeconds] = useState(0)
  const [level, setLevel] = useState(0)
  const recording = useRef<Recording | null>(null)
  // Karten, deren Antwort gerade unterwegs ist: ein Doppeltipp schickt nichts ein zweites Mal (sonst Fehler, obwohl alles klappte)
  const sending = useRef(new Set<string>())
  const inputRef = useRef('')
  inputRef.current = input
  const textarea = useRef<HTMLTextAreaElement>(null)
  const fileInput = useRef<HTMLInputElement>(null)
  const bottom = useRef<HTMLDivElement>(null)
  const scroller = useRef<HTMLDivElement>(null)
  const composerWrap = useRef<HTMLDivElement>(null)
  const inner = useRef<HTMLDivElement>(null)
  /** Ist der Verlauf schon einmal (sofort) nach unten gesprungen? */
  const opened = useRef(false)
  /** Steht man gerade unten? Dann bleibt man unten, auch wenn Bilder nachladen. */
  const atBottom = useRef(true)
  /** Älteste geladene Nachricht, sobald ältere nachgeladen wurden (sonst nur die letzten). */
  const oldest = useRef<string | null>(null)
  /** Abstand zum Ende vor dem Nachladen älterer Nachrichten: danach steht man wieder an derselben Stelle. */
  const keepFromEnd = useRef<number | null>(null)
  const loadingOlder = useRef(false)
  const chatRef = useRef<ChatDetail | null>(null)
  chatRef.current = chat
  const onChangedRef = useRef(onChanged)
  onChangedRef.current = onChanged

  function cancelDictation() {
    recording.current?.cancel()
    recording.current = null
    setDictation('idle')
  }

  /** Beendet die Aufnahme, wartet auf die Erkennung im Arbeitsrechner und hängt den Text an die Eingabe an. */
  async function finishDictation() {
    const rec = recording.current
    if (!rec) return
    recording.current = null
    setDictation('transcribing')
    try {
      const text = await rec.stop()
      if (text) setInput((v) => (v && !/\s$/.test(v) ? `${v} ${text}` : v + text))
      else setError('Ich habe nichts verstanden. Sprich bitte etwas näher am Mikrofon.')
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setDictation('idle')
      textarea.current?.focus()
    }
  }

  async function toggleDictation() {
    if (dictation === 'recording') return finishDictation()
    if (dictation !== 'idle') return
    setError('')
    try {
      // Vorwort für die Erkennung: Namen der Bots im Chat und der Text, der schon im Eingabefeld steht
      recording.current = await startRecording({ context: () => ({ names: (chat?.bots ?? []).map((b) => b.name), text: inputRef.current }) })
      setRecSeconds(0)
      setLevel(0)
      setDictation('recording')
    } catch (e) {
      setError((e as Error).message)
    }
  }

  const range = () => (oldest.current ? { from: oldest.current } : {})
  const load = () => api.chat(chatId, range()).then(setChat).catch((e) => setError(e.message))
  /** Beim Hochscrollen: die nächsten älteren Nachrichten dazuladen. */
  const loadOlder = async () => {
    const c = chatRef.current
    if (!c?.hasMore || loadingOlder.current) return
    loadingOlder.current = true
    try {
      const more = await api.chat(chatId, { limit: c.messages.length + OLDER_PAGE })
      const el = scroller.current
      if (el) keepFromEnd.current = el.scrollHeight - el.scrollTop
      oldest.current = more.messages[0]?.id ?? null
      setChat(more)
    } catch (e) {
      setError((e as Error).message)
    } finally {
      loadingOlder.current = false
    }
  }
  const loadSkills = () => api.skills().then(setSkills).catch(() => {})
  const firstMemberKey = useRef(memberKey)
  useEffect(() => {
    if (memberKey !== firstMemberKey.current) load()
  }, [memberKey])
  useEffect(() => {
    loadSkills()
  }, [chatId])

  // /-Menü: solange der Befehl getippt wird (noch kein Leerzeichen); /model plus passende Skills
  const slashQuery = /^\/([^\s]*)$/.exec(input)?.[1]?.toLowerCase()
  const slashItems: { key: string; title: string; hint: string; pick: () => void }[] =
    slashQuery === undefined || slashClosed || picker
      ? []
      : [
          { key: 'model', title: '/model', hint: 'Modell wechseln', pick: () => { setInput(''); setPicker(true) } },
          ...skills.map((s) => ({ key: s.id, title: `/${s.slug}`, hint: s.description || s.name, pick: () => { setInput(`/${s.slug} `); textarea.current?.focus() } })),
        ].filter((item) => item.title.slice(1).includes(slashQuery) || item.hint.toLowerCase().includes(slashQuery))
  useEffect(() => {
    setSlashIndex(0)
    if (!input.startsWith('/')) setSlashClosed(false)
  }, [input])
  /** „/slug Rest“ → der Skill (falls es ihn gibt) und der Rest. */
  const skillCall = (text: string) => {
    const m = /^\/([a-z0-9-]+)(?:\s+([\s\S]*))?$/i.exec(text.trim())
    const skill = m ? skills.find((s) => s.slug === m[1].toLowerCase()) : undefined
    return skill ? { skill, rest: (m![2] ?? '').trim() } : null
  }

  // Die Antworten laufen auf dem Server; hier hören wir nur zu. Beim Öffnen kommt zuerst der aktuelle Stand.
  useEffect(() => {
    if (!live) return
    // Erst laden (Stand „ungelesen seit …“ für den NEU-Trenner merken), dann als gelesen markieren
    setNewSince(null)
    setReplyTo(null)
    api
      .chat(chatId, range())
      .then((c) => {
        setChat(c)
        setNewSince(c.unread ? (c.read_at ?? 0) : null)
        return api.patchChat(chatId, { unread: false })
      })
      .then(() => onChangedRef.current())
      .catch((e) => setError(e.message))
    return watchChat(chatId, (e) => {
      switch (e.type) {
        case 'snapshot':
          setRunning(e.running)
          setSpeaker(
            e.speaker && {
              botId: e.speaker.botId,
              text: e.speaker.text,
              activity: e.speaker.steps.length ? activityText(e.speaker.steps[e.speaker.steps.length - 1]) : undefined,
              announcement: announcementOf(e.speaker.steps) || undefined,
            },
          )
          load()
          break
        case 'start':
          setRunning(true)
          load()
          break
        case 'turn_start':
          setSpeaker({ botId: e.botId, text: '' })
          break
        case 'delta':
          setSpeaker((s) => (s ? { ...s, text: s.text + e.text } : { botId: e.botId, text: e.text }))
          break
        case 'segment_reset':
          setSpeaker((s) => (s ? { ...s, text: '' } : s))
          break
        case 'step':
          // Arbeitsschritte selbst stehen im Reiter „Computer“; im Chat nur eine Zeile, was der Bot gerade tut.
          // Der erste Zwischentext ist die Ankündigung („Ich schau nach.“): Sie bleibt als eigene Blase stehen statt als Live-Zeile.
          setSpeaker((sp) => {
            const announcement = announcementOf([e.step])
            if (announcement) return { ...(sp ?? { botId: e.botId, text: '' }), announcement }
            return sp ? { ...sp, activity: activityText(e.step) } : { botId: e.botId, text: '', activity: activityText(e.step) }
          })
          break
        case 'turn_done':
          setSpeaker(null)
          load()
          break
        case 'done':
          setRunning(false)
          setSpeaker(null)
          if (e.truncated) setNotes((n) => [...n, `Die Teammates haben hier pausiert. Als Nächstes wären ${e.pending.join(', ')} dran. Schreib weiter, damit es weitergeht.`])
          load()
          api.patchChat(chatId, { unread: false }).then(() => onChangedRef.current()).catch(() => {})
          break
        case 'error':
          setError(e.message)
          break
      }
    })
  }, [chatId, live])

  // Während der Aufnahme: Zeit und Lautstärke anzeigen, nach der Höchstdauer automatisch beenden, Esc bricht ab.
  useEffect(() => {
    if (dictation !== 'recording') return
    const started = Date.now()
    const timer = setInterval(() => {
      const seconds = Math.floor((Date.now() - started) / 1000)
      setRecSeconds(seconds)
      setLevel(recording.current?.level() ?? 0)
      if (seconds >= MAX_SECONDS) finishDictation()
    }, 100)
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && cancelDictation()
    window.addEventListener('keydown', onKey)
    return () => {
      clearInterval(timer)
      window.removeEventListener('keydown', onKey)
    }
  }, [dictation])

  // Beim Wechsel des Chats eine laufende Aufnahme verwerfen und das Vorlesen beenden
  useEffect(() => () => {
    cancelDictation()
    stopSpeaking()
  }, [chatId])

  // Entwurf merken (beim Bearbeiten nicht: das ist kein neuer Text)
  useEffect(() => {
    if (!editing) writeDraft(chatId, input)
  }, [input, chatId, editing])

  // Beim Öffnen sofort (vor dem ersten Bild) ganz unten anfangen, statt von oben herunterzuscrollen.
  // Danach gleiten neue Nachrichten sanft ins Bild.
  useLayoutEffect(() => {
    const el = scroller.current
    if (!el) return
    if (!opened.current) {
      opened.current = true
      el.scrollTop = el.scrollHeight
      return
    }
    if (keepFromEnd.current !== null) {
      el.scrollTop = el.scrollHeight - keepFromEnd.current
      keepFromEnd.current = null
      return
    }
    bottom.current?.scrollIntoView({ behavior: 'smooth' })
  }, [!!chat, chat?.messages.length, speaker?.text])

  // Bilder und Vorschauen laden erst nach dem Öffnen und machen den Verlauf länger:
  // Wer unten steht, bleibt unten (wer hochgescrollt hat, wird nicht zurückgeholt).
  useEffect(() => {
    const el = scroller.current
    const content = inner.current
    if (!el || !content) return
    // Höhe des Verlaufs beim letzten Blick: Ändert sie sich (Tastatur auf/zu), kommt erst ein Scroll-Ereignis und dann
    // der ResizeObserver. Das Scroll-Ereignis darf dann nicht „hochgescrollt“ melden, sonst springt der Chat nicht mit.
    let height = el.clientHeight
    const onScroll = () => {
      if (el.clientHeight !== height) return
      atBottom.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80
      if (el.scrollTop < 400) loadOlder()
    }
    const observer = new ResizeObserver(() => {
      height = el.clientHeight
      if (atBottom.current) el.scrollTop = el.scrollHeight
    })
    el.addEventListener('scroll', onScroll, { passive: true })
    observer.observe(content)
    // Auch wenn der Chat selbst kleiner wird (Tastatur am Handy geht auf): unten bleiben
    observer.observe(el)
    return () => {
      el.removeEventListener('scroll', onScroll)
      observer.disconnect()
    }
  }, [!!chat])

  // Im Hauptbot-Look schwebt das Eingabefeld über dem Verlauf: seine Höhe als --composer-h, damit unten genug Platz ist
  useEffect(() => {
    const wrap = composerWrap.current
    const chatEl = wrap?.parentElement
    if (!wrap || !chatEl) return
    const observer = new ResizeObserver(() => {
      chatEl.style.setProperty('--composer-h', `${wrap.offsetHeight}px`)
      const el = scroller.current
      if (el && atBottom.current) el.scrollTop = el.scrollHeight
    })
    observer.observe(wrap)
    return () => observer.disconnect()
  }, [!!chat])

  if (!chat) return <div className="empty">{error || 'Lade …'}</div>

  // Name, Farbe und Bild aus der aktuellen Bot-Liste: ändert man sie im Panel oder per Umbenennen, passt der offene Chat sofort
  const bots = chat.bots.map((b) => allBots.find((x) => x.id === b.id) ?? b)
  const group = chat.kind === 'group'
  const title = !group && bots[0] ? bots[0].name : chat.title
  const botById = (id: string | null) => bots.find((b) => b.id === id)
  const busy = running || speaker !== null

  const readyIds = files.filter((f) => f.status === 'ready').map((f) => f.id as string)
  const uploading = files.some((f) => f.status === 'uploading')

  const addFiles = (list: File[]) => {
    for (const file of list) {
      const key = `${Date.now()}-${Math.random().toString(36).slice(2)}`
      const previewUrl = file.type.startsWith('image/') && file.type !== 'image/svg+xml' ? URL.createObjectURL(file) : undefined
      setFiles((fs) => [...fs, { key, name: file.name || 'Bild', size: file.size, previewUrl, status: 'uploading', ...(isAudioFile(file) ? { audio: file } : {}) }])
      api
        .upload(file)
        .then((a) => setFiles((fs) => fs.map((f) => (f.key === key ? { ...f, status: 'ready', id: a.id, name: a.name } : f))))
        .catch((e: Error) => setFiles((fs) => fs.map((f) => (f.key === key ? { ...f, status: 'error', error: e.message } : f))))
    }
  }

  /** Aufnahme zu Mitschrift: Text erkennen, als .txt anhängen (statt der Aufnahme) und den Auftrag vorschlagen. */
  const makeTranscript = async (p: Pending) => {
    if (!p.audio || p.transcribing) return
    const set = (patch: Partial<Pending>) => setFiles((fs) => fs.map((f) => (f.key === p.key ? { ...f, ...patch } : f)))
    set({ transcribing: 'wird gelesen …' })
    try {
      const text = await transcribeFile(p.audio, (done, total) => set({ transcribing: total > 1 ? `Mitschrift: Teil ${Math.min(done + 1, total)} von ${total}` : 'Mitschrift läuft …' }))
      const base = p.name.replace(/\.[^.]+$/, '')
      const txt = new File([`Mitschrift: ${p.name}\n\n${text}\n`], `${base} – Mitschrift.txt`, { type: 'text/plain' })
      removeFile(p)
      addFiles([txt])
      setInput((cur) => cur.trim() ? cur : `Hier die Mitschrift meiner Aufnahme „${p.name}“. Fass sie bitte zusammen: die wichtigsten Punkte, Entscheidungen und Aufgaben (wer macht was bis wann).`)
    } catch (e) {
      set({ transcribing: undefined })
      setError(`Mitschrift nicht möglich: ${(e as Error).message}`)
    }
  }

  const removeFile = (p: Pending) => {
    if (p.previewUrl) URL.revokeObjectURL(p.previewUrl)
    if (p.id) api.deleteUpload(p.id).catch(() => {})
    setFiles((fs) => fs.filter((f) => f.key !== p.key))
  }

  const send = async () => {
    const content = input.trim()
    // „/model“ wird nicht gesendet, sondern öffnet die Modellauswahl (geht auch, während ein Bot arbeitet)
    if (/^\/model$/i.test(content)) {
      setInput('')
      setPicker(true)
      return
    }
    if (editing) {
      if (!content || busy) return
      const m = editing
      setEditing(null)
      setInput(readDraft(chatId))
      setError('')
      try {
        await api.editMessage(chatId, m.id, content)
        load()
      } catch (e) {
        setError((e as Error).message)
      }
      return
    }
    // Während ein Bot arbeitet, ist es ein Nachtrag: Er steht sofort im Chat, die Antwort kommt danach
    if ((!content && readyIds.length === 0) || uploading) return
    setInput('')
    setError('')
    setNotes([])
    const quoted = replyTo
    setReplyTo(null)
    try {
      await api.send(chatId, content, readyIds, quoted?.id)
      files.forEach((f) => f.previewUrl && URL.revokeObjectURL(f.previewUrl))
      setFiles([])
      load()
    } catch (e) {
      // Kein Netz: Text vormerken, er geht raus, sobald wieder Netz da ist
      if (isOffline(e) && content && readyIds.length === 0) {
        enqueue(chatId, content, quoted?.id)
        return
      }
      setError((e as Error).message)
      setInput(content)
      setReplyTo(quoted)
    }
  }

  const once = (id: string, request: () => Promise<unknown>) => {
    if (sending.current.has(id)) return
    sending.current.add(id)
    setError('')
    request()
      .then(load)
      .catch((e: Error) => (isAlreadyDecided(e) || /schon beantwortet/.test(e.message) ? load() : setError(e.message)))
      .finally(() => sending.current.delete(id))
  }

  const answer = (m: Message, body: { answers?: string[]; custom?: string; dismiss?: boolean }) => once(m.id, () => api.answer(chatId, m.id, body))

  const react = (m: Message, emoji: string) => api.react(m.id, emoji).then(load).catch((e: Error) => setError(e.message))

  const startReply = (m: Message) => {
    setEditing(null)
    setReplyTo(m)
    textarea.current?.focus()
  }

  /** Letzte Antwort neu erzeugen („Noch einmal“), auch nach „Keine Antwort erhalten“ oder einem Fehler. */
  const retry = (m: Message) => {
    stopSpeaking()
    once(`retry-${m.id}`, () => api.retry(chatId, m.id))
  }

  /** Eigene letzte Nachricht bearbeiten: Text ins Eingabefeld, Senden schickt sie neu. */
  const startEdit = (m: Message) => {
    setReplyTo(null)
    setEditing(m)
    setInput(m.content)
    setTimeout(() => textarea.current?.focus(), 0)
  }
  const cancelEdit = () => {
    setEditing(null)
    setInput(readDraft(chatId))
  }

  const remove = (m: Message) => {
    if (!window.confirm('Diese Nachricht löschen?')) return
    setError('')
    api.deleteMessage(m.id).then(load).catch((e: Error) => setError(e.message))
  }

  const speak = (m: Message) => {
    const on = toggleSpeak(m.id, m.content, () => setSpeaking((s) => (s === m.id ? null : s)))
    setSpeaking(on ? m.id : null)
  }

  /** Menü einer Nachricht an einer Bildschirmstelle (Rechtsklick, Langdruck oder Reagieren-Knopf). */
  const openMsgMenu = (m: Message, x: number, y: number) => setMsgMenu({ x, y, m })
  const msgHandlers = (m: Message) => ({
    onContextMenu: (e: React.MouseEvent) => {
      e.preventDefault()
      openMsgMenu(m, e.clientX, e.clientY)
    },
    ...longPress.bind((x, y) => openMsgMenu(m, x, y)),
  })

  const decide = (m: Message, decision: 'approve' | 'reject') => {
    setNotes([])
    // War die Freigabe schon entschieden (z. B. über den Hinweis), nur neu laden statt einen Fehler zu zeigen.
    once(m.id, () => api.decide(chatId, m.id, decision))
  }

  const copy = (id: string, text: string) => {
    navigator.clipboard?.writeText(text)
    setCopied(id)
    setTimeout(() => setCopied((c) => (c === id ? null : c)), 1200)
  }

  const mention = (bot: Bot) => setInput((v) => `${v}${v && !v.endsWith(' ') ? ' ' : ''}@${bot.name} `)

  /** Eine Bot-Nachricht im Gruppenchat: Avatar links unten, Name oben, wenn der Absender wechselt. */
  const botLine = (key: string, bot: Bot | undefined, showName: boolean, showAvatar: boolean, children: React.ReactNode) =>
    group ? (
      <div key={key} className="msg bot grouped" data-msg={key}>
        <div className="avatar-col">{showAvatar && bot && <Avatar bot={bot} size={28} />}</div>
        <div className="msg-main">
          {showName && <div className="who-name" style={bot ? { color: botColor(bot) } : undefined}>{bot?.name ?? 'Bot'}</div>}
          {children}
        </div>
      </div>
    ) : (
      <div key={key} className="msg bot" data-msg={key}>{children}</div>
    )

  const rows: React.ReactNode[] = []
  // Bot-zu-Bot-Nachrichten sammeln, bis wieder etwas anderes kommt; mehrere hintereinander werden eine Zeile
  let talk: TalkItem[] = []
  const flushTalk = () => {
    if (talk.length === 1) {
      const t = talk[0]
      rows.push(<BotLinkLine key={t.key} label={t.label} bot={t.bot} failed={t.failed} title={t.title} onClick={t.onClick} />)
    } else if (talk.length > 1) rows.push(<BotTalk key={`talk-${talk[0].key}`} items={talk} allBots={allBots} />)
    talk = []
  }
  const push = (node: React.ReactNode) => {
    flushTalk()
    rows.push(node)
  }
  const addTalk = (item: TalkItem) => talk.push(item)
  // Antworten auf Rückfragen und Anmeldungen stehen in ihrer Karte, nicht als eigene Blase
  // „[nichts]“-Antworten (Routine ohne Neuigkeiten) und die Zeile „Routine …“ davor bleiben unsichtbar
  const hidden = new Set<string>()
  chat.messages.forEach((m, i) => {
    if (m.author !== 'user' || !m.source?.startsWith('routine:')) return
    const after: Message[] = []
    for (const n of chat.messages.slice(i + 1)) {
      if (n.author === 'user' && !/^(answer|login|auto|lookup):/.test(n.source ?? '')) break
      if (n.author === 'bot') after.push(n)
    }
    if (after.length && after.some(isNothingReply) && after.every((n) => isNothingReply(n) || (!n.content.trim() && !n.attachments))) hidden.add(m.id)
  })
  const messages = chat.messages.filter((m) => !/^(answer|login|auto|lookup):/.test(m.source ?? '') && !isNothingReply(m) && !hidden.has(m.id))
  const byId = new Map([...(chat.quoted ?? []), ...chat.messages].map((m) => [m.id, m]))
  // „Noch einmal“ gibt es an der letzten Antwort, „Bearbeiten“ an deiner letzten eigenen Nachricht
  const isOwn = (m: Message) => m.author === 'user' && !/^(answer|login|auto|lookup|decision):/.test(m.source ?? '')
  const lastMsg = chat.messages[chat.messages.length - 1]
  const retryId = !busy && lastMsg?.author === 'bot' && lastMsg.bot_id && (!lastMsg.source || lastMsg.source === 'error') && !parseApproval(lastMsg) && !parseQuestion(lastMsg) && !parseLogin(lastMsg) ? lastMsg.id : null
  const lastOwn = [...chat.messages].reverse().find(isOwn)
  const editId = !busy && lastOwn && !lastOwn.source && lastOwn.content ? lastOwn.id : null
  let newShown = false
  messages.forEach((m, i) => {
    const prev = messages[i - 1]
    const next = messages[i + 1]
    const bot = botById(m.bot_id)
    const newBlock = !prev || m.created_at - prev.created_at > GAP || new Date(m.created_at).toDateString() !== new Date(prev.created_at).toDateString()
    if (newBlock) push(<div key={`sep-${m.id}`} className="separator">{separatorLabel(m.created_at)}</div>)
    // „NEU“: ab der ersten Bot-Nachricht seit deinem letzten Besuch
    if (!newShown && newSince !== null && m.author === 'bot' && m.created_at > newSince) {
      newShown = true
      push(<div key={`new-${m.id}`} className="new-divider"><span>NEU</span></div>)
    }

    // Ein Bot ist gescheitert (Absturz, Limit …): bleibt sichtbar, damit klar ist, warum er geschwiegen hat
    if (m.source === 'error') {
      const who = bot?.name ?? allBots.find((b) => b.id === m.bot_id)?.name ?? 'Bot'
      push(
        <div key={m.id} className="error-line" id={`msg-${m.id}`}>
          <Icon name="alert" size={14} />
          <span className="grow">{m.content === EMPTY_ANSWER ? `${who}: Keine Antwort erhalten.` : `${who} konnte nicht antworten: ${m.content}`}</span>
          {(() => {
            const help = errorHelp(m.content)
            return (
              <>
                {help.action === 'settings' && (
                  <button className="pill-btn small" onClick={openSettings}>{help.label}</button>
                )}
                {help.action === 'details' && !rightOpen && !solo && (
                  <button className="pill-btn small" onClick={onToggleRight}>{help.label}</button>
                )}
                {retryId === m.id && help.retry && (
                  <button className="pill-btn small" onClick={() => retry(m)}>
                    <Icon name="retry" size={14} /> Noch einmal
                  </button>
                )}
              </>
            )
          })()}
        </div>,
      )
      return
    }
    // Gespräch zwischen Bots (Auftrag, Antwort): im Chat nur eine Zeile wie bei Grok Bot, der Inhalt steht im Gespräch „A ⇄ B“
    const pairLine = (label: string, other: Bot | undefined, a: string | null | undefined, b: string | undefined) =>
      addTalk({ key: `link-${m.id}`, label, bot: other, text: m.content, botIds: [a, b].filter((x): x is string => !!x), onClick: a && b ? () => onOpenPair(a, b) : undefined })
    const task = /^task:(.+)$/.exec(m.source ?? '')
    if (task) return void pairLine('Nachricht von', allBots.find((b) => b.id === task[1]), task[1], bots[0]?.id)
    const reply = /^reply:(.+)$/.exec(m.source ?? '')
    if (reply) {
      pairLine('Antwort gesendet', allBots.find((b) => b.id === reply[1]), m.bot_id, reply[1])
      // Hängt an der Antwort eine Karte für dich (Anmeldung, Rückfrage, Freigabe), muss sie trotzdem hier zu sehen sein
      if (!m.login && !m.question && !m.approval) return
    }
    const result = /^result:(.+)$/.exec(m.source ?? '')
    if (result) return void pairLine('Antwort von', allBots.find((b) => b.id === m.bot_id), m.bot_id, result[1])
    const inbound = /^from-bot:([^:]+):(\d)$/.exec(m.source ?? '')
    if (inbound) {
      const sender = allBots.find((b) => b.id === inbound[1])
      const recipient = bots[0] // eingehende Nachrichten liegen immer im Einzelchat des Empfängers
      addTalk({
        key: m.id,
        label: inbound[2] === '1' ? 'Wichtige Nachricht von' : 'Nachricht von',
        bot: sender,
        text: m.content,
        botIds: [inbound[1], recipient?.id].filter((x): x is string => !!x),
        onClick: sender && recipient ? () => onOpenPair(sender.id, recipient.id) : undefined,
      })
      return
    }
    const files = parseAttachments(m)
    const userFiles = m.author === 'user' ? files : []
    const steps = m.author === 'bot' ? parseSteps(m) : []
    const sends = steps.filter((s) => s.kind === 'send')
    const lines = steps.filter((s) => s.line && s.status === 'done')
    const announcement = announcementOf(steps)
    // Quellen-Kärtchen nur unter Antworten, für die der Bot im Internet war
    const sources = steps.some((s) => s.kind === 'web') ? sourcesOf(m.content) : []
    // Sonst bekommen bis zu zwei Links in der Antwort eine Karte mit Titel und Bild
    const links = m.author === 'bot' && !sources.length ? sourcesOf(m.content).slice(0, 2) : []
    const approval = parseApproval(m)
    const routineName = m.source?.startsWith('routine:') ? m.source.slice(8) : null
    const samePrev = !newBlock && prev?.author === 'bot' && prev.bot_id === m.bot_id
    const sameNext = !!next && next.author === 'bot' && next.bot_id === m.bot_id && next.created_at - m.created_at <= GAP
    const question = parseQuestion(m)
    const login = parseLogin(m)
    const skillLink = parseSkillLink(m)
    const pageLink = parsePageLink(m)
    const late = parseLateInfo(m)
    const reactions = parseReactions(m)
    const quoted = m.reply_to ? byId.get(m.reply_to) : undefined
    const actions = (
      <div className="hover-actions">
        <button title="Reagieren" aria-label="Reagieren" onClick={(e) => { const r = e.currentTarget.getBoundingClientRect(); openMsgMenu(m, r.left, r.bottom + 4) }}><Icon name="smile" /></button>
        <button title="Antworten" aria-label="Antworten" onClick={() => startReply(m)}><Icon name="reply" /></button>
        {editId === m.id && <button title="Bearbeiten" aria-label="Bearbeiten" onClick={() => startEdit(m)}><Icon name="pen" /></button>}
        {m.author === 'user' && <button title="Kopieren" aria-label="Kopieren" onClick={() => copy(m.id, m.content)}><Icon name={copied === m.id ? 'check' : 'copy'} /></button>}
      </div>
    )
    // Unter jeder Antwort: Kopieren, Vorlesen, Noch einmal (nur die letzte) und die Uhrzeit
    const answerBar = m.author === 'bot' && m.content && (
      <div className="msg-actions">
        <button title="Kopieren" aria-label="Kopieren" onClick={() => copy(m.id, m.content)}><Icon name={copied === m.id ? 'check' : 'copy'} /></button>
        {canSpeak() && (
          <button title={speaking === m.id ? 'Vorlesen beenden' : 'Vorlesen'} aria-label={speaking === m.id ? 'Vorlesen beenden' : 'Vorlesen'} className={speaking === m.id ? 'on' : ''} onClick={() => speak(m)}>
            <Icon name={speaking === m.id ? 'stop' : 'speaker'} />
          </button>
        )}
        {retryId === m.id && <button title="Noch einmal" aria-label="Noch einmal" onClick={() => retry(m)}><Icon name="retry" /></button>}
        <span className="msg-time">{clock(m.created_at)}</span>
      </div>
    )
    const timeLine = m.author === 'user' && timeShown === m.id && <div className="msg-time user-time">{clock(m.created_at)}</div>
    const reactionRow = reactions.length > 0 && (
      <div className="reactions">
        {reactions.map((r) => (
          <button key={r} className="reaction" title="Reaktion entfernen" onClick={() => react(m, r)}>{r}</button>
        ))}
      </div>
    )
    const approvalCard = approval && (
      <div className={`approval ${approval.status}`}>
        <div className="approval-title">{approval.status === 'pending' ? 'Freigabe nötig' : approval.rule ? 'Automatisch erlaubt ✓' : approval.status === 'approved' ? 'Freigegeben ✓' : 'Abgelehnt ✕'}</div>
        {approval.rule && <div className="approval-rule">{approval.rule.startsWith('Von dir verlangt') ? approval.rule : `Regel: ${approval.rule}`}</div>}
        <div className="approval-text">{approval.text}</div>
        {approval.result && <div className="approval-result">{approval.result}</div>}
        {approval.suggest && (
          // Nach einer Freigabe: „Soll ich das künftig immer dürfen?“ (legt eine Freigabe-Regel an)
          <div className="rule-suggest">
            <div><strong>Soll {bot?.name ?? 'der Bot'} das künftig ohne Nachfrage dürfen?</strong></div>
            <div className="muted">Neue Freigabe-Regel: {approval.suggest}</div>
            <div className="approval-actions">
              <button className="pill-btn on" onClick={() => once(`rule-${m.id}`, () => api.ruleSuggestion(m.id, true))}>Ja, immer erlauben</button>
              <button className="pill-btn" onClick={() => once(`rule-${m.id}`, () => api.ruleSuggestion(m.id, false))}>Nein, weiter fragen</button>
            </div>
          </div>
        )}
        {approval.ruleSaved && <div className="approval-rule">Als Regel gespeichert: {approval.ruleSaved}</div>}
        {approval.status === 'pending' && (
          <div className="approval-actions">
            <button className="pill-btn on" disabled={busy} onClick={() => decide(m, 'approve')}>Genehmigen</button>
            <button className="pill-btn" disabled={busy} onClick={() => decide(m, 'reject')}>Ablehnen</button>
          </div>
        )}
      </div>
    )
    const body = reply ? (
      <>
        {question && <QuestionCard q={question} busy={busy} onAnswer={(b) => answer(m, b)} />}
        {login && <LoginCard messageId={m.id} login={login} bot={bot} />}
        {approval && approvalCard}
      </>
    ) : (
      <>
        {announcement && announcement !== m.content.trim() && (
          <div className="bubble-row">
            <div className="bubble"><Rich text={announcement} bots={bots} /></div>
          </div>
        )}
        {m.content && (
          <div className="bubble-row" id={`msg-${m.id}`} {...msgHandlers(m)}>
            <div className="bubble"><Rich text={m.content} bots={bots} fileBot={m.author === 'bot' ? m.bot_id : null} /></div>
            {actions}
          </div>
        )}
        {answerBar}
        {sources.length > 0 && <SourceChips sources={sources} />}
        {links.map((l) => <LinkCard key={l.url} url={l.url} />)}
        {m.author === 'bot' && files.length > 0 && <AttachmentList items={files} onOpen={setLightbox} side="bot" />}
        {question && <QuestionCard q={question} busy={busy} onAnswer={(b) => answer(m, b)} />}
        {login && <LoginCard messageId={m.id} login={login} bot={bot} />}
        {skillLink && (
          <button className="skill-link" onClick={() => setSkillEdit(skillLink.id)}>
            <SkillIcon size={16} /> Skill {skillLink.created ? 'gespeichert' : 'überarbeitet'}: <strong>{skillLink.name}</strong> <span className="muted">/{skillLink.slug} ›</span>
          </button>
        )}
        {pageLink && (
          <button className="page-link" onClick={() => setPageOpen(pageLink.id)}>
            <Icon name="file" size={22} />
            <span className="page-link-text">
              <strong>{pageLink.title}</strong>
              <span className="muted">Seite {pageLink.created ? 'erstellt' : 'aktualisiert'} · antippen zum Öffnen</span>
            </span>
          </button>
        )}
        {reactionRow}
        {approval && approvalCard}
      </>
    )

    if (m.author === 'user') {
      push(
        <div key={m.id} className={`msg user ${routineName ? 'routine-run' : ''}`}>
          {routineName && (
            // Nur der Hinweis, nicht der Auftragstext; antippen öffnet die Routine zum Bearbeiten
            <button className="routine-chip" onClick={() => openRoutine(routineName)} title="Routine bearbeiten">
              <RoutineIcon />
              Routine „{routineName}“
            </button>
          )}
          {routineName && late && (
            <div className="routine-late" title="Der Bot hat die Routine erst nach der geplanten Zeit gestartet">
              Geplant {formatWhen(late.scheduledAt)} · {lateText(late, m.created_at)}
            </div>
          )}
          {m.content && !routineName && (
            <div className="bubble-row" id={`msg-${m.id}`} {...msgHandlers(m)}>
              <div className="bubble" onClick={(e) => !(e.target as HTMLElement).closest('a,button') && setTimeShown((t) => (t === m.id ? null : m.id))}>
                {quoted && (
                  <button
                    className="quote"
                    title="Zur Nachricht springen"
                    onClick={() => document.getElementById(`msg-${quoted.id}`)?.scrollIntoView({ behavior: 'smooth', block: 'center' })}
                  >
                    <strong>{quoted.author === 'user' ? 'Du' : (botById(quoted.bot_id) ?? allBots.find((b) => b.id === quoted.bot_id))?.name ?? 'Bot'}</strong>
                    <span>{(parseQuestion(quoted)?.text || quoted.content).replace(/\s+/g, ' ').slice(0, 140)}</span>
                  </button>
                )}
                {m.source?.startsWith('demo:') && (
                  <>
                    <Rich text={m.content} bots={bots} />
                    <strong className="demo-learn"><SkillIcon size={15} /> Aus Demonstration lernen</strong>
                  </>
                )}
                {!m.source?.startsWith('demo:') && (() => {
                  const call = skillCall(m.content)
                  return call ? (
                    <>
                      <button className="skill-chip" onClick={() => setSkillEdit(call.skill.id)} title="Skill ansehen">
                        <SkillIcon size={15} /> {call.skill.name}
                      </button>
                      {call.rest && <Rich text={call.rest} bots={bots} />}
                    </>
                  ) : (
                    <Rich text={m.content} bots={bots} />
                  )
                })()}
              </div>
              {actions}
            </div>
          )}
          {timeLine}
          {!routineName && reactionRow}
          {userFiles.length > 0 && <AttachmentList items={userFiles} onOpen={setLightbox} side="user" />}
        </div>,
      )
    } else {
      push(botLine(m.id, bot, !samePrev, !sameNext, body))
      if (reply) return // Schritte stehen im Gespräch mit dem Teammate
      for (const step of lines) push(<ActionLine key={step.id + m.id} line={step.line!} onOpenRoutine={openRoutine} />)
      for (const step of sends) {
        const target = allBots.find((b) => b.id === step.botId)
        addTalk({
          key: step.id + m.id,
          label: step.status === 'error' ? 'Nicht gesendet:' : 'Nachricht gesendet',
          bot: target,
          failed: step.status === 'error',
          title: step.status === 'error' ? step.output : step.title,
          text: step.status === 'error' ? undefined : step.output,
          botIds: [m.bot_id, target?.id].filter((x): x is string => !!x),
          onClick: target && m.bot_id ? () => onOpenPair(m.bot_id as string, target.id) : undefined,
        })
      }
    }
  })

  flushTalk()

  const speakerBot = speaker && botById(speaker.botId)

  return (
    <div
      className="chat"
      // Deine Sprechblasen in der Farbe des Bots, wie bei Grok Bot (im Gruppenchat neutral bzw. im Apple-Look Systemblau)
      style={!group && bots[0] ? ({ '--chat-color': botColor(bots[0]), '--chat-on': textOn(botColor(bots[0])) } as React.CSSProperties) : undefined}
      onDragOver={(e) => {
        if (e.dataTransfer.types.includes('Files')) {
          e.preventDefault()
          setDragging(true)
        }
      }}
      onDragLeave={(e) => {
        if (e.currentTarget === e.target || !e.currentTarget.contains(e.relatedTarget as Node)) setDragging(false)
      }}
      onDrop={(e) => {
        e.preventDefault()
        setDragging(false)
        addFiles([...e.dataTransfer.files])
      }}
    >
      {dragging && <div className="drop-overlay"><span>Dateien hier ablegen</span></div>}
      {calling && bots[0] && (
        <CallView
          chatId={chatId}
          bot={bots[0]}
          messages={chat.messages}
          running={busy}
          onSend={async (text) => {
            await api.send(chatId, text, [], undefined, true)
            load()
          }}
          onClose={() => setCalling(false)}
        />
      )}
      {top ? <div className="topbar focus-topbar">{top}</div> : <div className="topbar">
        {onBack && <button className="circle back" onClick={onBack} aria-label="Zurück zur Liste"><Icon name="back" size={20} /></button>}
        {/* Wie bei ChatGPT: großer Avatar, Name darunter; antippen öffnet die Details */}
        <button className="chat-head" onClick={onToggleRight} title="Details ein-/ausblenden">
          {group ? <GroupAvatar bots={bots} size={66} /> : bots[0] && <Avatar bot={bots[0]} size={66} />}
          <strong>{title}</strong>
        </button>
        {/* Sprachanruf: nur mit einem einzelnen Bot, braucht Mikrofon und Sprachausgabe */}
        {!group && bots[0] && canDictate() && canSpeak() && (
          <button className={`circle call-start ${window.mybotDesktop?.popOutChat && !solo ? 'shifted' : ''}`} title={`${bots[0].name} anrufen`} aria-label={`${bots[0].name} anrufen`} onClick={() => { stopSpeaking(); setCalling(true) }}>
            <Icon name="phone" size={17} />
          </button>
        )}
        {/* Desktop-App: Chat in ein eigenes kleines Fenster lösen, das im Vordergrund bleibt */}
        {window.mybotDesktop?.popOutChat && !solo && (
          <button className="circle popout" title="In eigenem Fenster öffnen" aria-label="In eigenem Fenster öffnen" onClick={() => window.mybotDesktop?.popOutChat?.(chatId, title)}>
            <Icon name="popout" size={17} />
          </button>
        )}
      </div>}

      <div className="messages" ref={scroller}>
        <div className="messages-inner" ref={inner}>
          {chat.hasMore && (
            <button className="load-older" onClick={loadOlder}>Ältere Nachrichten laden</button>
          )}
          {chat.messages.length === 0 && !busy && (
            <div className="intro">
              {group ? <GroupAvatar bots={bots} size={72} /> : bots[0] && <Avatar bot={bots[0]} size={72} />}
              <h2>{title}</h2>
              <p>{group ? 'Schreib in die Gruppe. Mit @Name sprichst du einen Teammate gezielt an.' : `Schreib ${title} eine Nachricht.`}</p>
              <div className="suggestions">
                {(group ? GROUP_SUGGESTIONS : SUGGESTIONS).map((s) => (
                  <button key={s} className="suggestion" onClick={() => { setInput(s); textarea.current?.focus() }}>{s}</button>
                ))}
              </div>
            </div>
          )}
          {rows}
          {busy &&
            botLine(
              'live',
              speakerBot ?? undefined,
              true,
              true,
              <>
                {speaker?.announcement && (
                  <div className="bubble-row">
                    <div className="bubble"><Rich text={speaker.announcement} bots={bots} /></div>
                  </div>
                )}
                <div className="bubble-row">
                  <div className="bubble">
                    {speaker?.text && !'[nichts]'.startsWith(speaker.text.trim().toLowerCase()) ? <Rich text={speaker.text} bots={bots} /> : <span className="typing"><i /><i /><i /></span>}
                  </div>
                </div>
                {speaker?.activity && (
                  <div className="activity-line">
                    <span className="spinner" /> {speakerBot?.name ?? 'Bot'} {speaker.activity}
                  </div>
                )}
              </>,
            )}
          {queued.map((q) => (
            <div key={q.id} className="msg user queued">
              <div className="bubble-row">
                <div className="bubble">{q.content}</div>
              </div>
              <div className="msg-time user-time">
                Wartet auf Netz · wird dann gesendet <button className="link" onClick={() => dropQueued(q.id)}>Verwerfen</button>
              </div>
            </div>
          ))}
          {notes.map((n, i) => <div key={i} className="status-line">{n}</div>)}
          {error && (
            <div className="banner banner-action">
              <span className="grow">{error}</span>
              {/fetch|network|netzwerk|verbindung|timeout|502|503|504/i.test(error) && (
                <button className="pill-btn small" onClick={() => { setError(''); load() }}><Icon name="retry" size={14} /> Noch einmal</button>
              )}
              <button className="icon" aria-label="Schließen" onClick={() => setError('')}><Icon name="close" size={14} /></button>
            </div>
          )}
          <div ref={bottom} />
        </div>
      </div>

      <div className="composer-wrap" ref={composerWrap}>
        {picker && (
          <ModelPicker
            bots={bots}
            onClose={() => {
              setPicker(false)
              textarea.current?.focus()
            }}
            onChanged={(bot, label) => {
              setPicker(false)
              setNotes([`${bot.name} arbeitet jetzt mit ${label}.`])
              load()
              onChanged()
              textarea.current?.focus()
            }}
          />
        )}
        {slashItems.length > 0 && (
          <div className="slash-menu" role="listbox" aria-label="Befehle und Skills">
            {slashItems.map((item, i) => (
              <button
                key={item.key}
                type="button"
                role="option"
                aria-selected={i === slashIndex}
                className={`slash-item ${i === slashIndex ? 'on' : ''}`}
                onMouseEnter={() => setSlashIndex(i)}
                onMouseDown={(e) => e.preventDefault()}
                onClick={item.pick}
              >
                <span className="slash-icon">{item.key === 'model' ? <Icon name="gear" /> : <SkillIcon size={16} />}</span>
                <strong>{item.title}</strong>
                <span className="muted">{item.hint}</span>
              </button>
            ))}
          </div>
        )}
        {editing && (
          <div className="reply-chip">
            <span className="grow">
              <Icon name="pen" size={14} /> Nachricht bearbeiten <span className="muted">· Senden schickt sie neu, die Antworten darauf werden ersetzt</span>
            </span>
            <button className="icon" title="Nicht bearbeiten" aria-label="Nicht bearbeiten" onClick={cancelEdit}><Icon name="close" size={14} /></button>
          </div>
        )}
        {replyTo && (
          <div className="reply-chip">
            <span className="grow">
              ↩ Antwort an <strong>{replyTo.author === 'user' ? 'dich' : allBots.find((b) => b.id === replyTo.bot_id)?.name ?? 'Bot'}</strong>:{' '}
              <span className="muted">{(parseQuestion(replyTo)?.text || replyTo.content).replace(/\s+/g, ' ').slice(0, 90)}</span>
            </span>
            <button className="icon" title="Nicht mehr antworten" onClick={() => setReplyTo(null)}><Icon name="close" size={14} /></button>
          </div>
        )}
        {files.length > 0 && (
          <div className="pending-files">
            {files.map((f) => (
              <div key={f.key} className={`pending ${f.status}`} title={f.error ?? f.name}>
                {f.previewUrl ? <img src={f.previewUrl} alt="" /> : <span className="att-icon"><Icon name={f.audio ? 'speaker' : 'file'} size={18} /></span>}
                <span className="att-name">{f.name}</span>
                <span className="muted">{f.transcribing ?? (f.status === 'uploading' ? 'lädt …' : f.status === 'error' ? f.error : formatBytes(f.size))}</span>
                {f.audio && !f.transcribing && (
                  <button type="button" className="pill-btn small" onClick={() => makeTranscript(f)} title="Mitschrift und Zusammenfassung vom Bot">Mitschrift</button>
                )}
                {f.transcribing && <span className="spinner" />}
                <button className="icon" onClick={() => removeFile(f)} title="Entfernen" disabled={!!f.transcribing}><Icon name="close" size={14} /></button>
              </div>
            ))}
          </div>
        )}
        <input ref={fileInput} type="file" multiple hidden onChange={(e) => { addFiles([...(e.target.files ?? [])]); e.target.value = '' }} />
        <form
          className="composer"
          onSubmit={(e) => {
            e.preventDefault()
            send()
          }}
        >
          <button
            type="button"
            className="circle small"
            title="Anhängen"
            onClick={(e) => {
              const r = e.currentTarget.getBoundingClientRect()
              setMenu({ x: r.left, y: r.top - (group ? bots.length + 1 : 2) * 40 - 20 })
            }}
          >
            <Icon name="plus" size={20} />
          </button>
          <textarea
            ref={textarea}
            value={input}
            rows={1}
            onChange={(e) => setInput(e.target.value)}
            onPaste={(e) => {
              // Eingefügte Bilder und Dateien (z. B. Screenshots) werden angehängt
              const pasted = [...e.clipboardData.files]
              if (pasted.length > 0) {
                e.preventDefault()
                addFiles(pasted)
              }
            }}
            onKeyDown={(e) => {
              if (slashItems.length > 0) {
                if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
                  e.preventDefault()
                  setSlashIndex((i) => (i + (e.key === 'ArrowDown' ? 1 : slashItems.length - 1)) % slashItems.length)
                  return
                }
                if (e.key === 'Enter' || e.key === 'Tab') {
                  e.preventDefault()
                  slashItems[Math.min(slashIndex, slashItems.length - 1)].pick()
                  return
                }
                if (e.key === 'Escape') {
                  e.preventDefault()
                  setSlashClosed(true)
                  return
                }
              }
              if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault()
                send()
              }
            }}
            placeholder={
              dictation === 'recording'
                ? 'Ich höre zu … Klick aufs Mikrofon zum Beenden, Esc bricht ab'
                : dictation === 'transcribing'
                  ? 'Erkenne Sprache …'
                  : busy
                    ? `${title} arbeitet … Nachtrag schreiben`
                    : `Nachricht an ${title}`
            }
          />
          {dictation === 'recording' && <span className="rec-time">{Math.floor(recSeconds / 60)}:{pad(recSeconds % 60)}</span>}
          {canDictate() && (
            <button
              type="button"
              className={`mic ${dictation}`}
              style={dictation === 'recording' ? { boxShadow: `0 0 0 ${2 + Math.round(level * 8)}px rgba(239, 68, 68, 0.35)` } : undefined}
              title={dictation === 'recording' ? 'Aufnahme beenden' : dictation === 'transcribing' ? 'Erkenne Sprache …' : 'Diktieren'}
              aria-label={dictation === 'recording' ? 'Aufnahme beenden' : 'Diktieren'}
              disabled={dictation === 'transcribing'}
              onClick={toggleDictation}
            >
              {dictation === 'transcribing' ? <span className="spinner" /> : <MicIcon />}
            </button>
          )}
          {busy && !input.trim() && readyIds.length === 0 ? (
            <button type="button" className="send stop" title="Stoppen" aria-label="Stoppen" onClick={() => api.stop(chatId)}><Icon name="stop" size={15} /></button>
          ) : (
            <button type="submit" className="send" title={uploading ? 'Dateien werden noch hochgeladen' : busy ? 'Als Nachtrag senden' : 'Senden'} aria-label={busy ? 'Als Nachtrag senden' : 'Senden'} disabled={(!input.trim() && readyIds.length === 0) || uploading}><Icon name="send" size={18} /></button>
          )}
        </form>
      </div>

      {msgMenu && (
        <ContextMenu
          x={msgMenu.x}
          y={msgMenu.y}
          onClose={() => setMsgMenu(null)}
          header={
            <div className="emoji-row">
              {REACTIONS.slice(0, 6).map((r) => (
                <button key={r} className={parseReactions(msgMenu.m).includes(r) ? 'on' : ''} onClick={() => { react(msgMenu.m, r); setMsgMenu(null) }}>{r}</button>
              ))}
            </div>
          }
          items={[
            { label: 'Antworten', icon: <Icon name="reply" />, onClick: () => startReply(msgMenu.m) },
            { label: 'Kopieren', icon: <Icon name="copy" />, onClick: () => copy(msgMenu.m.id, msgMenu.m.content) },
            ...(editId === msgMenu.m.id ? [{ label: 'Bearbeiten', icon: <Icon name="pen" />, onClick: () => startEdit(msgMenu.m) }] : []),
            ...(retryId === msgMenu.m.id ? [{ label: 'Noch einmal', icon: <Icon name="retry" />, onClick: () => retry(msgMenu.m) }] : []),
            ...(msgMenu.m.author === 'bot' && canSpeak() ? [{ label: speaking === msgMenu.m.id ? 'Vorlesen beenden' : 'Vorlesen', icon: <Icon name="speaker" />, onClick: () => speak(msgMenu.m) }] : []),
            { label: 'Weitere Reaktionen', icon: <Icon name="smile" />, submenu: REACTIONS.slice(6).map((r) => ({ label: r, onClick: () => react(msgMenu.m, r) })) },
            ...(!busy ? [{ label: 'Löschen', icon: <Icon name="trash" />, divider: true, danger: true, onClick: () => remove(msgMenu.m) }] : []),
          ]}
        />
      )}
      {menu && (
        <ContextMenu
          x={menu.x}
          y={menu.y}
          onClose={() => setMenu(null)}
          items={[
            { label: 'Datei anhängen', icon: <Icon name="paperclip" />, onClick: () => fileInput.current?.click() },
            ...(!group && bots[0] ? [{ label: 'Eine Aufgabe beibringen', icon: <Icon name="record" />, onClick: () => setDemoOpen(true) }] : []),
            ...(group ? bots.map((b, i) => ({ label: `@${b.name} ansprechen`, icon: '', divider: i === 0, onClick: () => mention(b) })) : []),
          ]}
        />
      )}

      {demoOpen && bots[0] && <DemoRecorder bot={bots[0]} onClose={() => { setDemoOpen(false); load() }} />}
      {pageOpen && <PageView pageId={pageOpen} bots={allBots} onClose={() => setPageOpen(null)} />}
      {skillEdit && (
        <SkillEditor
          skillId={skillEdit}
          bots={allBots}
          onClose={() => {
            setSkillEdit(null)
            loadSkills()
          }}
        />
      )}
      {routineEdit && (
        <RoutineDialog
          routine={routineEdit.routine}
          onClose={() => setRoutineEdit(null)}
          onSave={(data) =>
            api
              .updateRoutine(routineEdit.routine.id, data)
              .then(() => setRoutineEdit(null))
              .catch((e: Error) => setRoutineError(e.message))
          }
        />
      )}
      {routineError && <div className="top-banner banner">{routineError}</div>}

      {lightbox && <FilePreview file={{ name: lightbox.name, url: fileUrl(lightbox.id), size: lightbox.size, mime: lightbox.mime }} onClose={() => setLightbox(null)} />}
    </div>
  )
}

const LETTERS = 'ABCDEFGH'

/**
 * Rückfrage eines Bots mit Antwortknöpfen (wie bei Grok Bot): Einzelauswahl schickt sofort, Mehrfachauswahl mit „Senden“,
 * eigene Antwort per Enter; ✕ schließt die Frage ohne Antwort. Danach zeigt die Karte nur noch die Antwort mit Häkchen.
 */
export function QuestionCard({ q, busy, onAnswer }: { q: Question; busy: boolean; onAnswer: (b: { answers?: string[]; custom?: string; dismiss?: boolean }) => void }) {
  const [picked, setPicked] = useState<string[]>([])
  const [custom, setCustom] = useState('')
  if (q.status === 'dismissed') {
    return (
      <div className="question done">
        <div className="q-head"><strong>{q.text}</strong></div>
        <span className="muted">Ohne Antwort geschlossen</span>
      </div>
    )
  }
  if (q.status === 'answered') {
    return (
      <div className="question done">
        <div className="q-head"><strong>{q.text}</strong></div>
        <div className="q-options">
          {(q.answers ?? []).map((a) => (
            <div key={a} className="q-option chosen"><span className="grow">{a}</span><span className="q-check"><Icon name="check" size={14} /></span></div>
          ))}
        </div>
      </div>
    )
  }
  const toggle = (o: string) => setPicked((p) => (p.includes(o) ? p.filter((x) => x !== o) : [...p, o]))
  const submit = () => (picked.length || custom.trim()) && onAnswer({ answers: picked, custom: custom.trim() || undefined })
  return (
    <div className="question">
      <div className="q-head">
        <strong>{q.text}</strong>
        <button className="icon" title="Frage schließen" onClick={() => onAnswer({ dismiss: true })}><Icon name="close" size={14} /></button>
      </div>
      {q.hint && <div className="q-hint muted">{q.hint}</div>}
      {q.multiple && <div className="q-hint muted">Mehrere Antworten möglich</div>}
      <div className="q-options">
        {q.options.map((o, i) => (
          <button key={o} className={`q-option ${picked.includes(o) ? 'on' : ''}`} disabled={busy} onClick={() => (q.multiple ? toggle(o) : onAnswer({ answers: [o] }))}>
            <span className="q-key">{LETTERS[i]}</span>
            <span className="grow">{o}</span>
            {picked.includes(o) && <span className="q-check"><Icon name="check" size={14} /></span>}
          </button>
        ))}
      </div>
      {q.custom && (
        <form
          onSubmit={(e) => {
            e.preventDefault()
            submit()
          }}
        >
          <input className="q-custom" placeholder="Eigene Antwort eingeben" value={custom} disabled={busy} onChange={(e) => setCustom(e.target.value)} />
        </form>
      )}
      {q.multiple && (
        <div className="q-actions">
          <button className="pill-btn on" disabled={busy || (!picked.length && !custom.trim())} onClick={submit}>Senden</button>
        </div>
      )}
    </div>
  )
}
