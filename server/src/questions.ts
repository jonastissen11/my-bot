import { db, type Message } from './db.js'

// Rückfragen mit Antwortknöpfen (Werkzeug frage_stellen): Der Bot stellt eine Frage mit 2 bis 8 Antworten, optional
// mehrere wählbar und mit eigener Antwort. Die Karte steht im Chat; deine Antwort geht an den Bot, der dann weitermacht.

export interface Question {
  text: string
  options: string[]
  multiple: boolean
  /** Eigene Antwort als Text erlaubt (Standard ja). */
  custom: boolean
  hint?: string
  status: 'open' | 'answered' | 'dismissed'
  answers?: string[]
}

export const MAX_OPTIONS = 8

/** Prüft und bereinigt eine Frage aus einem Werkzeugaufruf. null = unbrauchbar. */
export function makeQuestion(a: { frage?: unknown; optionen?: unknown; mehrfach?: unknown; eigene_antwort?: unknown; erklaerung?: unknown }): Question | null {
  const text = typeof a.frage === 'string' ? a.frage.trim().slice(0, 300) : ''
  let raw: unknown = a.optionen
  if (typeof raw === 'string') {
    const text = raw
    try {
      raw = JSON.parse(text)
    } catch {
      raw = text.split(/\n|;|\|/)
    }
  }
  const options = [...new Set((Array.isArray(raw) ? raw : []).map((o) => String(o).trim().slice(0, 120)).filter(Boolean))].slice(0, MAX_OPTIONS)
  if (!text || options.length < 1) return null
  const flag = (v: unknown, fallback: boolean) => (v === undefined || v === null || v === '' ? fallback : v === true || v === 'true' || v === 'ja')
  const hint = typeof a.erklaerung === 'string' && a.erklaerung.trim() ? a.erklaerung.trim().slice(0, 400) : undefined
  return { text, options, multiple: flag(a.mehrfach, false), custom: flag(a.eigene_antwort, true), ...(hint ? { hint } : {}), status: 'open' }
}

export const parseQuestion = (m: Pick<Message, 'question'>): Question | null => {
  try {
    return m.question ? (JSON.parse(m.question) as Question) : null
  } catch {
    return null
  }
}

/**
 * Nimmt die Antwort an: nur Optionen der Frage (bzw. eigener Text, wenn erlaubt), bei Einzelauswahl genau eine.
 * Gibt die gespeicherte Frage zurück oder wirft einen verständlichen Fehler.
 */
export function answerQuestion(messageId: string, input: { answers?: unknown; custom?: unknown; dismiss?: unknown }): Question {
  const m = db.prepare('SELECT question FROM messages WHERE id = ?').get(messageId) as Pick<Message, 'question'> | undefined
  const q = m && parseQuestion(m)
  if (!q) throw new Error('Frage nicht gefunden')
  if (q.status !== 'open') throw new Error('Diese Frage ist schon beantwortet')
  let next: Question
  if (input.dismiss === true) next = { ...q, status: 'dismissed' }
  else {
    const chosen = (Array.isArray(input.answers) ? input.answers : []).map(String).filter((x) => q.options.includes(x))
    const custom = typeof input.custom === 'string' ? input.custom.trim().slice(0, 1000) : ''
    if (custom && !q.custom) throw new Error('Eigene Antworten sind hier nicht vorgesehen')
    const answers = [...new Set(chosen), ...(custom ? [custom] : [])]
    if (!answers.length) throw new Error('Bitte eine Antwort wählen')
    if (!q.multiple && answers.length > 1) throw new Error('Hier geht nur eine Antwort')
    next = { ...q, status: 'answered', answers }
  }
  db.prepare('UPDATE messages SET question = ? WHERE id = ?').run(JSON.stringify(next), messageId)
  return next
}

/** Erlaubte Reaktionen (wie bei Grok Bot sechs schnelle plus ein paar weitere). */
export const REACTIONS = ['👍', '👎', '❤️', '😂', '🎉', '😮', '🙏', '🔥', '✅', '👀']

/** Schaltet eine Reaktion an oder aus und gibt die neue Liste zurück. */
export function toggleReaction(messageId: string, emoji: string): string[] {
  if (!REACTIONS.includes(emoji)) throw new Error('Unbekannte Reaktion')
  const m = db.prepare('SELECT reactions FROM messages WHERE id = ?').get(messageId) as Pick<Message, 'reactions'> | undefined
  if (!m) throw new Error('Nachricht nicht gefunden')
  let list: string[] = []
  try {
    list = m.reactions ? (JSON.parse(m.reactions) as string[]) : []
  } catch {
    list = []
  }
  list = list.includes(emoji) ? list.filter((e) => e !== emoji) : [...list, emoji]
  db.prepare('UPDATE messages SET reactions = ? WHERE id = ?').run(list.length ? JSON.stringify(list) : null, messageId)
  return list
}
