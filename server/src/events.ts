import { EventEmitter } from 'node:events'
import { spawn } from 'node:child_process'

/** Server-weite Ereignisse für die Oberfläche (Seitenleiste neu laden, Benachrichtigungen). */
export const bus = new EventEmitter()
bus.setMaxListeners(50)
// Woher kommt eine „MaxListenersExceeded“-Warnung? Ins Protokoll schreiben, welche Zuhörer sich gerade sammeln.
process.on('warning', (w) => {
  if (w.name !== 'MaxListenersExceededWarning') return
  const counts = bus.eventNames().map((e) => `${String(e)}=${bus.listenerCount(e)}`).join(', ')
  console.warn(`[My Bot] ${w.message} | Ereignis-Bus: ${counts}\n${w.stack?.split('\n').slice(1, 6).join('\n') ?? ''}`)
})

export interface Notice {
  title: string
  body: string
  chatId: string
  /** Der Bot, um den es geht (für sein Avatar im Hinweis). */
  botId?: string
  /** Bei einer Freigabe: die Nachricht, über die entschieden wird. */
  approvalMessageId?: string
}

export const changed = () => bus.emit('changed')

let uiListeners = 0
// Offene Oberflächen mit Push-Anmeldung (Handy-App im Vordergrund): Push-Adresse → Anzahl offener Verbindungen
const openPushClients = new Map<string, number>()
export const uiConnected = () => uiListeners > 0
export function trackUi(delta: 1 | -1, pushEndpoint?: string): void {
  uiListeners += delta
  if (!pushEndpoint) return
  const count = (openPushClients.get(pushEndpoint) ?? 0) + delta
  if (count > 0) openPushClients.set(pushEndpoint, count)
  else openPushClients.delete(pushEndpoint)
}
/** Geräte, deren App gerade offen ist: Sie zeigen den Hinweis selbst und bekommen keinen Push. */
export const openPushEndpoints = (): Set<string> => new Set(openPushClients.keys())

// Hinweis nur am benutzten Gerät: Arbeitest du gerade am Computer (getippt oder geklickt in den letzten zwei Minuten),
// piepst das Handy erst nach einer Minute, und gar nicht, wenn du den Chat inzwischen am Computer geöffnet hast.
export const DESKTOP_ACTIVE_MS = 2 * 60_000
export const PHONE_DELAY_MS = 60_000
let desktopActiveAt = 0
export const noteDesktopActivity = (now = Date.now()) => void (desktopActiveAt = now)
export const desktopActive = (now = Date.now()) => now - desktopActiveAt < DESKTOP_ACTIVE_MS

/** Ist der Chat inzwischen gelesen (am Computer geöffnet)? Dann braucht das Handy keinen Hinweis mehr. */
async function stillUnread(chatId: string): Promise<boolean> {
  try {
    const { db } = await import('./db.js')
    const row = db.prepare('SELECT unread FROM chats WHERE id = ?').get(chatId) as { unread: number } | undefined
    return !row || row.unread === 1
  } catch {
    return true
  }
}

/** Windows-Toast über PowerShell, nur wenn gerade keine Oberfläche offen ist. Text geht über Umgebungsvariablen, nie in den Skripttext. */
function desktopToast(title: string, body: string): void {
  if (process.platform !== 'win32') return
  const script = [
    '[Windows.UI.Notifications.ToastNotificationManager, Windows.UI.Notifications, ContentType = WindowsRuntime] | Out-Null',
    '$t = [Windows.UI.Notifications.ToastNotificationManager]::GetTemplateContent([Windows.UI.Notifications.ToastTemplateType]::ToastText02)',
    "$n = $t.GetElementsByTagName('text')",
    '$n.Item(0).AppendChild($t.CreateTextNode($env:MB_TITLE)) | Out-Null',
    '$n.Item(1).AppendChild($t.CreateTextNode($env:MB_BODY)) | Out-Null',
    "[Windows.UI.Notifications.ToastNotificationManager]::CreateToastNotifier('{1AC14E77-02E7-4E5D-B744-2EB1AE5198B7}\WindowsPowerShell\v1.0\powershell.exe').Show([Windows.UI.Notifications.ToastNotification]::new($t))",
  ].join('; ')
  const child = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], {
    windowsHide: true,
    env: { ...process.env, MB_TITLE: title.slice(0, 80), MB_BODY: body.slice(0, 200) },
    stdio: 'ignore',
  })
  child.on('error', () => {})
}

export function notify(notice: Notice): void {
  bus.emit('notify', notice)
  // Push aufs Handy an jedes Gerät, dessen App gerade nicht offen ist, auch wenn z. B. am PC die Oberfläche läuft
  // (früher kam dann gar kein Push). push.ts wird erst hier geladen, damit Tests ohne Datenbank/Schlüssel auskommen.
  const skip = openPushEndpoints()
  const push = () => void import('./push.js').then((m) => m.pushNotice(notice, skip)).catch(() => {})
  if (desktopActive() && uiConnected()) {
    setTimeout(() => void stillUnread(notice.chatId).then((unread) => unread && push()), PHONE_DELAY_MS).unref?.()
  } else push()
  if (!uiConnected()) {
    desktopToast(notice.title, notice.body)
    // und an die native iPhone-App (Apple Push, nur wenn ein Schlüssel eingerichtet ist)
  }
}
