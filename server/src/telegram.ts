import { randomBytes } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { db, type Message } from './db.js'
import { botsOfChat, dmChatOf } from './chats.js'
import { isRunning, onChatIdle, onRoundDone, startRound, type RoundInfo } from './runs.js'
import { primaryBotId } from './proactive.js'
import { getSetting, setSetting, userName } from './settings.js'
import { parseQuestion } from './questions.js'
import { parseLogin } from './logins.js'
import { changed } from './events.js'
import { deliver, isImage, saveUpload, uploadFile, type Attachment } from './uploads.js'

// Telegram: Du schreibst deinem Hauptbot aus Telegram heraus, seine Antworten kommen dort zurück. Der Server holt neue Nachrichten
// selbst bei Telegram ab („long polling“), deshalb muss der Heimserver nicht aus dem Internet erreichbar sein.
// Nur das eine Telegram-Konto, das sich über den Link aus den Einstellungen verbunden hat, kommt durch; alle anderen werden ignoriert.

/** Für Tests auf ein nachgebautes Telegram umleitbar. */
const API = () => process.env.TELEGRAM_API || 'https://api.telegram.org'
/** So lange wartet eine Abfrage bei Telegram auf neue Nachrichten (Sekunden). */
const POLL_SECONDS = Number(process.env.TELEGRAM_POLL_SECONDS || 50)
/** Telegram nimmt höchstens 4096 Zeichen pro Nachricht. */
const MAX_TEXT = 4000
/** Bots dürfen bei Telegram höchstens 20 MB herunterladen und 50 MB hochladen. */
const MAX_DOWNLOAD = 20 * 1024 * 1024
const MAX_SEND = 50 * 1024 * 1024

const key = (k: string) => `telegram:${k}`
const get = (k: string) => getSetting(key(k)) || ''
const set = (k: string, v: string) => setSetting(key(k), v)

export interface TelegramView {
  /** Ein Bot-Schlüssel ist hinterlegt. */
  connected: boolean
  /** @-Name des Telegram-Bots */
  botName: string
  /** Ein Telegram-Konto ist verbunden. */
  linked: boolean
  /** Vorname des verbundenen Kontos */
  user: string
  /** Link zum Verbinden (nur solange noch kein Konto verbunden ist) */
  link: string | null
  /** Meldungen des Hauptbots (Rundgang, Routinen, Ergebnisse) auch per Telegram */
  notify: boolean
  error: string
}

let lastError = ''

export function telegramView(): TelegramView {
  const botName = get('botName')
  const linked = !!get('chatId')
  return {
    connected: !!get('token'),
    botName,
    linked,
    user: get('user'),
    link: botName && !linked && get('code') ? `https://t.me/${botName}?start=${get('code')}` : null,
    notify: get('notify') !== '0',
    error: lastError,
  }
}

class TelegramError extends Error {
  constructor(
    message: string,
    readonly code = 0,
  ) {
    super(message)
  }
}

async function call<T>(method: string, params: Record<string, unknown> | FormData = {}, token = get('token'), timeoutMs = 30_000): Promise<T> {
  const form = params instanceof FormData
  const res = await fetch(`${API()}/bot${token}/${method}`, {
    method: 'POST',
    headers: form ? undefined : { 'Content-Type': 'application/json' },
    body: form ? params : JSON.stringify(params),
    signal: AbortSignal.timeout(timeoutMs),
  })
  const data = (await res.json().catch(() => ({}))) as { ok?: boolean; result?: T; description?: string; error_code?: number }
  if (!data.ok) throw new TelegramError(data.description || `Telegram antwortet mit Fehler ${res.status}`, data.error_code ?? res.status)
  return data.result as T
}

/** Schlüssel von @BotFather: Zahl, Doppelpunkt, gut 35 Zeichen. */
const TOKEN_RE = /^\d{5,15}:[\w-]{30,60}$/

/** Prüft den Schlüssel bei Telegram, merkt ihn sich und erzeugt den Link zum Verbinden. */
export async function connectTelegram(rawToken: string): Promise<TelegramView> {
  const token = rawToken.trim()
  if (!TOKEN_RE.test(token)) throw new Error('Das sieht nicht wie ein Schlüssel von BotFather aus (Form: 123456789:ABC…)')
  let me: { username?: string }
  try {
    me = await call<{ username?: string }>('getMe', {}, token)
  } catch (e) {
    throw new Error(e instanceof TelegramError && e.code === 401 ? 'Telegram kennt diesen Schlüssel nicht. Bitte nochmal aus BotFather kopieren.' : `Telegram nicht erreichbar: ${(e as Error).message}`)
  }
  // Falls der Bot früher anders angebunden war: Abholen geht nur ohne Webhook
  await call('deleteWebhook', {}, token).catch(() => {})
  set('token', token)
  set('botName', me.username ?? '')
  set('chatId', '')
  set('user', '')
  set('offset', '0')
  set('code', randomBytes(8).toString('hex'))
  lastError = ''
  restartPolling()
  return telegramView()
}

