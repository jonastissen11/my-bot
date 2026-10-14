import type { McpServers } from './mcp.js'
import type { ToolCall } from '../tools.js'

export interface ModelOption {
  id: string
  label: string
}

/** Ein Arbeitsschritt eines Bots: Befehl, Dateiänderung, Websuche … oder ein Zwischentext ("note"). */
export interface Step {
  id: string
  kind: 'command' | 'edit' | 'read' | 'search' | 'web' | 'tool' | 'note' | 'send'
  title: string
  /** Bei kind 'send': der Empfänger der privaten Nachricht. */
  botId?: string
  output?: string
  status: 'running' | 'done' | 'error'
  /** Zeile im Chat für eine Aktion des Bots (wie bei Grok Bot), z. B. „Routine erstellt ⟳ Name“ oder „Umbenannt in Name“. */
  line?: { text: string; name?: string; routine?: boolean }
}

export interface CliResult {
  code: number | null
  stdout: string
  stderr: string
}

export interface CliSpec {
  command: string
  args: string[]
  stdin?: string | Buffer
  signal?: AbortSignal
  /** Wird für jede vollständige stdout-Zeile aufgerufen. */
  onLine?: (line: string) => void
  /** Nur im Arbeitsrechner: Dateien, die während des Laufs im Home liegen (Pfad relativ zu `Executor.home`), danach gelöscht. */
  files?: { path: string; content: string }[]
}

/** Wo eine CLI läuft: direkt auf dem PC (nur Chat) oder im Docker-Arbeitsrechner (mit Tools). */
export interface Executor {
  /** true = Docker-Arbeitsrechner: der Bot darf Tools benutzen, weil alles im Container passiert. */
  sandboxed: boolean
  /** Arbeitsordner aus Sicht der CLI. */
  cwd: string
  /** Bot, für den die CLI läuft (im Arbeitsrechner). */
  botId?: string
  /** Eigener Bildschirm des Bots (z. B. ":11"); nur im Arbeitsrechner. Dort kann der Bot einen Browser steuern. */
  display?: string
  /** Nummer des Bildschirms (1 bis 39); bestimmt Display, Ports und Debug-Port des Browsers. */
  screenSlot?: number
  /** Arbeitsrechner: läuft als eigener Benutzer des Bots mit eigenem Home (siehe isolation.ts). */
  isolated?: boolean
  /** Arbeitsrechner: Home-Ordner der CLI (für `CliSpec.files`). */
  home?: string
  run(spec: CliSpec): Promise<CliResult>
}

export interface RunOptions {
  prompt: string
  model: string
  exec: Executor
  signal: AbortSignal
  /** Neuer Antworttext des aktuellen Abschnitts. */
  onDelta: (text: string) => void
  /** Der bisherige Text war nur ein Zwischenkommentar, jetzt beginnt Tool-Arbeit. */
  onSegmentEnd: () => void
  /** Ein Schritt beginnt oder wurde aktualisiert (gleiche id = Update). */
  onStep: (step: Step) => void
  /** Bilder, die der Nutzer mitgeschickt hat (Pfade aus Sicht der CLI). */
  images?: string[]
  /** Meldet das Modell, das tatsächlich antwortet, als lesbaren Namen (z. B. „Claude Sonnet 5.5“). */
  onModel?: (label: string) => void
  /** Verbundene Apps und My-Bot-Werkzeuge, die dieser Bot benutzen darf (nur im Arbeitsrechner). */
  apps?: McpServers
  /** Aufruf eines My-Bot-Werkzeugs (Server „mybot“), ausgeführt von My Bot nach der Antwort. Erscheint nicht als Schritt. */
  onToolCall?: (call: ToolCall) => void
  /** Der Werkzeug-Server hat diesen Aufruf abgelehnt (Pflichtfeld fehlt, Datei nicht da …); der Bot hat die Fehlermeldung bekommen. My Bot führt ihn nicht aus. */
  onToolFailed?: (id: string) => void
  /** Durchgehendes Gespräch (nur bei `resumable`): Sitzung speichern und, mit `resume`, diese Sitzung fortsetzen. */
  session?: { resume?: string }
  /** Meldet die Kennung der Sitzung, um sie beim nächsten Mal fortzusetzen. */
  onSession?: (id: string) => void
}

export interface Provider {
  id: string
  label: string
  /** Wählbare Modelle; dort abgefragt, wo die Bots laufen (Arbeitsrechner, sonst PC). */
  models(exec: Executor): Promise<ModelOption[]>
  /** Gibt den Text der Schlussantwort zurück (alles nach dem letzten Tool-Schritt). */
  run(opts: RunOptions): Promise<string>
  /** Kann Sitzungen fortsetzen (RunOptions.session). */
  resumable?: boolean
  /** Prüft, ob die CLI dort installiert und eingeloggt ist. */
  status(exec: Executor): Promise<{ ok: boolean; detail: string }>
}

export const OUTPUT_LIMIT = 4000
export const clip = (text: string, limit = OUTPUT_LIMIT) =>
  text.length > limit ? `${text.slice(0, limit)}\n… (${text.length - limit} Zeichen gekürzt)` : text
