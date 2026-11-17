import { randomUUID } from 'node:crypto'
import { db, type Bot, type Chat, type Message } from './db.js'
import { providers } from './providers/index.js'
import type { Step } from './providers/types.js'
import { MarkerStreamFilter, appendMemory, appendUserMemory, extractMarkers, forgetMemory, readMemory, readUserMemory } from './memory.js'
import { executorFor, touchScreen } from './screens.js'
import { recordTiming } from './timing.js'
import { buildFollowUp, buildPrompt, promptHeader } from './prompt.js'
import { dropSession, hash, latestMessage, newMessages, saveSession, usableSession } from './sessions.js'
import { applyRoutineEdit, createRoutine, routinesOf, type RoutineEdit } from './routines.js'
import { describeSchedule, scheduleFromAttrs } from './schedule.js'
import { changed, notify } from './events.js'
import { INBOX, isImage, shareBotFiles, type Attachment } from './uploads.js'
import { join } from 'node:path'
import { allBots, dmChatOf, findBotByName } from './chats.js'
import { allowWake, wakeBot } from './runs.js'
import { approvalRules, getSetting, mailFitsRule, matchApprovalRule, matchExplicitRequest, rememberModel } from './settings.js'
import { appServersFor, appToken } from './apps/store.js'
import { describeAction, eventTitle, forwardInfo, gmailAddress, runAction, type ApprovalAction } from './apps/google.js'
import { historyReport } from './history.js'
import { deviceReport, deviceSummary, runOnDevice } from './device.js'
import type { Question } from './questions.js'
import { closeOpenLogins, fillLogin, inspectLogin, type LoginForm, type LoginRequest } from './logins.js'
import { loginsFor, valuesFor } from './vault.js'
import { pageContents, savePageFromBot, type PageLink } from './pages.js'
import { waitForMaintenance } from './maintenance.js'
import { allSkills, saveSkillFromBot } from './skills.js'
import { applyProfile } from './profile.js'

/** Link auf einen Skill, den ein Bot gespeichert hat (unter seiner Antwort). */
export interface SkillLink {
  id: string
  name: string
  slug: string
  created: boolean
}
import { TOOL_SERVER, applyToolCalls, toolServer, type ToolCall } from './tools.js'
import { delegate } from './delegations.js'
import type { McpServers } from './providers/mcp.js'
import { isNothing } from './nothing.js'

/** Stand von eigenem und gemeinsamem Gedächtnis; ändert sich eins, bekommt eine fortgesetzte Sitzung beide neu. */
const memoryHash = (botId: string) => hash(`${readMemory(botId)}\n---\n${readUserMemory()}`)

/** Zeilen im Chat, wenn ein Bot eine seiner Routinen ändert. */
const ROUTINE_LINES: Record<RoutineEdit['action'], string> = {
  pausieren: 'Routine pausiert',
  fortsetzen: 'Routine läuft wieder',
  loeschen: 'Routine gelöscht',
  aendern: 'Routine geändert',
}

/** Text einer Antwort, die Jonas gestoppt hat, bevor der Bot etwas geschrieben hat. */
const STOPPED = '(Gestoppt)'

/** Maximale Anzahl Bot-Antworten pro Runde (Schutz vor Endlosschleifen und Abo-Verbrauch). */
export const MAX_TURNS = Number(process.env.MAX_TURNS || 6)
/** Höchstdauer einer einzelnen Bot-Antwort inklusive aller Arbeitsschritte. */
const TURN_TIMEOUT_MS = Number(process.env.TURN_TIMEOUT_MS || 20 * 60 * 1000)

export type RoundEvent =
  | { type: 'start'; userMessageId: string }
  | { type: 'turn_start'; botId: string; name: string; sandboxed: boolean }
  | { type: 'delta'; botId: string; text: string }
  | { type: 'segment_reset'; botId: string }
  | { type: 'step'; botId: string; step: Step }
  | { type: 'turn_done'; botId: string; messageId: string | null; remembered: number; approval: string | null }
  | { type: 'done'; truncated: boolean; pending: string[] }
  | { type: 'error'; botId?: string; message: string }

/** Fehlermeldungen der CLIs in Alltagssprache. */
/**
 * Trägt ein Login aus dem Tresor in die offene Anmeldeseite ein. Passen mehrere, entscheidet der Name, den der Bot nennt
 * (Titel, Benutzer oder Hinweis); sonst bleibt es beim Formular. Gibt den Titel des Logins zurück oder null.
 */
async function fillFromVault(botId: string, page: LoginForm, service: string): Promise<string | null> {
  let candidates = loginsFor(page.host).filter((l) => l.auto)
  if (candidates.length > 1) {
    const s = service.toLowerCase()
    candidates = candidates.filter((l) => [l.title, l.username, l.hint].some((x) => x && s.includes(x.toLowerCase())))
  }
  if (candidates.length !== 1) return null
  const values = valuesFor(candidates[0], page.fields)
  if (!values) return null
  try {
    await fillLogin(botId, page.host, values)
    return candidates[0].title
  } catch {
    return null
  }
}

