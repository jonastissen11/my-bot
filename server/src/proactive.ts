import { db, type Bot } from './db.js'
import { botsOfChat, dmChatOf } from './chats.js'
import { isRunning, startRound } from './runs.js'
import { getSetting, setSetting, userName } from './settings.js'
import { checkGmail, describeEvents, takeNewMails, upcomingEvents } from './triggers.js'
import { changed } from './events.js'

// Der Hauptbot (Stern) denkt mit: Alle paar Stunden macht er einen Rundgang über neue Mails, anstehende Termine,
// ungelesene Ergebnisse der Teammates und offene Freigaben. Er meldet sich nur, wenn er etwas Konkretes anbieten kann;
// sonst antwortet er „[nichts]“ und der Rundgang hinterlässt keine Spur (runs.ts, quietIfNothing).

/** Wie oft der Rundgang läuft (Minuten); 0 = aus. */
export const PROACTIVE_CHOICES = [0, 60, 120, 240] as const
const DEFAULT_MINUTES = 120
/** Nur tagsüber, damit niemand nachts geweckt wird. */
const DAY_START = 7
const DAY_END = 22
const TICK_MS = 60_000

export const primaryBotId = (): string | null => {
  const id = getSetting('primaryBot')
  return id && db.prepare('SELECT id FROM bots WHERE id = ?').get(id) ? id : null
}

export function setPrimaryBot(botId: string | null): void {
  setSetting('primaryBot', botId ?? '')
  changed()
}

export const proactiveMinutes = (): number => {
  const v = Number(getSetting('proactive') ?? DEFAULT_MINUTES)
  return (PROACTIVE_CHOICES as readonly number[]).includes(v) ? v : DEFAULT_MINUTES
}

export const setProactiveMinutes = (minutes: number): void => {
  if (!(PROACTIVE_CHOICES as readonly number[]).includes(minutes)) throw new Error('Ungültiger Abstand')
  setSetting('proactive', String(minutes))
}

const time = (ms: number) => new Date(ms).toLocaleString('de-DE', { weekday: 'short', hour: '2-digit', minute: '2-digit' })

/** Was der Hauptbot beim Rundgang sieht. Alles, was er braucht, steht schon drin; Details holt er sich bei Bedarf selbst. */
export async function roundInstruction(botId: string, since: number): Promise<string> {
  await checkGmail().catch(() => [])
  const mails = takeNewMails()
  const events = await upcomingEvents(24).catch(() => [])
  const unread = db
    .prepare(
      `SELECT c.title, (SELECT content FROM messages m WHERE m.chat_id = c.id AND m.content != '' ORDER BY m.created_at DESC LIMIT 1) AS last
       FROM chats c WHERE c.unread = 1 AND c.id NOT IN (SELECT chat_id FROM chat_bots WHERE bot_id = ?)`,
    )
    .all(botId) as { title: string; last: string | null }[]
  const approvals = (db.prepare("SELECT approval FROM messages WHERE approval LIKE '%\"status\":\"pending\"%'").all() as { approval: string }[])
    .map((r) => {
      try {
        return (JSON.parse(r.approval) as { text: string }).text.split('\n')[0]
      } catch {
        return ''
      }
    })
    .filter(Boolean)

  const section = (title: string, lines: string[], empty: string) => `${title}\n${lines.length ? lines.join('\n') : empty}`
  return [
    `# Automatischer Rundgang (nur du siehst das; letzter Rundgang: ${since ? time(since) : 'noch keiner'})`,
    `Schau, ob du ${userName()} gerade etwas abnehmen oder an etwas erinnern solltest.`,
    section('Neue Mails seit dem letzten Rundgang:', mails.map((m) => `- Von ${m.from} · ${m.subject || '(ohne Betreff)'} · ${m.snippet.slice(0, 140)} (Mail-id ${m.id})`), '(keine, oder Gmail ist nicht verbunden)'),
    section('Termine in den nächsten 24 Stunden:', events.length ? [describeEvents(events)] : [], '(keine, oder Kalender ist nicht verbunden)'),
    section(`Ungelesene Chats von Teammates (hat ${userName()} noch nicht gesehen):`, unread.map((u) => `- ${u.title}: ${(u.last ?? '').replace(/\s+/g, ' ').slice(0, 160)}`), '(keine)'),
    section('Offene Freigaben:', approvals.map((a) => `- ${a.slice(0, 160)}`), '(keine)'),
    [
      'So gehst du vor:',
      `- Melde dich nur bei etwas Konkretem und Nützlichem: eine Mail, die eine Antwort oder Handlung braucht; ein Termin, für den etwas vorzubereiten ist (Unterlagen, Wegzeit, Wetter); ein Ergebnis eines Teammates, das ${userName()} sehen sollte; eine Frist oder Aufgabe aus deinem Gedächtnis.`,
      '- Dann schreib kurz, was los ist, und biete konkret an, was du oder ein Teammate tun kann („Soll ich …?“). Mehrere Punkte fasst du in einer Nachricht zusammen.',
      '- Werbung, Newsletter und Benachrichtigungen ohne Handlungsbedarf ignorierst du. Wiederhole nichts, was du schon angeboten hast.',
      '- Gibt es nichts Sinnvolles, antworte ausschließlich mit: [nichts]',
    ].join('\n'),
  ].join('\n\n')
}

/** Startet den Rundgang jetzt (z. B. zum Ausprobieren). Gibt false zurück, wenn kein Hauptbot da ist oder er gerade arbeitet. */
export async function runProactiveRound(): Promise<boolean> {
  const botId = primaryBotId()
  const chat = botId ? dmChatOf(botId) : undefined
  if (!botId || !chat || isRunning(chat.id)) return false
  const since = Number(getSetting('proactive:last') ?? 0)
  setSetting('proactive:last', String(Date.now()))
  const instruction = await roundInstruction(botId, since)
  if (isRunning(chat.id)) return false
  startRound({ chat, bots: botsOfChat(chat.id) as Bot[], userName: userName(), to: botId, instruction, quietIfNothing: true, label: 'Mitgedacht' })
  return true
}

/** Prüft jede Minute, ob ein Rundgang fällig ist (nur tagsüber, im eingestellten Abstand). */
export function startProactive(): void {
  setInterval(() => {
    const minutes = proactiveMinutes()
    if (!minutes || !primaryBotId()) return
    const hour = new Date().getHours()
    if (hour < DAY_START || hour >= DAY_END) return
    const last = Number(getSetting('proactive:last') ?? 0)
    if (Date.now() - last < minutes * 60_000) return
    void runProactiveRound().catch((e) => console.warn('Rundgang des Hauptbots:', e instanceof Error ? e.message : e))
  }, TICK_MS).unref()
}
