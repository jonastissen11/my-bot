import { api } from './api'

// Ohne Netz senden: Die Nachricht wird auf dem Gerät vorgemerkt und geht raus, sobald wieder Netz da ist
// (beim Wiederverbinden und beim nächsten Öffnen der App). Nur Text, Dateien brauchen ohnehin das Netz zum Hochladen.

const KEY = 'mybot-outbox'

export interface Queued {
  id: string
  chatId: string
  content: string
  replyTo?: string
  at: number
}

const read = (): Queued[] => {
  try {
    return JSON.parse(localStorage.getItem(KEY) ?? '[]') as Queued[]
  } catch {
    return []
  }
}
const write = (list: Queued[]) => {
  localStorage.setItem(KEY, JSON.stringify(list))
  window.dispatchEvent(new CustomEvent('mybot:outbox'))
}

export const queuedFor = (chatId: string) => read().filter((q) => q.chatId === chatId)

/** War das ein fehlendes Netz (und kein Fehler des Servers)? */
export const isOffline = (e: unknown) => !navigator.onLine || (e instanceof TypeError && /fetch|network|load failed/i.test(e.message))

export function enqueue(chatId: string, content: string, replyTo?: string): void {
  write([...read(), { id: `q-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`, chatId, content, replyTo, at: Date.now() }])
}

export const dropQueued = (id: string) => write(read().filter((q) => q.id !== id))

let flushing = false
/** Schickt alles Vorgemerkte der Reihe nach; bricht ab, solange das Netz noch fehlt. */
export async function flushOutbox(): Promise<number> {
  if (flushing || !navigator.onLine) return 0
  flushing = true
  let sent = 0
  try {
    for (const q of read()) {
      try {
        await api.send(q.chatId, q.content, [], q.replyTo)
      } catch (e) {
        if (isOffline(e)) break
        // Der Server lehnt sie ab (z. B. Chat gelöscht): nicht ewig wiederholen
      }
      dropQueued(q.id)
      sent++
    }
  } finally {
    flushing = false
  }
  return sent
}
