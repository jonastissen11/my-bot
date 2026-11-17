import { randomUUID } from 'node:crypto'
import { db, type Bot, type Chat } from './db.js'
import type { Step } from './providers/types.js'
import { runRound, type RoundEvent } from './orchestrator.js'
import { changed, notify } from './events.js'
import { botsOfChat, dmChatOf } from './chats.js'
import { getSetting, setSetting, userName } from './settings.js'
import type { Attachment } from './uploads.js'
import { parseLogin } from './logins.js'
import { isNothing } from './nothing.js'

/** Was der gerade antwortende Bot bisher geschrieben hat, damit sich ein neu geöffneter Chat live einklinken kann. */
export interface Speaker {
  botId: string
  text: string
  steps: Step[]
}

export interface Snapshot {
  running: boolean
  speaker: Speaker | null
}

interface Run {
  abort: AbortController
  speaker: Speaker | null
}

/** Laufende Antworten pro Chat. Sie laufen auf dem Server weiter, auch wenn der Browser geschlossen wird. */
const runs = new Map<string, Run>()
/** Wer einen Chat gerade live ansieht (offene SSE-Verbindungen), unabhängig davon, ob gerade eine Antwort läuft. */
const watchers = new Map<string, Set<(e: RoundEvent) => void>>()

// Läuft gerade eine Antwort, steht der Chat zusätzlich in der Datenbank. Startet der Server mitten in der Arbeit neu
// (Update, Absturz, Stromausfall), weiß My Bot so beim nächsten Start, welche Antworten abgebrochen sind.
const RUNNING_KEY = 'runningChats'
const storedRunning = (): string[] => {
  try {
    return JSON.parse(getSetting(RUNNING_KEY) ?? '[]') as string[]
  } catch {
    return []
  }
}
const storeRunning = () => setSetting(RUNNING_KEY, JSON.stringify([...runs.keys()]))

export const INTERRUPTED_TEXT = 'Durch einen Neustart von My Bot unterbrochen. Tippe „Noch einmal“, dann fange ich neu an.'

/**
 * Beim Start: Antworten, die beim letzten Beenden noch liefen, bekommen eine Zeile im Chat (mit „Noch einmal“),
 * statt dass deine Frage still ohne Antwort stehen bleibt. Gibt die betroffenen Chats zurück.
 */
export function markInterrupted(now = Date.now()): string[] {
  const ids = storedRunning().filter((id) => !runs.has(id))
  for (const id of ids) {
    const bot = botsOfChat(id)[0]
    if (!bot) continue
    db.prepare("INSERT INTO messages (id, chat_id, author, bot_id, content, source, created_at) VALUES (?, ?, 'bot', ?, ?, 'error', ?)").run(randomUUID(), id, bot.id, INTERRUPTED_TEXT, now)
    db.prepare('UPDATE chats SET unread = 1 WHERE id = ?').run(id)
  }
  storeRunning()
  return ids
}

export const isRunning = (chatId: string) => runs.has(chatId)
export const runningChatIds = () => [...runs.keys()]

export function snapshot(chatId: string): Snapshot {
  const run = runs.get(chatId)
  return { running: !!run, speaker: run?.speaker ?? null }
}

/** Hört auf die Ereignisse eines Chats. Gibt die Abmelde-Funktion zurück. */
export function subscribe(chatId: string, listener: (e: RoundEvent) => void): () => void {
  const set = watchers.get(chatId) ?? new Set()
  set.add(listener)
  watchers.set(chatId, set)
  return () => {
    set.delete(listener)
    if (set.size === 0) watchers.delete(chatId)
  }
}

/** Bricht die laufende Antwort eines Chats ab. */
export function stopRun(chatId: string): boolean {
  const run = runs.get(chatId)
  run?.abort.abort()
  return !!run
}

export { NOTHING } from './nothing.js'

const snippet = (text: string, n = 140) => (text.length > n ? `${text.slice(0, n)}…` : text)

const idleHooks: ((chatId: string) => void)[] = []
/** Wird aufgerufen, sobald in einem Chat keine Antwort mehr läuft (z. B. für wartende Aufträge an Teammates). */
export const onChatIdle = (hook: (chatId: string) => void) => void idleHooks.push(hook)

/**
 * Runden, die starten sollten, während im selben Chat schon eine lief (z. B. eine Routine, während nach einer Freigabe
 * noch die Mail rausging). Sie laufen danach der Reihe nach, statt die laufende Runde zu überschreiben.
 */
const deferred = new Map<string, Parameters<typeof startRound>[0][]>()

/** Chats, deren Bot eine Weck-Nachricht bekommen hat, während er noch arbeitete. Sie laufen danach an. */
const pendingWake = new Set<string>()

/** Pro Bot-Paar höchstens so viele Weckrufe in diesem Zeitfenster, damit sich Bots nicht endlos gegenseitig wecken. */
const WAKE_LIMIT = 6
const WAKE_WINDOW_MS = 10 * 60_000
const wakeLog = new Map<string, number[]>()

