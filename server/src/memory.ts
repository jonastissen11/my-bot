import { mkdirSync, readFileSync, writeFileSync, existsSync, appendFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { DATA_DIR } from './db.js'

export const WORKSPACES_DIR = join(DATA_DIR, 'workspaces')
export const SHARED_DIR = join(DATA_DIR, 'shared')

export function botDir(botId: string): string {
  return join(DATA_DIR, 'bots', botId)
}

/** Arbeitsordner eines Bots auf dem PC. Der Docker-Arbeitsrechner bindet ihn unter /workspaces/<id> ein. */
export function workspaceDir(botId: string): string {
  const dir = join(WORKSPACES_DIR, botId)
  mkdirSync(dir, { recursive: true })
  return dir
}

/**
 * Obergrenze fürs Gedächtnis im Auftrag (Zeichen). Das Gedächtnis geht in jeden Auftrag; ohne Grenze würde jede Antwort
 * mit der Zeit langsamer und teurer. Darüber bekommt der Bot nur die neuesten Einträge, und unter „Heute“ steht ein Hinweis
 * mit „Aufräumen lassen“.
 */
export const MEMORY_LIMIT = 8000
export const USER_MEMORY_LIMIT = 8000

/** Gedächtnis für den Auftrag: bei Überlänge nur die neuesten Zeilen, mit einem ehrlichen Hinweis davor. */
export function memoryForPrompt(text: string, limit: number): string {
  const trimmed = text.trim()
  if (trimmed.length <= limit) return trimmed
  const lines = trimmed.split('\n')
  const kept: string[] = []
  let size = 0
  for (let i = lines.length - 1; i >= 0 && size + lines[i].length + 1 <= limit; i--) {
    kept.unshift(lines[i])
    size += lines[i].length + 1
  }
  return `(Gedächtnis ist voll: ${lines.length - kept.length} ältere Zeilen sind ausgeblendet. Räum es bei Gelegenheit auf: Ähnliches mit vergessen und merken zusammenfassen, Veraltetes streichen.)\n${kept.join('\n')}`
}

const memoryFile = (botId: string) => join(botDir(botId), 'memory.md')

export function readMemory(botId: string): string {
  const file = memoryFile(botId)
  return existsSync(file) ? readFileSync(file, 'utf8') : ''
}

export function writeMemory(botId: string, content: string): void {
  mkdirSync(botDir(botId), { recursive: true })
  writeFileSync(memoryFile(botId), content, 'utf8')
}

export function appendMemory(botId: string, note: string): void {
  mkdirSync(botDir(botId), { recursive: true })
  const stamp = new Date().toISOString().slice(0, 10)
  appendFileSync(memoryFile(botId), `- (${stamp}) ${note.trim()}\n`, 'utf8')
}

/** Gemeinsames Gedächtnis über den Nutzer, das alle Bots kennen (wie Grok Bots Nutzer-Gedächtnis). */
const userMemoryFile = () => join(DATA_DIR, 'user-memory.md')

export function readUserMemory(): string {
  const file = userMemoryFile()
  return existsSync(file) ? readFileSync(file, 'utf8') : ''
}

export function writeUserMemory(content: string): void {
  mkdirSync(DATA_DIR, { recursive: true })
  writeFileSync(userMemoryFile(), content, 'utf8')
}

export function appendUserMemory(note: string): void {
  mkdirSync(DATA_DIR, { recursive: true })
  const stamp = new Date().toISOString().slice(0, 10)
  appendFileSync(userMemoryFile(), `- (${stamp}) ${note.trim()}\n`, 'utf8')
}

/**
 * Streicht alle Zeilen, die den Text enthalten (Groß-/Kleinschreibung egal), aus dem Gedächtnis eines Bots
 * oder, ohne botId, aus dem gemeinsamen Gedächtnis. Gibt die Zahl der gestrichenen Zeilen zurück.
 */
export function forgetMemory(text: string, botId?: string): number {
  const needle = text.trim().toLowerCase()
  // Zu kurze Stücke („-“, „(“, „20“) träfen fast jede Zeile (alle beginnen mit „- (Datum)“)
  if (needle.replace(/[^\p{L}\p{N}]/gu, '').length < 3) return 0
  const lines = (botId ? readMemory(botId) : readUserMemory()).split('\n')
  const kept = lines.filter((line) => !line.toLowerCase().includes(needle))
  const removed = lines.length - kept.length
  if (removed) botId ? writeMemory(botId, kept.join('\n')) : writeUserMemory(kept.join('\n'))
  return removed
}

export function deleteBotFiles(botId: string): void {
  rmSync(botDir(botId), { recursive: true, force: true })
  rmSync(join(WORKSPACES_DIR, botId), { recursive: true, force: true })
}

/** Strukturierte Angaben, die ein Bot in seine Antwort einbetten kann. Sie werden aus dem sichtbaren Text entfernt. */
export interface Markers {
  text: string
  notes: string[]
  /** Notizen für das gemeinsame Gedächtnis aller Bots: <remember for="alle">…</remember>. */
  sharedNotes: string[]
  routines: { attrs: Record<string, string>; prompt: string }[]
  approvals: string[]
  /** Private Nachrichten an andere Teammates: <send to="Name" priority="true">Text</send>. */
  sends: { to: string; priority: boolean; text: string }[]
}

const MARKER_RE = /<(remember|routine|approve|send)((?:\s[^>]*)?)>([\s\S]*?)<\/\1>/g

function parseAttrs(raw: string): Record<string, string> {
  const attrs: Record<string, string> = {}
  for (const m of raw.matchAll(/([a-zA-Z_]+)\s*=\s*"([^"]*)"/g)) attrs[m[1].toLowerCase()] = m[2]
  return attrs
}

/** Entfernt <remember>-, <routine>- und <approve>-Blöcke aus der Antwort und gibt ihren Inhalt separat zurück. */
export function extractMarkers(input: string): Markers {
  const out: Markers = { text: '', notes: [], sharedNotes: [], routines: [], approvals: [], sends: [] }
  out.text = input
    .replace(MARKER_RE, (_, tag: string, attrs: string, body: string) => {
      const content = body.trim()
      if (!content) return ''
      if (tag === 'remember') (/^alle$/i.test(parseAttrs(attrs).for ?? '') ? out.sharedNotes : out.notes).push(content)
      else if (tag === 'routine') out.routines.push({ attrs: parseAttrs(attrs), prompt: content })
      else if (tag === 'send') {
        const a = parseAttrs(attrs)
        if (a.to?.trim()) out.sends.push({ to: a.to.trim(), priority: /^(true|ja|1|yes)$/i.test(a.priority ?? ''), text: content })
      }
      else out.approvals.push(content)
      return ''
    })
    .trim()
  return out
}

const OPENERS = [
  { open: '<remember', close: '</remember>' }, // optional mit for="alle"
  { open: '<routine', close: '</routine>' }, // hat Attribute, deshalb ohne ">"
  { open: '<send', close: '</send>' },
  { open: '<approve>', close: '</approve>' },
]

/**
 * Filtert die Marker-Blöcke aus einem Textstrom, damit der Nutzer sie nicht live mitlesen muss.
 * Hält mögliche Tag-Anfänge zurück, bis eindeutig ist, ob es ein Marker ist.
 */
export class MarkerStreamFilter {
  private buffer = ''
  private closer: string | null = null

  push(chunk: string): string {
    this.buffer += chunk
    let out = ''
    for (;;) {
      if (this.closer) {
        const end = this.buffer.indexOf(this.closer)
        if (end === -1) {
          this.buffer = this.buffer.slice(-this.closer.length)
          return out
        }
        this.buffer = this.buffer.slice(end + this.closer.length)
        this.closer = null
        continue
      }
      let hit: { index: number; opener: (typeof OPENERS)[number] } | null = null
      for (const opener of OPENERS) {
        const index = this.buffer.indexOf(opener.open)
        if (index !== -1 && (!hit || index < hit.index)) hit = { index, opener }
      }
      if (hit) {
        out += this.buffer.slice(0, hit.index)
        this.buffer = this.buffer.slice(hit.index + hit.opener.open.length)
        this.closer = hit.opener.close
        continue
      }
      // Kein vollständiger Tag: nur den Teil ausgeben, der kein Tag-Anfang sein kann.
      const keep = Math.max(...OPENERS.map((o) => partialSuffixLength(this.buffer, o.open)))
      out += this.buffer.slice(0, this.buffer.length - keep)
      this.buffer = this.buffer.slice(this.buffer.length - keep)
      return out
    }
  }

  flush(): string {
    const rest = this.closer ? '' : this.buffer
    this.buffer = ''
    return rest
  }
}

function partialSuffixLength(text: string, tag: string): number {
  for (let len = Math.min(tag.length - 1, text.length); len > 0; len--) {
    if (tag.startsWith(text.slice(-len))) return len
  }
  return 0
}