export function disconnectTelegram(): void {
  for (const k of ['token', 'botName', 'chatId', 'user', 'code', 'offset']) set(k, '')
  lastError = ''
  pending.content = []
  pending.uploads = []
  restartPolling()
}

export function setTelegramNotify(on: boolean): void {
  set('notify', on ? '1' : '0')
}

// ---------- Text umwandeln ----------

/** Markdown der Bots als schlichter Text für Telegram (Zeilenumbrüche bleiben, Links mit Adresse). */
export function toTelegramText(md: string): string {
  return md
    .replace(/^```.*$/gm, '')
    .replace(/!?\[([^\]]*)\]\(([^)\s]*)\)/g, (_, text: string, url: string) => (!text || text === url ? url : `${text} (${url})`))
    .replace(/^#{1,6}\s+/gm, '')
    .replace(/^\s*[-*]\s+/gm, '• ')
    .replace(/\*\*|__|`/g, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}

/** Teilt langen Text in Stücke, die Telegram annimmt, möglichst an Absätzen oder Zeilen. */
export function splitText(text: string, max = MAX_TEXT): string[] {
  const parts: string[] = []
  let rest = text
  while (rest.length > max) {
    let cut = rest.lastIndexOf('\n\n', max)
    if (cut < max / 2) cut = rest.lastIndexOf('\n', max)
    if (cut < max / 2) cut = rest.lastIndexOf(' ', max)
    if (cut < max / 2) cut = max
    parts.push(rest.slice(0, cut).trim())
    rest = rest.slice(cut).trim()
  }
  if (rest) parts.push(rest)
  return parts
}

/** Was von einer Bot-Nachricht in Telegram ankommt: Text, Frage mit Antwortmöglichkeiten, Hinweise auf Freigaben und Anmeldungen. */
export function telegramMessage(m: Pick<Message, 'content' | 'question' | 'approval' | 'login'>): string {
  const parts = [toTelegramText(m.content)]
  const question = parseQuestion(m)
  if (question?.status === 'open') {
    const options = question.options.map((o, i) => `${String.fromCharCode(65 + i)}) ${o}`).join('\n')
    parts.push([question.text, options, 'Antworte einfach hier.'].filter(Boolean).join('\n'))
  }
  if (m.approval) {
    try {
      const approval = JSON.parse(m.approval) as { text: string; status: string }
      if (approval.status === 'pending') parts.push(`Braucht deine Freigabe: ${approval.text}\nFreigeben oder ablehnen kannst du in My Bot.`)
    } catch {
      // kaputte Freigabe: nur der Text
    }
  }
  const login = parseLogin(m)
  if (login) parts.push(login.mode === 'screen' ? `Braucht dich kurz an seinem Bildschirm (${login.service}). Das geht in My Bot.` : `Möchte, dass du dich bei ${login.service} anmeldest. Das geht nur in My Bot (sicheres Formular).`)
  return parts.filter(Boolean).join('\n\n')
}

// ---------- Senden ----------

async function sendText(text: string): Promise<void> {
  const chatId = get('chatId')
  if (!chatId) return
  for (const part of splitText(text)) await call('sendMessage', { chat_id: chatId, text: part, link_preview_options: { is_disabled: true } })
}

async function sendFile(file: Attachment): Promise<void> {
  const chatId = get('chatId')
  if (!chatId) return
  if (file.size > MAX_SEND) {
    await sendText(`(${file.name} ist zu groß für Telegram, du findest die Datei in My Bot.)`)
    return
  }
  const photo = isImage(file.mime) && file.size <= 10 * 1024 * 1024
  const form = new FormData()
  form.set('chat_id', chatId)
  form.set(photo ? 'photo' : 'document', new Blob([readFileSync(uploadFile(file.id))], { type: file.mime }), file.name)
  await call(photo ? 'sendPhoto' : 'sendDocument', form, get('token'), 120_000)
}

const report = (what: string) => (e: unknown) => {
  lastError = `${what}: ${e instanceof Error ? e.message : String(e)}`
  console.warn('Telegram:', lastError)
}

/** Schickt die Nachrichten des Hauptbots aus dieser Runde nach Telegram. */
async function forward(chatId: string, botId: string, since: number): Promise<void> {
  const rows = db
    .prepare("SELECT * FROM messages WHERE chat_id = ? AND author = 'bot' AND bot_id = ? AND (source IS NULL OR source = 'error') AND created_at >= ? ORDER BY created_at, rowid")
    .all(chatId, botId, since) as unknown as Message[]
  for (const m of rows) {
    const text = telegramMessage(m)
    if (text) await sendText(text)
    let files: Attachment[] = []
    try {
      files = m.attachments ? (JSON.parse(m.attachments) as Attachment[]) : []
    } catch {
      // keine Dateien
    }
    for (const f of files) await sendFile(f)
  }
}

/** Kam die letzte eigene Nachricht im Chat des Hauptbots aus Telegram? Dann gehen auch spätere Antworten (z. B. nach einem Auftrag) dorthin. */
const lastWasTelegram = (chatId: string): boolean =>
  (
    db
      .prepare("SELECT source FROM messages WHERE chat_id = ? AND author = 'user' AND (source IS NULL OR source = 'telegram') ORDER BY created_at DESC, rowid DESC LIMIT 1")
      .get(chatId) as { source: string | null } | undefined
  )?.source === 'telegram'

/** Entscheidet nach jeder Runde, ob die Antworten nach Telegram gehen. */
export function shouldForward(info: Pick<RoundInfo, 'hadContent' | 'source' | 'watched'>, opts: { notify: boolean; lastWasTelegram: boolean }): boolean {
  if (info.source === 'telegram') return true
  const automatic = !info.hadContent || info.source?.startsWith('routine:')
  if (!automatic || info.source === 'onboarding') return false
  return opts.lastWasTelegram || (opts.notify && !info.watched)
}

export function handleRoundDone(info: RoundInfo): void {
  const botId = primaryBotId()
  const chat = botId ? dmChatOf(botId) : undefined
  if (!botId || !chat || chat.id !== info.chatId || !get('chatId')) return
  if (!shouldForward(info, { notify: telegramView().notify, lastWasTelegram: lastWasTelegram(chat.id) })) return
  void forward(chat.id, botId, info.startedAt).catch(report('Antwort senden'))
}

// ---------- Empfangen ----------

interface TgFile {
  file_id: string
  file_size?: number
}
interface TgMessage {
  message_id: number
  chat: { id: number; type: string }
  from?: { first_name?: string }
  text?: string
  caption?: string
  photo?: TgFile[]
  document?: TgFile & { file_name?: string; mime_type?: string }
  voice?: TgFile
  audio?: TgFile
  video_note?: TgFile
  video?: TgFile & { file_name?: string }
}
interface TgUpdate {
  update_id: number
  message?: TgMessage
}

/** Nachrichten, die ankamen, während der Hauptbot noch arbeitete; sie gehen gesammelt an ihn, sobald er frei ist. */
const pending: { content: string[]; uploads: Attachment[] } = { content: [], uploads: [] }
let typing: ReturnType<typeof setInterval> | null = null

async function download(file: TgFile, name: string, mime?: string): Promise<Attachment> {
  if ((file.file_size ?? 0) > MAX_DOWNLOAD) throw new Error('zu groß (Telegram gibt Bots höchstens 20 MB)')
  const info = await call<{ file_path?: string }>('getFile', { file_id: file.file_id })
  if (!info.file_path) throw new Error('Telegram liefert die Datei nicht')
  const res = await fetch(`${API()}/file/bot${get('token')}/${info.file_path}`, { signal: AbortSignal.timeout(120_000) })
  if (!res.ok) throw new Error(`Fehler ${res.status} beim Herunterladen`)
  const ext = /\.[\w]{1,8}$/.exec(info.file_path)?.[0] ?? ''
  return saveUpload(/\.[\w]{1,8}$/.test(name) ? name : `${name}${ext}`, Buffer.from(await res.arrayBuffer()), mime)
}

function startTyping(): void {
  if (typing) return
  const tick = () => void call('sendChatAction', { chat_id: get('chatId'), action: 'typing' }).catch(() => {})
  tick()
  typing = setInterval(tick, 4500)
  typing.unref()
}
function stopTyping(): void {
  if (typing) clearInterval(typing)
  typing = null
}

/** Gibt gesammelte Nachrichten an den Hauptbot, sobald er frei ist. */
function dispatch(): void {
  if (!pending.content.length && !pending.uploads.length) return
  const botId = primaryBotId()
  const chat = botId ? dmChatOf(botId) : undefined
  if (!botId || !chat) {
    pending.content = []
    pending.uploads = []
    void sendText('Es ist kein Hauptbot ausgewählt. Wähle in My Bot unter Einstellungen → Hauptbot einen aus, dann kann ich weitergeben, was du hier schreibst.').catch(report('Hinweis senden'))
    return
  }
  if (isRunning(chat.id)) return // geht weiter, sobald der Chat frei ist (onChatIdle)
  const bots = botsOfChat(chat.id)
  const content = pending.content.join('\n\n')
  const attachments = deliver(bots.map((b) => b.id), pending.uploads)
  pending.content = []
  pending.uploads = []
  startTyping()
  startRound({ chat, bots, content, attachments, userName: userName(), source: 'telegram', to: botId, silent: true, onFinish: stopTyping })
}

export async function handleMessage(msg: TgMessage): Promise<void> {
  if (msg.chat.type !== 'private') return
  const linked = get('chatId')
  const text = (msg.text ?? msg.caption ?? '').trim()
  const start = /^\/start(?:@\w+)?(?:\s+(\S+))?$/.exec(text)

  if (!linked) {
    // Verbinden: nur mit dem Code aus dem Link in den Einstellungen
    if (start?.[1] && get('code') && start[1] === get('code')) {
      set('chatId', String(msg.chat.id))
      set('user', msg.from?.first_name ?? '')
      set('code', '')
      changed()
      const botId = primaryBotId()
      const name = botId ? (db.prepare('SELECT name FROM bots WHERE id = ?').get(botId) as { name: string } | undefined)?.name : undefined
      await sendText(name ? `Verbunden! Alles, was du hier schreibst, geht an ${name}, und die Antworten kommen hierher.` : 'Verbunden! Wähle in My Bot noch einen Hauptbot (Einstellungen → Hauptbot), dann kann es losgehen.')
    } else if (start) {
      await call('sendMessage', { chat_id: msg.chat.id, text: 'Bitte öffne den Link aus My Bot (Einstellungen → Telegram), um dich zu verbinden.' })
    }
    return
  }
  // Fremde Konten bekommen keine Antwort
  if (String(msg.chat.id) !== linked) return
  if (start) {
    await sendText('Du bist schon verbunden. Schreib einfach los.')
    return
  }

  if (msg.voice || msg.audio || msg.video_note) {
    await sendText('Sprachnachrichten kann ich noch nicht verstehen. Tipp: Das Mikrofon auf der Tastatur schreibt für dich mit.')
    if (!text) return
  }
  const uploads: Attachment[] = []
  try {
    if (msg.photo?.length) uploads.push(await download(msg.photo[msg.photo.length - 1], `Foto ${new Date().toISOString().slice(0, 19).replace('T', ' ').replaceAll(':', '-')}`, 'image/jpeg'))
    if (msg.document) uploads.push(await download(msg.document, msg.document.file_name || 'Datei', msg.document.mime_type))
    if (msg.video) uploads.push(await download(msg.video, msg.video.file_name || 'Video', 'video/mp4'))
  } catch (e) {
    await sendText(`Die Datei konnte ich nicht übernehmen: ${e instanceof Error ? e.message : String(e)}`)
    if (!text) return
  }
  if (!text && !uploads.length) return
  if (text) pending.content.push(text)
  pending.uploads.push(...uploads)
  const botId = primaryBotId()
  const chat = botId ? dmChatOf(botId) : undefined
  if (chat && isRunning(chat.id) && !typing) await sendText('Ich bin gerade noch beschäftigt und lese deine Nachricht gleich.')
  dispatch()
}

// ---------- Abholen ----------

let generation = 0

function restartPolling(): void {
  generation++
  stopTyping()
  if (get('token')) void poll(generation)
}

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms).unref())