/** So steht eine ausdrücklich verlangte Mail auf der Karte (statt einer Regel). */
export const EXPLICIT_PREFIX = 'Von dir verlangt: '

/** Text, wenn die KI auf eine Nachricht gar nichts zurückgab. */
export const EMPTY_ANSWER = 'Keine Antwort erhalten.'

export function friendlyError(message: string): string {
  if (/Code 13[47]|Code 139|ENOMEM|Resource temporarily unavailable/i.test(message))
    return 'Das KI-Programm ist abgestürzt, vermutlich war der Arbeitsrechner überlastet. Bitte gleich noch einmal versuchen.'
  if (/usage limit|rate limit|limit reached|quota|429/i.test(message)) return `Das Nutzungslimit des Abos ist erreicht. Später noch einmal versuchen. (${message.slice(0, 160)})`
  if (/not logged in|nicht eingeloggt|authentication|401/i.test(message)) return `Das KI-Programm ist nicht angemeldet. (${message.slice(0, 160)})`
  return message.slice(0, 400)
}

const escapeRegex = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/** Findet @Name-Erwähnungen in der Reihenfolge ihres Auftretens. */
export function findMentions(text: string, bots: Bot[], excludeId?: string): Bot[] {
  const hits: { bot: Bot; index: number }[] = []
  for (const bot of bots) {
    if (bot.id === excludeId) continue
    const re = new RegExp(`(^|[^\\p{L}\\p{N}_])@${escapeRegex(bot.name)}(?![\\p{L}\\p{N}_])`, 'iu')
    const m = re.exec(text)
    if (m) hits.push({ bot, index: m.index })
  }
  return hits.sort((a, b) => a.index - b.index).map((h) => h.bot)
}

function lastResponder(chatId: string, bots: Bot[]): Bot | undefined {
  const row = db
    .prepare("SELECT bot_id FROM messages WHERE chat_id = ? AND author = 'bot' AND bot_id IS NOT NULL ORDER BY created_at DESC, rowid DESC LIMIT 1")
    .get(chatId) as { bot_id: string } | undefined
  return bots.find((b) => b.id === row?.bot_id)
}

/** Nachtrag: Deine Nachricht, während der Bot noch arbeitet, steht sofort im Chat; beantwortet wird sie danach. */
export const saveFollowUp = (chatId: string, content: string, extra: { attachments?: Attachment[]; replyTo?: string } = {}) =>
  saveMessage(chatId, 'user', null, content, extra)

function saveMessage(
  chatId: string,
  author: 'user' | 'bot',
  botId: string | null,
  content: string,
  extra: { steps?: Step[]; source?: string; approval?: string; actions?: ApprovalAction[]; attachments?: Attachment[]; question?: Question; replyTo?: string; login?: LoginRequest; skill?: SkillLink; page?: PageLink; late?: string } = {},
): string {
  const id = randomUUID()
  db.prepare('INSERT INTO messages (id, chat_id, author, bot_id, content, steps, source, approval, attachments, question, reply_to, login, skill, page, late, created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)').run(
    id,
    chatId,
    author,
    botId,
    content,
    extra.steps?.length ? JSON.stringify(extra.steps) : null,
    extra.source ?? null,
    extra.approval ? JSON.stringify({ text: extra.approval, status: 'pending', ...(extra.actions?.length ? { actions: extra.actions } : {}) }) : null,
    extra.attachments?.length ? JSON.stringify(extra.attachments) : null,
    extra.question ? JSON.stringify(extra.question) : null,
    extra.replyTo ?? null,
    extra.login ? JSON.stringify(extra.login) : null,
    extra.skill ? JSON.stringify(extra.skill) : null,
    extra.page ? JSON.stringify(extra.page) : null,
    extra.late ?? null,
    Date.now(),
  )
  changed()
  return id
}

/**
 * Verarbeitet eine Nutzernachricht: Die angesprochenen Bots antworten nacheinander,
 * und wenn ein Bot in seiner Antwort einen anderen mit @ anspricht, ist dieser als Nächstes dran.
 * Der synchrone Anfang (Nachricht speichern) ist beim Rückgabe des Promise bereits erledigt.
 */