/** Darf der Absender den Empfänger jetzt wecken? Zählt den Versuch mit. */
export function allowWake(senderId: string, recipientId: string): boolean {
  const key = `${senderId}>${recipientId}`
  const now = Date.now()
  const recent = (wakeLog.get(key) ?? []).filter((t) => now - t < WAKE_WINDOW_MS)
  if (recent.length >= WAKE_LIMIT) {
    wakeLog.set(key, recent)
    return false
  }
  wakeLog.set(key, [...recent, now])
  return true
}

/**
 * Weckt einen Bot, damit er eine neue Teammate-Nachricht in seinem Chat bearbeitet (ohne neue Nutzernachricht).
 * Arbeitet er gerade, läuft er danach automatisch an.
 */
export function wakeBot(botId: string): void {
  const chat = dmChatOf(botId)
  if (!chat) return
  if (runs.has(chat.id)) {
    pendingWake.add(chat.id)
    return
  }
  startRound({ chat, bots: botsOfChat(chat.id), userName: userName(), to: botId })
}

export function startRound(opts: {
  chat: Chat
  bots: Bot[]
  /** Nachricht des Nutzers; ohne Angabe wird keine neue Nachricht gespeichert (Weckruf eines Teammates). */
  content?: string
  attachments?: Attachment[]
  userName: string
  source?: string
  to?: string
  /** Hinweis für die Benachrichtigung, z. B. der Name der Routine. */
  label?: string
  /** Anweisung nur für diesen Lauf, nicht im Chat (siehe orchestrator.ts). */
  instruction?: string
  /** Antwortet der Bot nur mit „[nichts]“, verschwindet die Antwort spurlos: kein Chat-Eintrag, keine Benachrichtigung. Bei Routinen immer. */
  quietIfNothing?: boolean
  /** Nachricht, auf die der Nutzer antwortet. */
  replyTo?: string
  /** Verspätung einer Routine (JSON, siehe scheduler.ts). */
  late?: string
  /** „Noch einmal“: Der Bot antwortet neu auf das, was schon im Chat steht (ohne neue Nachricht). */
  retry?: boolean
  /** Nachträge, die schon im Chat stehen: Der Bot geht danach darauf ein (mehrere werden zu einer Runde zusammengefasst). */
  followUp?: string[]
  onFinish?: (result: { ok: boolean; error: string }) => void
}): void {
  const { chat } = opts
  if (runs.has(chat.id)) {
    const waiting = deferred.get(chat.id) ?? []
    const earlier = opts.followUp && waiting.find((w) => w.followUp)
    if (earlier) {
      earlier.followUp = [...earlier.followUp!, ...opts.followUp!]
      earlier.instruction = [earlier.instruction, opts.instruction].filter(Boolean).join('\n\n') || undefined
    } else deferred.set(chat.id, [...waiting, opts])
    return
  }
  const run: Run = { abort: new AbortController(), speaker: null }
  runs.set(chat.id, run)
  storeRunning()

  let lastBot = ''
  let lastBotId = ''
  let approvalMessageId = ''
  let approval: string | null = null
  let failure = ''
  let visibleMessages = 0 // Nachrichten mit Text, nur Arbeitsschritte zählen nicht
  let lastMessageId: string | null = null
  let doneSent = false

  const emit = (e: RoundEvent) => {
    switch (e.type) {
      case 'turn_start':
        run.speaker = { botId: e.botId, text: '', steps: [] }
        lastBot = e.name
        lastBotId = e.botId
        break
      case 'delta':
        if (run.speaker) run.speaker.text += e.text
        break
      case 'segment_reset':
        if (run.speaker) run.speaker.text = ''
        break
      case 'step':
        if (run.speaker) {
          const i = run.speaker.steps.findIndex((s) => s.id === e.step.id)
          if (i >= 0) run.speaker.steps[i] = e.step
          else run.speaker.steps.push(e.step)
        }
        break
      case 'turn_done':
        run.speaker = null
        if (e.messageId) {
          lastMessageId = e.messageId
          const row = db.prepare('SELECT content FROM messages WHERE id = ?').get(e.messageId) as { content: string } | undefined
          if (row?.content.trim() && !isNothing(row.content)) visibleMessages++
        }
        if (e.approval) {
          approval = e.approval
          approvalMessageId = e.messageId ?? ''
        }
        break
      case 'error':
        failure = e.message
        break
      case 'done':
        doneSent = true
        break
    }
    for (const listener of watchers.get(chat.id) ?? []) listener(e)
    if (e.type === 'turn_start' || e.type === 'turn_done' || e.type === 'done' || e.type === 'error') changed()
  }

  // Letzte Nachricht vor dem Lauf: Was im selben Moment davor gespeichert wurde (z. B. das Ergebnis, das den Bot weckt), gehört nicht zu ihm
  const startRow = (db.prepare('SELECT COALESCE(MAX(rowid), 0) AS n FROM messages').get() as { n: number }).n
  const finish = () => {
    // Auch nach einem Fehler braucht der Client ein Abschluss-Signal, sonst wartet er ewig.
    if (!doneSent) emit({ type: 'done', truncated: false, pending: [] })
    // Routine oder Rundgang ohne Neuigkeiten: Antwort und die graue Zeile „Routine …“ verschwinden ganz
    const quiet = opts.quietIfNothing || opts.source?.startsWith('routine:')
    if (quiet && !failure && !approval) {
      const fresh = db
        .prepare("SELECT id, content, attachments, question, login, page, skill FROM messages WHERE chat_id = ? AND author = 'bot' AND rowid > ?")
        .all(chat.id, startRow) as { id: string; content: string; attachments: string | null; question: string | null; login: string | null; page: string | null; skill: string | null }[]
      const plain = fresh.every((m) => !m.attachments && !m.question && !m.login && !m.page && !m.skill && (isNothing(m.content) || !m.content.trim()))
      if (fresh.length && plain && fresh.some((m) => isNothing(m.content))) {
        for (const m of fresh) db.prepare('DELETE FROM messages WHERE id = ?').run(m.id)
        db.prepare("DELETE FROM messages WHERE chat_id = ? AND author = 'user' AND source LIKE 'routine:%' AND rowid > ?").run(chat.id, startRow)
        visibleMessages = 0
      }
    }
    const watched = (watchers.get(chat.id)?.size ?? 0) > 0
    runs.delete(chat.id)
    storeRunning()
    opts.onFinish?.({ ok: !failure, error: failure })
    if (!watched && visibleMessages > 0) db.prepare('UPDATE chats SET unread = 1 WHERE id = ?').run(chat.id)
    changed()
    const next = deferred.get(chat.id)?.shift()
    if (next) startRound(next)
    if (!deferred.get(chat.id)?.length) deferred.delete(chat.id)
    // Ein Teammate hat den Bot geweckt, während er arbeitete: jetzt ist er dran (außer der Nutzer hat gestoppt).
    if (pendingWake.delete(chat.id) && !run.abort.signal.aborted) {
      const botId = botsOfChat(chat.id)[0]?.id
      if (botId) wakeBot(botId)
    }
    if (!runs.has(chat.id)) for (const hook of idleHooks) hook(chat.id)
    // Auch bei offenem Chat benachrichtigen: Der Chat des Hauptbots ist in jeder offenen App (auch minimiert oder im
    // Infobereich) ständig verbunden, sonst kam nie ein Hinweis. Ob er gerade sichtbar ist, entscheiden die Geräte selbst
    // (Oberfläche: aktiver Chat und Fenster sichtbar, Desktop-App: Fenster im Vordergrund, Handy-App offen: kein Push).
    // Titel beginnt mit dem Bot-Namen (wird auf dem Handy sonst abgeschnitten); Routinenname steht vorne im Text
    const prefix = opts.label ? `${opts.label} · ` : ''
    const asked = lastMessageId
      ? ((db.prepare('SELECT question FROM messages WHERE id = ?').get(lastMessageId) as { question: string | null } | undefined)?.question ?? null)
      : null
    const loginRow = lastMessageId ? (db.prepare('SELECT login FROM messages WHERE id = ?').get(lastMessageId) as { login: string | null } | undefined) : undefined
    const login = loginRow ? parseLogin(loginRow) : null
    if (login && !approval) {
      notify(
        login.mode === 'screen'
          ? { title: `${lastBot} braucht dich kurz an seinem Bildschirm`, body: `${prefix}${login.service}`, chatId: chat.id, botId: lastBotId }
          : { title: `${lastBot} möchte, dass du dich anmeldest`, body: `${prefix}Bei ${login.service} anmelden · sicheres Formular`, chatId: chat.id, botId: lastBotId },
      )
    } else if (asked && !approval) {
      let text = ''
      try {
        text = (JSON.parse(asked) as { text: string }).text
      } catch {
        // kaputte Frage: Standardtext
      }
      notify({ title: `${lastBot} hat eine Frage`, body: prefix + snippet(text || 'Bitte antworten'), chatId: chat.id, botId: lastBotId })
    } else if (approval) {
      notify({ title: `${lastBot} braucht eine Freigabe`, body: prefix + snippet(approval), chatId: chat.id, botId: lastBotId, approvalMessageId: approvalMessageId || undefined })
    } else if (failure) {
      notify({ title: lastBot || 'Fehler', body: prefix + snippet(failure), chatId: chat.id, botId: lastBotId || undefined })
    } else if (visibleMessages > 0) {
      const row = lastMessageId
        ? (db.prepare('SELECT content FROM messages WHERE id = ?').get(lastMessageId) as { content: string } | undefined)
        : undefined
      notify({ title: lastBot, body: prefix + snippet(row?.content?.trim() || 'Die Arbeit ist erledigt.'), chatId: chat.id, botId: lastBotId })
    }
  }

  runRound({ chat, bots: opts.bots, content: opts.content, attachments: opts.attachments, userName: opts.userName, signal: run.abort.signal, emit, source: opts.source, to: opts.to, instruction: opts.instruction, replyTo: opts.replyTo, late: opts.late, retry: opts.retry, followUp: opts.followUp })
    .catch((e) => emit({ type: 'error', message: e instanceof Error ? e.message : String(e) }))
    .finally(finish)
}