async function poll(gen: number): Promise<void> {
  while (gen === generation) {
    try {
      const updates = await call<TgUpdate[]>('getUpdates', { offset: Number(get('offset') || 0), timeout: POLL_SECONDS, allowed_updates: ['message'] }, get('token'), (POLL_SECONDS + 15) * 1000)
      if (gen !== generation) return
      if (lastError) lastError = ''
      for (const u of updates) {
        set('offset', String(u.update_id + 1))
        if (u.message) await handleMessage(u.message).catch(report('Nachricht verarbeiten'))
      }
    } catch (e) {
      if (gen !== generation) return
      if (e instanceof TelegramError && e.code === 401) {
        lastError = 'Telegram lehnt den Schlüssel ab (in BotFather gelöscht oder neu erzeugt?). Bitte neu verbinden.'
        changed()
        return
      }
      // 409: Ein anderes Programm holt mit demselben Schlüssel ab (z. B. ein zweiter My-Bot-Server)
      report(e instanceof TelegramError && e.code === 409 ? 'Ein anderes Programm benutzt denselben Telegram-Bot' : 'Abholen')(e)
      await wait(5000)
    }
  }
}

export function startTelegram(): void {
  onRoundDone(handleRoundDone)
  onChatIdle(() => dispatch())
  restartPolling()
}