export async function runRound(opts: {
  chat: Chat
  bots: Bot[]
  /** Nachricht des Nutzers. Ohne Angabe läuft nur der Bot an (Weckruf eines Teammates), es wird nichts gespeichert. */
  content?: string
  /** Dateien, die der Nutzer mit der Nachricht geschickt hat (liegen schon im Ordner „Eingang“ der Bots). */
  attachments?: Attachment[]
  userName: string
  signal: AbortSignal
  emit: (e: RoundEvent) => void
  /** Woher die Nachricht stammt, z. B. "routine:Morgenbriefing". */
  source?: string
  /** Bot, der antworten soll (z. B. bei Freigaben und Routinen); sonst wie üblich per @-Erwähnung oder letzter Antwortender. */
  to?: string
  /** Einmalige Anweisung für den ersten Bot dieser Runde (z. B. Rundgang des Hauptbots), wird nicht gespeichert. */
  instruction?: string
  /** Nachricht, auf die der Nutzer antwortet. */
  replyTo?: string
  /** JSON {scheduledAt, reason}, wenn eine Routine verspätet startet. */
  late?: string
  /** „Noch einmal“: Antwort auf das, was schon im Chat steht. */
  retry?: boolean
  /** Antwort auf Nachträge, die schon im Chat stehen (siehe saveFollowUp). */
  followUp?: string[]
}): Promise<void> {
  const { chat, bots, content, userName, signal, emit } = opts

  const target = opts.to ? bots.find((b) => b.id === opts.to) : undefined
  const mentioned = content ? findMentions(content, bots) : []
  const first = target ? [target] : mentioned.length ? mentioned : [lastResponder(chat.id, bots) ?? bots[0]]
  if (content || opts.attachments?.length) {
    emit({ type: 'start', userMessageId: saveMessage(chat.id, 'user', null, content ?? '', { source: opts.source, attachments: opts.attachments, replyTo: opts.replyTo, late: opts.late }) })
  }
  else emit({ type: 'start', userMessageId: '' })

  // Nachträge: Sie stehen schon im Chat (vor der letzten Antwort), der Bot soll jetzt darauf eingehen
  const followUpNote = opts.followUp?.length
    ? `${userName} hat nachgeschoben, während du noch gearbeitet hast (steht im Verlauf vor deiner letzten Antwort):\n${opts.followUp.map((t) => `„${t}“`).join('\n')}\nGeh jetzt darauf ein. Wiederhole nicht, was du gerade schon geschrieben hast.`
    : ''
  const firstInstruction = [followUpNote, opts.instruction].filter(Boolean).join('\n\n') || undefined
  const queue: Bot[] = [...first]
  const team = allBots()
  const botNames = new Map(team.map((b) => [b.id, b.name]))
  let turns = 0
  /** Suchen im Verlauf in dieser Runde (danach geht es ohne weitere Suche weiter) */
  let lookups = 0

  while (queue.length > 0 && turns < MAX_TURNS && !signal.aborted) {
    const bot = queue.shift()!
    turns++
    const startedAt = Date.now()
    let firstOutputAt = 0
    const provider = providers[bot.provider]
    if (!provider) {
      emit({ type: 'error', botId: bot.id, message: `Anbieter "${bot.provider}" von ${bot.name} existiert nicht mehr` })
      return
    }

    // Wird der Arbeitsrechner gerade aktualisiert oder zurückgesetzt, erst warten: sonst liefe der Bot ohne Werkzeuge auf dem PC
    await waitForMaintenance()
    const exec = await executorFor(bot.id)
    const readyAt = Date.now()
    emit({ type: 'turn_start', botId: bot.id, name: bot.name, sandboxed: exec.sandboxed })

    const steps: Step[] = []
    const upsert = (step: Step) => {
      const i = steps.findIndex((s) => s.id === step.id)
      if (i >= 0) steps[i] = step
      else steps.push(step)
      firstOutputAt ||= Date.now()
      emit({ type: 'step', botId: bot.id, step })
    }

    // Text des aktuellen Abschnitts: roh (mit Markern) und sichtbar (ohne).
    let raw = ''
    let visible = ''
    let filter = new MarkerStreamFilter()
    const notes: string[] = []
    const sharedNotes: string[] = []
    let noteCount = 0

    const turnSignal = AbortSignal.any([signal, AbortSignal.timeout(TURN_TIMEOUT_MS)])

    try {
      // Apps nur im Arbeitsrechner: dort laufen die Werkzeuge, auf dem PC antworten die Bots nur mit Text
      const apps = exec.sandboxed ? await appServersFor(bot.id) : { servers: {}, labels: [], ids: [] as string[], blocked: [] as string[] }
      // My-Bot-Werkzeuge (Teammate beauftragen, merken, Routine, Freigabe) nur im Arbeitsrechner, dort laufen Werkzeuge.
      // Mails senden und Termine löschen gehören auch dazu: My Bot führt sie erst nach Jonas' Freigabe selbst aus.
      const tools: McpServers = exec.sandboxed
        ? { [TOOL_SERVER]: toolServer(team.filter((b) => b.id !== bot.id), { gmail: apps.ids.includes('gmail') && !apps.blocked.includes('mail_senden'), gcal: apps.ids.includes('gcal') && !apps.blocked.includes('termin_loeschen'), browser: !!exec.display, routines: routinesOf(bot.id).map((r) => r.name), skills: Object.fromEntries(allSkills(bot.id).map((s) => [s.slug, s.instructions])), pages: pageContents(bot.id), rules: !!approvalRules().trim(), device: deviceSummary() }) }
        : {}
      const toolCalls: ToolCall[] = []
      // Vom Werkzeug-Server abgelehnte Aufrufe: Der Bot hat die Fehlermeldung bekommen und es meist richtig wiederholt
      const failedCalls = new Set<string>()
      // Der Prompt zeigt nur die letzten Nachrichten: nicht den ganzen Verlauf laden (Fehlerzeilen fallen dort noch heraus)
      const history = (db
        .prepare("SELECT * FROM messages WHERE chat_id = ? AND (content != '' OR attachments IS NOT NULL) AND (source IS NULL OR source != 'error') ORDER BY created_at DESC, rowid DESC LIMIT 200")
        .all(chat.id) as unknown as Message[]).reverse()
      const promptOpts = {
        bot,
        others: bots.filter((b) => b.id !== bot.id),
        team: allBots().filter((b) => b.id !== bot.id),
        history,
        botNames,
        userName,
        sandboxed: exec.sandboxed,
        cwd: exec.cwd,
        hasScreen: !!exec.display,
        apps: apps.labels,
        primary: getSetting('primaryBot') === bot.id,
        // Die Anweisung gilt nur für den Bot, für den die Runde gestartet wurde, und nur einmal
        instruction: turns === 1 ? firstInstruction : undefined,
      }

      // Durchgehendes Gespräch (nur im Arbeitsrechner): Sitzung fortsetzen und nur das Neue schicken, sonst neu anfangen
      const resumable = exec.sandboxed && !!provider.resumable
      const headerHash = hash(promptHeader(promptOpts))
      const cursor = latestMessage(chat.id)
      let session = resumable ? usableSession(bot.id, chat.id, { provider: bot.provider, model: bot.model, headerHash }) : null
      let sessionId = ''
      const promptFor = (s: typeof session) =>
        s
          ? buildFollowUp({ bot, botNames, userName, messages: newMessages(chat.id, bot.id, s.cursor), memoryChanged: memoryHash(bot.id) !== s.memory_hash, instruction: promptOpts.instruction })
          : buildPrompt(promptOpts)

      const images = (opts.attachments ?? [])
        .filter((a) => isImage(a.mime))
        .map((a) => (exec.sandboxed ? `${exec.cwd}/${INBOX}/${a.saved}` : join(exec.cwd, INBOX, a.saved)))

      // Hat der Bot schon etwas gezeigt? Dann darf ein fehlgeschlagenes Fortsetzen nicht neu gestartet werden.
      // Stand des Gedächtnisses, den der Bot in diesem Lauf kennt; was andere währenddessen merken, bekommt er beim nächsten Mal
      const knownMemory = memoryHash(bot.id)
      let streamed = false
      const attempt = (s: typeof session) => provider.run({
        prompt: promptFor(s),
        images,
        model: bot.model,
        exec,
        apps: { ...apps.servers, ...tools },
        onToolCall: (call) => toolCalls.push(call),
        onToolFailed: (id) => failedCalls.add(id),
        signal: turnSignal,
        session: resumable ? { resume: s?.session_id } : undefined,
        onSession: (id) => (sessionId = id),
        onDelta: (text) => {
          streamed = true
          firstOutputAt ||= Date.now()
          raw += text
          const shown = filter.push(text)
          if (shown) {
            visible += shown
            emit({ type: 'delta', botId: bot.id, text: shown })
          }
        },
        onSegmentEnd: () => {
          streamed = true
          // Alles, was bisher als Text kam, war ein Zwischenkommentar vor der Tool-Arbeit.
          visible += filter.flush()
          const segment = extractMarkers(raw)
          notes.push(...segment.notes)
          sharedNotes.push(...segment.sharedNotes)
          if (visible.trim()) upsert({ id: `note-${++noteCount}`, kind: 'note', title: extractMarkers(visible).text, status: 'done' })
          raw = ''
          visible = ''
          filter = new MarkerStreamFilter()
          emit({ type: 'segment_reset', botId: bot.id })
        },
        onStep: (step) => {
          streamed = true
          upsert(step)
        },
        // Für die Modellauswahl: welches Modell steckt gerade hinter „sonnet“, „Standard“ …
        onModel: (name) => rememberModel(bot.provider, bot.model, name),
      })

      // Wird der Arbeitsrechner gerade aktualisiert (nachts), kurz warten statt ein halb ausgetauschtes Programm zu starten
      await waitForMaintenance()
      let full: string
      try {
        full = await attempt(session)
      } catch (e) {
        // Sitzung nicht mehr da (z. B. Arbeitsrechner neu aufgesetzt) oder kaputt: einmal mit vollständigem Prompt neu anfangen
        if (!session || streamed || turnSignal.aborted) throw e
        dropSession(bot.id, chat.id)
        session = null
        sessionId = ''
        full = await attempt(null)
      }

      touchScreen(bot.id) // Bildschirm bleibt nach dem Auftrag noch eine Weile wach
      const tail = filter.flush()
      if (tail) emit({ type: 'delta', botId: bot.id, text: tail })

      const markers = extractMarkers(full)
      const actions = applyToolCalls(toolCalls.filter((c) => !failedCalls.has(c.id)), markers)
      notes.push(...markers.notes)
      sharedNotes.push(...markers.sharedNotes)
      // Hat jemand anderes das Gedächtnis während des Laufs geändert? Dann bekommt der Bot es beim nächsten Mal neu
      const othersUnchanged = memoryHash(bot.id) === knownMemory
      for (const f of actions.forgets) forgetMemory(f.text, f.shared ? undefined : bot.id)
      for (const note of notes) appendMemory(bot.id, note)
      for (const note of sharedNotes) appendUserMemory(note)

      // Sitzung für die nächste Nachricht merken (das Gedächtnis inklusive der eigenen neuen Notizen kennt der Bot)
      if (resumable && sessionId) {
        saveSession({
          bot_id: bot.id,
          chat_id: chat.id,
          provider: bot.provider,
          model: bot.model,
          session_id: sessionId,
          header_hash: headerHash,
          memory_hash: othersUnchanged ? memoryHash(bot.id) : knownMemory,
          cursor,
          turns: session && session.session_id === sessionId ? session.turns + 1 : 1,
        })
      } else if (resumable) dropSession(bot.id, chat.id)

      // Routinen, die der Bot per Nachricht angelegt hat.
      for (const [i, r] of markers.routines.entries()) {
        const name = r.attrs.name?.trim() || `Routine ${i + 1}`
        try {
          const schedule = scheduleFromAttrs(r.attrs)
          createRoutine(bot.id, name, r.prompt, schedule)
          upsert({ id: `routine-${i}`, kind: 'tool', title: `Routine angelegt: ${name} (${describeSchedule(schedule)})`, status: 'done', line: { text: 'Routine erstellt', name, routine: true } })
        } catch (e) {
          upsert({ id: `routine-${i}`, kind: 'tool', title: `Routine „${name}“ nicht angelegt: ${e instanceof Error ? e.message : e}`, status: 'error' })
        }
      }

      // Änderungen an eigenen Routinen (pausieren, fortsetzen, löschen, Zeit oder Aufgabe ändern)
      for (const [i, edit] of actions.routineEdits.entries()) {
        try {
          const title = applyRoutineEdit(bot.id, edit)
          const name = edit.action === 'aendern' && edit.newName ? edit.newName : edit.name
          upsert({ id: `routine-edit-${i}`, kind: 'tool', title, status: 'done', line: { text: ROUTINE_LINES[edit.action], name, routine: edit.action !== 'loeschen' } })
        } catch (e) {
          upsert({ id: `routine-edit-${i}`, kind: 'tool', title: `Routine „${edit.name}“ nicht geändert: ${e instanceof Error ? e.message : e}`, status: 'error' })
        }
      }

      // Name, Label und Anweisungen, die der Bot über sich festhält (z. B. beim Kennenlernen)
      for (const [i, p] of actions.profiles.entries()) {
        try {
          const before = bot.name
          const title = applyProfile(bot.id, p)
          const renamed = p.name?.trim() && p.name.trim() !== before
          upsert({ id: `profile-${i}`, kind: 'tool', title, status: 'done', line: renamed ? { text: 'Umbenannt in', name: p.name!.trim() } : { text: 'Profil aktualisiert' } })
        } catch (e) {
          upsert({ id: `profile-${i}`, kind: 'tool', title: `Profil nicht gespeichert: ${e instanceof Error ? e.message : e}`, status: 'error' })
        }
      }

      // Skills, die der Bot gespeichert hat; der erste erscheint als Link unter seiner Antwort
      let skillLink: SkillLink | undefined
      for (const [i, s] of actions.skills.entries()) {
        try {
          const { skill, created } = saveSkillFromBot(bot.id, s)
          skillLink ??= { id: skill.id, name: skill.name, slug: skill.slug, created }
          upsert({ id: `skill-${i}`, kind: 'tool', title: `Skill ${created ? 'gespeichert' : 'überarbeitet'}: ${skill.name}`, status: 'done' })
        } catch (e) {
          upsert({ id: `skill-${i}`, kind: 'tool', title: `Skill „${s.name}“ nicht gespeichert: ${e instanceof Error ? e.message : e}`, status: 'error' })
        }
      }

      // Seiten, die der Bot gebaut oder aktualisiert hat; die erste erscheint als Link unter seiner Antwort
      let pageLink: PageLink | undefined
      for (const [i, p] of actions.pages.entries()) {
        try {
          const { page, created } = savePageFromBot(bot.id, p.title, p.content)
          pageLink ??= { id: page.id, title: page.title, created }
          upsert({ id: `page-${i}`, kind: 'tool', title: `Seite ${created ? 'erstellt' : 'aktualisiert'}: ${page.title}`, status: 'done' })
        } catch (e) {
          upsert({ id: `page-${i}`, kind: 'tool', title: `Seite „${p.title}“ nicht gespeichert: ${e instanceof Error ? e.message : e}`, status: 'error' })
        }
      }

      // Private Nachrichten an andere Teammates (leise, oder mit priority: weckt den Empfänger sofort).
      const toWake: string[] = []
      for (const [i, s] of markers.sends.entries()) {
        if (isNothing(s.text)) continue // „[nichts]“ an einen Teammate: nichts zuzustellen
        const recipient = findBotByName(s.to, bot.id)
        const dm = recipient && dmChatOf(recipient.id)
        if (!recipient || !dm) {
          upsert({ id: `send-${i}`, kind: 'send', title: s.to, output: `Nicht gesendet: Es gibt keinen Teammate „${s.to}“.`, status: 'error' })
          continue
        }
        let priority = s.priority
        let note = ''
        if (priority && !allowWake(bot.id, recipient.id)) {
          priority = false
          note = ' (zu viele Weckrufe in kurzer Zeit: leise zugestellt)'
          notify({ title: 'Bots schreiben sich sehr oft', body: `${bot.name} → ${recipient.name}: Weckrufe wurden gedrosselt.`, chatId: chat.id })
        }
        saveMessage(dm.id, 'bot', bot.id, s.text, { source: `from-bot:${bot.id}:${priority ? 1 : 0}` })
        upsert({ id: `send-${i}`, kind: 'send', title: recipient.name, botId: recipient.id, output: s.text + note, status: 'done' })
        if (priority) toWake.push(recipient.id)
      }

      // Aufträge an Teammates: Der Empfänger fängt sofort an, sein Ergebnis kommt hierher zurück.
      for (const [i, d] of actions.delegations.entries()) {
        const recipient = findBotByName(d.to, bot.id)
        if (!recipient || !allowWake(bot.id, recipient.id) || !delegate({ fromId: bot.id, toId: recipient.id, task: d.task, originChatId: chat.id })) {
          upsert({ id: `task-${i}`, kind: 'send', title: d.to, output: `Nicht beauftragt: ${recipient ? 'zu viele Aufträge in kurzer Zeit' : `Es gibt keinen Teammate „${d.to}“.`}`, status: 'error' })
          continue
        }
        upsert({ id: `task-${i}`, kind: 'send', title: recipient.name, botId: recipient.id, output: d.task, status: 'done' })
      }

      // Suche im Verlauf als Schritt zeigen; die Treffer bekommt der Bot gleich danach (unten)
      for (const [i, q] of actions.lookups.entries()) {
        upsert({ id: `lookup-${i}`, kind: 'tool', title: `Im Verlauf gesucht: ${q.suche}`, status: 'done', line: { text: 'Im Verlauf gesucht', name: q.suche } })
      }

      // Lesen und Suchen auf deinem Rechner: als Schritt zeigen und gleich ausführen, Ergebnis bekommt der Bot unten
      const deviceResults: string[] = []
      for (const [i, r] of actions.deviceReads.slice(0, 3).entries()) {
        const title = r.job.aktion === 'suchen' ? `Auf deinem Rechner gesucht: ${r.job.pfad}` : `${r.job.aktion === 'ordner' ? 'Ordner angesehen' : 'Datei gelesen'}: ${r.job.pfad || 'freigegebener Ordner'}`
        upsert({ id: `device-${i}`, kind: 'tool', title, status: 'running' })
        const result = await runOnDevice(r.job, r.geraet)
        upsert({ id: `device-${i}`, kind: 'tool', title, status: result.ok ? 'done' : 'error', line: { text: r.job.aktion === 'suchen' ? 'Auf deinem Rechner gesucht' : 'Auf deinem Rechner nachgesehen', name: r.job.pfad || 'Ordner' } })
        deviceResults.push(deviceReport(r.job, result))
      }

      // Weitergeleitete Mails mit ihrem echten Betreff und Absender zeigen
      for (const a of actions.approvals) {
        if (a.type !== 'mail' || !a.mail.weiterleiten) continue
        const token = await appToken('gmail')
        const info = token ? await forwardInfo(token, a.mail.weiterleiten) : null
        if (info) {
          a.mail.betreff ||= info.subject
          a.mail.original = info.original
        }
      }

      // Termine zum Löschen mit ihrem echten Titel zeigen, nicht mit dem, was der Bot angibt
      for (const a of actions.approvals) {
        if (a.type !== 'termin_loeschen') continue
        const token = await appToken('gcal')
        a.titel = (token && (await eventTitle(token, a.id, a.kalender))) || a.titel
      }

      // Läuft ein Schritt beim Abbruch noch, als abgebrochen kennzeichnen.
      for (const s of steps) if (s.status === 'running') s.status = 'error'
      const approvalTexts = [...markers.approvals, ...actions.approvals.map(describeAction)]
      // Freigabe-Regeln: Beruft sich der Bot bei jeder Aktion auf eine Regel, die wirklich so in den Einstellungen steht,
      // führt My Bot sie gleich aus und weckt ihn mit dem Ergebnis, statt Jonas zu fragen.
      // Ausdrücklich verlangt: Eine Mail, die du in deiner Nachricht wörtlich in Auftrag gegeben hast, braucht keine Karte
      const asked = turns === 1 && content && !opts.source ? content : ''
      const explicitRule = (a: ApprovalAction) => {
        const hit = a.type === 'mail' && a.ausdruecklich && asked ? matchExplicitRequest(a.ausdruecklich, asked) : null
        return hit ? `${EXPLICIT_PREFIX}„${hit}“` : null
      }
      const autoRules = !markers.approvals.length && actions.approvals.length ? actions.approvals.map((a) => (a.regel ? matchApprovalRule(a.regel) : null) ?? explicitRule(a)) : []
      // Bei Mails muss die Regel auch zu den Empfängern passen (eigene Adresse oder in der Regel genannt)
      if (autoRules.length && autoRules.every(Boolean) && actions.approvals.some((a) => a.type === 'mail')) {
        const token = await appToken('gmail')
        const own = token ? await gmailAddress(token) : null
        actions.approvals.forEach((a, i) => {
          if (a.type !== 'mail') return
          const recipients = [a.mail.an, a.mail.cc ?? ''].join(',').split(',').filter((r) => r.trim())
          if (!mailFitsRule(recipients, autoRules[i]!.replace(EXPLICIT_PREFIX, ''), own)) autoRules[i] = null
        })
      }
      let autoApproval: { rule: string; result: string; content: string } | null = null
      if (autoRules.length && autoRules.every(Boolean)) {
        const done = []
        for (const a of actions.approvals) done.push(await runAction(a, appToken))
        const results = done.map((r) => r.text).join('\n')
        const rule = [...new Set(autoRules as string[])].join(' · ')
        autoApproval = {
          rule,
          result: done.every((r) => r.ok) ? (done.length === 1 ? done[0].text : 'Alles erledigt') : results,
          content: `Automatisch erlaubt nach der Regel „${rule}“: ${approvalTexts.join('\n\n')}\n\nErgebnis (von My Bot ausgeführt): ${results}\nBestätige es kurz oder mach mit dem Rest weiter.`,
        }
      }
      const approval = approvalTexts.length && !autoApproval ? approvalTexts.join('\n\n') : null
      // Rückfrage mit Antwortknöpfen: eine Karte je Lauf (stellt der Bot mehrere, gilt die erste)
      const question = actions.questions[0]
      // Dateien, die der Bot zeigt, hängen als Karten an seiner Antwort
      const shared = shareBotFiles(bot.id, actions.files)
      for (const [i, path] of shared.missing.entries()) {
        upsert({ id: `file-${i}`, kind: 'tool', title: `Datei nicht gezeigt: ${path} (nicht gefunden, zu groß oder außerhalb seines Ordners)`, status: 'error' })
      }
      // Anmeldung im sicheren Formular: Adresse und Symbol kommen aus dem Browser, nicht vom Bot
      let login: LoginRequest | undefined
      let page: Awaited<ReturnType<typeof inspectLogin>> | null = null
      if (actions.logins[0] && !question) {
        page = await inspectLogin(bot.id).catch(() => null)
        closeOpenLogins(chat.id)
        login = { service: actions.logins[0].service, host: page?.host ?? '', ...(page?.icon ? { icon: page.icon } : {}), status: 'open', mode: actions.logins[0].mode }
      }
      // Gestoppt, bevor der Bot etwas geschrieben hat: sagen, warum die Schritte rot sind
      if (signal.aborted && !markers.text && steps.length) markers.text = STOPPED
      const said = markers.text || steps.length || approval || autoApproval || question || shared.files.length || login || skillLink || pageLink
      // Kam auf deine Nachricht gar nichts zurück, nicht still bleiben: Zeile „Keine Antwort erhalten“ mit „Noch einmal“
      // (wie ein Fehler nicht Teil des Prompts). Weckrufe und Rundgänge dürfen dagegen leer ausgehen.
      const expected = turns === 1 && !signal.aborted && (!!content || !!opts.attachments?.length || !!opts.retry || !!opts.followUp) && !opts.source?.startsWith('routine:')
      const messageId = said
        ? saveMessage(chat.id, 'bot', bot.id, markers.text, { steps, approval: approval ?? undefined, actions: actions.approvals, question, attachments: shared.files, login, skill: skillLink, page: pageLink })
        : expected
          ? saveMessage(chat.id, 'bot', bot.id, EMPTY_ANSWER, { source: 'error' })
          : null
      // Automatisch erlaubt: Karte gleich als erledigt zeigen; der Bot erfährt danach das Ergebnis (Nachricht im Chat ausgeblendet).
      if (autoApproval && messageId) {
        const { rule, result } = autoApproval
        db.prepare('UPDATE messages SET approval = ? WHERE id = ?').run(JSON.stringify({ text: approvalTexts.join('\n\n'), status: 'approved', actions: actions.approvals, rule, result }), messageId)
        saveMessage(chat.id, 'user', null, autoApproval.content, { source: `auto:${messageId}` })
        queue.unshift(bot)
      }
      // Suche im Verlauf: Treffer als Nachricht von My Bot (im Chat ausgeblendet), dann macht der Bot gleich weiter.
      // Höchstens drei Suchen je Runde, damit er nicht endlos sucht.
      if (actions.lookups.length && !approval && !question && !login && !autoApproval) {
        if (lookups++ < 3) {
          const report = actions.lookups.slice(0, 2).map((q) => historyReport(bot.id, q, userName, chat.id)).join('\n\n')
          saveMessage(chat.id, 'user', null, report, { source: `lookup:${messageId ?? bot.id}` })
          queue.unshift(bot)
        }
      }
      // Dein Rechner: Ergebnis von Lesen/Suchen als Nachricht von My Bot, dann macht der Bot weiter (wie bei der Suche im Verlauf)
      if (deviceResults.length && !approval && !question && !login && !autoApproval) {
        if (lookups++ < 3) {
          saveMessage(chat.id, 'user', null, deviceResults.join('\n\n') + '\n\nMach jetzt damit weiter.', { source: `lookup:${messageId ?? bot.id}` })
          queue.unshift(bot)
        }
      }
      // Tresor: Liegt für diese Seite genau ein passendes Login bereit (und darf My Bot es selbst eintragen), trägt My Bot es
      // ein und weckt den Bot gleich wieder, statt dich das Formular ausfüllen zu lassen.
      if (login && login.mode !== 'screen' && page && messageId && !approval && !question) {
        const filled = await fillFromVault(bot.id, page, login.service)
        if (filled) {
          db.prepare('UPDATE messages SET login = ? WHERE id = ?').run(JSON.stringify({ ...login, status: 'done', vault: filled }), messageId)
          saveMessage(chat.id, 'user', null, `My Bot hat das gespeicherte Login „${filled}“ für ${page.host} aus dem Tresor eingetragen und abgeschickt. Prüf, ob die Anmeldung geklappt hat, und mach weiter.`, { source: `login:${messageId}` })
          login = undefined
          queue.unshift(bot)
        }
      }
      recordTiming({ bot: bot.name, at: startedAt, prepare: readyAt - startedAt, first: firstOutputAt ? firstOutputAt - startedAt : null, total: Date.now() - startedAt, sandboxed: exec.sandboxed })
      emit({ type: 'turn_done', botId: bot.id, messageId, remembered: notes.length + sharedNotes.length, approval })
      // Erst nach dem Speichern wecken, damit der Empfänger den aktuellen Stand sieht.
      for (const id of new Set(toWake)) wakeBot(id)

      // Bei einer offenen Freigabe, Rückfrage oder Anmeldung wartet der Bot auf den Nutzer, statt andere weiterzureichen.
      if (approval || question || login) {
        queue.length = 0
        break
      }
      // Wer wird in der Antwort angesprochen? (nur Bots, die nicht schon in der Warteschlange sind)
      for (const next of findMentions(markers.text, bots, bot.id)) {
        if (!queue.some((q) => q.id === next.id)) queue.push(next)
      }
    } catch (e) {
      const timedOut = turnSignal.aborted && !signal.aborted
      const message = timedOut ? `Zeitlimit von ${Math.round(TURN_TIMEOUT_MS / 60000)} Minuten erreicht` : e instanceof Error ? e.message : String(e)
      emit({ type: 'error', botId: bot.id, message: `${bot.name}: ${message}` })
      dropSession(bot.id, chat.id) // nach einem Fehler sauber neu anfangen
      for (const s of steps) if (s.status === 'running') s.status = 'error'
      // Im Chat festhalten, sonst sieht man später nicht, warum der Bot geschwiegen hat (nicht Teil des Prompts)
      if (!signal.aborted) saveMessage(chat.id, 'bot', bot.id, friendlyError(message), { steps, source: 'error' })
      else if (steps.length) saveMessage(chat.id, 'bot', bot.id, STOPPED, { steps })
      return
    }
  }

  emit({ type: 'done', truncated: queue.length > 0 && !signal.aborted, pending: queue.map((b) => b.name) })
}
