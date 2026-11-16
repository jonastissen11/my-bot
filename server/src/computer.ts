import { randomUUID } from 'node:crypto'
import { spawn } from 'node:child_process'
import { join } from 'node:path'
import { mkdirSync } from 'node:fs'
import { availableParallelism, totalmem } from 'node:os'
import { getSetting, setSetting } from './settings.js'
import { runCli } from './providers/cli.js'
import type { CliResult, CliSpec, Executor } from './providers/types.js'
import { SHARED_DIR, WORKSPACES_DIR } from './memory.js'
import type { BotAccount } from './isolation.js'

/** Der Docker-Arbeitsrechner: ein Linux-Container, den sich alle Bots teilen. */
export const CONTAINER = process.env.MYBOT_CONTAINER || 'mybot-computer' // anderer Name nur für Tests
export const IMAGE = 'mybot-computer:latest'
/** Muss zu `LABEL mybot.computer.version` im Dockerfile passen. Erhöhen, wenn der Arbeitsrechner neu gebaut werden muss. */
export const IMAGE_VERSION = '7'
const BUILD_CONTEXT = process.env.MYBOT_COMPUTER_DIR || join(import.meta.dirname, '..', '..', 'computer')

export type ContainerState = 'running' | 'stopped' | 'missing'

export interface ComputerStatus {
  docker: boolean
  image: boolean
  /** Das Image stammt aus einer älteren Version von My Bot (z. B. ohne Spracherkennung) und sollte neu gebaut werden. */
  outdated: boolean
  container: ContainerState
  /** Ein Aufbau (Image bauen und Container starten) läuft gerade. */
  busy: boolean
  error: string
  log: string[]
}

const docker = (args: string[], stdin?: string, signal?: AbortSignal) => runCli({ command: 'docker', args, cwd: process.cwd(), stdin, signal })

let busy = false
const restartHooks: (() => void)[] = []
let lastError = ''
let log: string[] = []
const addLog = (line: string) => {
  log.push(line)
  if (log.length > 200) log = log.slice(-200)
}

async function dockerUp(): Promise<boolean> {
  try {
    return (await docker(['version', '--format', '{{.Server.Version}}'])).code === 0
  } catch {
    return false
  }
}

async function containerState(): Promise<ContainerState> {
  try {
    const r = await docker(['inspect', '-f', '{{.State.Running}}', CONTAINER])
    if (r.code !== 0) return 'missing'
    return r.stdout.trim() === 'true' ? 'running' : 'stopped'
  } catch {
    return 'missing'
  }
}

async function imageExists(): Promise<boolean> {
  try {
    return (await docker(['image', 'inspect', IMAGE])).code === 0
  } catch {
    return false
  }
}

/** Version des Images (Label im Dockerfile); leer bei Images aus der Zeit vor den Versionen. */
async function imageVersion(): Promise<string> {
  try {
    const r = await docker(['image', 'inspect', '-f', '{{index .Config.Labels "mybot.computer.version"}}', IMAGE])
    return r.code === 0 ? r.stdout.trim().replace('<no value>', '') : ''
  } catch {
    return ''
  }
}

// ---------- Grenzen: Arbeitsspeicher und Prozessorkerne ----------
// Früher fest 6 GB und 4 Kerne. Jetzt in den Einstellungen wählbar, passend zum Heimserver; gilt sofort (docker update).

export interface ComputerLimits {
  memoryGb: number
  cpus: number
}

export const DEFAULT_LIMITS: ComputerLimits = { memoryGb: 6, cpus: 4 }

/** Was der Rechner hergibt (dem System bleibt mindestens 1 GB und ein halber Kern). */
export function hostLimits(): ComputerLimits {
  return { memoryGb: Math.max(1, Math.floor(totalmem() / 1024 ** 3) - 1), cpus: Math.max(1, availableParallelism()) }
}

export function computerLimits(): ComputerLimits {
  const host = hostLimits()
  const memoryGb = Number(getSetting('computerMemoryGb')) || DEFAULT_LIMITS.memoryGb
  const cpus = Number(getSetting('computerCpus')) || DEFAULT_LIMITS.cpus
  return { memoryGb: Math.min(memoryGb, host.memoryGb), cpus: Math.min(cpus, host.cpus) }
}

// Auslagerung wie bisher (Docker-Standard: doppelt so viel wie der Arbeitsspeicher)
const limitArgs = (l: ComputerLimits) => ['--memory', `${l.memoryGb}g`, '--memory-swap', `${l.memoryGb * 2}g`, '--cpus', String(l.cpus)]

/** Neue Grenzen speichern und gleich auf den laufenden Arbeitsrechner anwenden. */
export async function setComputerLimits(input: Partial<ComputerLimits>): Promise<ComputerLimits> {
  const host = hostLimits()
  const memoryGb = Math.round(Number(input.memoryGb))
  const cpus = Math.round(Number(input.cpus) * 2) / 2
  if (!(memoryGb >= 2 && memoryGb <= host.memoryGb)) throw new Error(`Arbeitsspeicher: 2 bis ${host.memoryGb} GB`)
  if (!(cpus >= 1 && cpus <= host.cpus)) throw new Error(`Prozessorkerne: 1 bis ${host.cpus}`)
  setSetting('computerMemoryGb', String(memoryGb))
  setSetting('computerCpus', String(cpus))
  const limits = { memoryGb, cpus }
  if ((await dockerUp()) && (await containerState()) !== 'missing') {
    const code = await dockerLogged(['update', ...limitArgs(limits), CONTAINER])
    if (code !== 0) throw new Error('Gespeichert, aber der laufende Arbeitsrechner hat die Grenzen nicht übernommen; gilt nach „Neu starten“.')
  }
  return limits
}

export async function computerStatus(): Promise<ComputerStatus> {
  const up = await dockerUp()
  if (!up) return { docker: false, image: false, outdated: false, container: 'missing', busy, error: lastError, log }
  const [image, version, container] = await Promise.all([imageExists(), imageVersion(), containerState()])
  return { docker: true, image, outdated: image && version !== IMAGE_VERSION, container, busy, error: lastError, log }
}

// Kurzer Cache, damit nicht jede Nachricht ein `docker inspect` auslöst.
let readyCache: { value: boolean; at: number } = { value: false, at: 0 }
export async function computerReady(): Promise<boolean> {
  if (Date.now() - readyCache.at < 4000) return readyCache.value
  const value = (await dockerUp()) && (await containerState()) === 'running'
  readyCache = { value, at: Date.now() }
  return value
}

/** Führt ein Docker-Kommando aus und schreibt die Ausgabe ins Aufbau-Log. */
function dockerLogged(args: string[]): Promise<number | null> {
  return new Promise((resolve, reject) => {
    const child = spawn('docker', args, { windowsHide: true })
    const feed = (chunk: Buffer) =>
      chunk
        .toString('utf8')
        .split(/\r?\n/)
        .filter(Boolean)
        .forEach(addLog)
    child.stdout.on('data', feed)
    child.stderr.on('data', feed)
    child.on('error', reject)
    child.on('close', resolve)
  })
}

const samePath = (a: string, b: string) => a.replace(/[\\/]+/g, '/').replace(/\/$/, '').toLowerCase() === b.replace(/[\\/]+/g, '/').replace(/\/$/, '').toLowerCase()

/**
 * Ein Container aus einer älteren Version (ohne Bildschirm-Ports oder Init-Prozess) oder einer, der auf einen anderen
 * Datenordner zeigt (z. B. nach dem Wechsel zur Desktop-App), muss neu erstellt werden.
 */
async function containerOutdated(): Promise<boolean> {
  const r = await docker(['inspect', '-f', '{{json .HostConfig.PortBindings}} {{.HostConfig.Init}} pids={{.HostConfig.PidsLimit}} caps={{.HostConfig.CapAdd}}|{{range .Mounts}}{{.Destination}}={{.Source}};{{end}}', CONTAINER])
  if (r.code !== 0) return false
  const [flags, mounts = ''] = r.stdout.trim().split('|')
  if (!flags.includes('6101/tcp') || !flags.includes('true')) return true
  // Ältere Container hatten nur 2048 Prozesse; mit mehreren Bildschirmen (je ein Chromium) reicht das nicht
  if (Number(/pids=(\d+)/.exec(flags)?.[1] ?? 0) < 4096) return true
  // Ohne NET_ADMIN lassen sich die Bildschirme der Bots nicht voneinander abschotten (siehe isolation.ts)
  if (!flags.includes('NET_ADMIN')) return true
  const source = (dest: string) => mounts.split(';').find((m) => m.startsWith(`${dest}=`))?.slice(dest.length + 1)
  const workspaces = source('/workspaces')
  const shared = source('/shared')
  return !workspaces || !shared || !samePath(workspaces, WORKSPACES_DIR) || !samePath(shared, SHARED_DIR)
}

async function startContainer(): Promise<void> {
  let state = await containerState()
  if (state !== 'missing' && (await containerOutdated())) {
    addLog('Aktualisiere Arbeitsrechner (neue Version) …')
    await docker(['rm', '-f', CONTAINER])
    state = 'missing'
  }
  if (state === 'running') return
  if (state === 'stopped') {
    addLog('Starte Arbeitsrechner …')
    if ((await dockerLogged(['start', CONTAINER])) !== 0) throw new Error('Container ließ sich nicht starten')
    return
  }
  addLog('Erstelle Arbeitsrechner …')
  mkdirSync(WORKSPACES_DIR, { recursive: true })
  mkdirSync(SHARED_DIR, { recursive: true })
  const code = await dockerLogged([
    'run', '-d', '--name', CONTAINER, '--restart', 'unless-stopped',
    ...limitArgs(computerLimits()), '--pids-limit', '4096',
    // Sonst erbt der Container eine fast unbegrenzte Zahl offener Dateien, und x11vnc hängt mit 100 % CPU
    '--ulimit', 'nofile=65536:65536',
    // Erlaubt Regeln, die die Bildschirm-Ports jedes Bots nur für ihn öffnen (nur innerhalb des Containers wirksam)
    '--cap-add', 'NET_ADMIN',
    // host.docker.internal zeigt sonst auf deinen PC; so landet der Name im Container selbst.
    '--add-host', 'host.docker.internal:127.0.0.1',
    '-v', `${WORKSPACES_DIR}:/workspaces`,
    '-v', `${SHARED_DIR}:/shared`,
    '-v', 'mybot-auth:/auth',
    '-v', 'mybot-profiles:/home/node/profiles',
    // Websocket-Ports der Bildschirme, nur auf deinem PC erreichbar; der My-Bot-Server schaltet sie hinter den Schlüssel.
    '-p', '127.0.0.1:6100-6139:6100-6139',
    '--shm-size', '1g',
    '--init', // räumt beendete Prozesse auf (sonst bleiben sie als Zombies stehen)
    IMAGE,
  ])
  if (code !== 0) throw new Error('Container ließ sich nicht erstellen')
}

/**
 * Baut bei Bedarf das Image und startet den Container. Läuft im Hintergrund; der Fortschritt steht in computerStatus().log.
 * fresh: Image komplett neu, mit aktuellem Grundsystem (Aktualisieren). reset: Container aus dem vorhandenen Image neu
 * erstellen (Zurücksetzen). Dateien der Bots, Logins und Browser-Profile liegen außerhalb des Containers und bleiben.
 */
export async function setupComputer(rebuild = false, opts: { fresh?: boolean; reset?: boolean } = {}): Promise<void> {
  if (busy) return
  busy = true
  lastError = ''
  log = []
  readyCache.at = 0
  try {
    if (!(await dockerUp())) throw new Error('Docker läuft nicht. Bitte Docker Desktop starten.')
    // Das alte Image merken, um es nach dem Neubau zu löschen (sonst bleiben mehrere GB als Datenmüll liegen)
    const oldImage = rebuild ? (await docker(['image', 'inspect', '-f', '{{.Id}}', IMAGE])).stdout.trim() : ''
    if (rebuild || !(await imageExists())) {
      addLog(opts.fresh ? 'Baue alles neu, mit aktuellem Grundsystem (das dauert einige Minuten) …' : 'Baue Image (das dauert beim ersten Mal einige Minuten) …')
      if ((await dockerLogged(['build', ...(opts.fresh ? ['--pull', '--no-cache'] : []), '-t', IMAGE, BUILD_CONTEXT])) !== 0) throw new Error('Image konnte nicht gebaut werden')
      if (rebuild) await docker(['rm', '-f', CONTAINER])
    } else if (opts.reset) {
      addLog('Setze Arbeitsrechner zurück …')
      await docker(['rm', '-f', CONTAINER])
    }
    await startContainer()
    if (oldImage) {
      const newImage = (await docker(['image', 'inspect', '-f', '{{.Id}}', IMAGE])).stdout.trim()
      if (newImage && newImage !== oldImage) await docker(['rmi', oldImage]).catch(() => {})
    }
    // Ein neu erstellter Container hat keine Bildschirme und keine Bot-Benutzer mehr: wie nach einem Neustart neu anlegen
    restartHooks.forEach((hook) => hook())
    addLog('Fertig.')
  } catch (e) {
    lastError = e instanceof Error ? e.message : String(e)
    addLog(`Fehler: ${lastError}`)
  } finally {
    busy = false
    readyCache.at = 0
  }
}

/** Wird aufgerufen, wenn der Container neu gestartet wurde (alle Prozesse darin sind dann weg). */
export const onContainerRestart = (hook: () => void) => void restartHooks.push(hook)

export async function restartComputer(): Promise<void> {
  readyCache.at = 0
  await docker(['restart', CONTAINER])
  restartHooks.forEach((hook) => hook())
}

/** Führt einen Befehl im Container aus (ohne Bot-Kontext), standardmäßig als „node“. */
export const runInContainer = (command: string[], opts: { user?: string; env?: Record<string, string>; signal?: AbortSignal } = {}) =>
  docker(['exec', ...(opts.user ? ['-u', opts.user] : []), ...Object.entries(opts.env ?? {}).flatMap(([k, v]) => ['-e', `${k}=${v}`]), CONTAINER, ...command], undefined, opts.signal)

/** Wie runInContainer, aber mit Eingabe über stdin (für Geheimnisse, die weder in Befehlszeile noch Umgebung stehen sollen). */
export const runInContainerWithInput = (command: string[], input: string, opts: { user?: string; signal?: AbortSignal } = {}) =>
  runCli({ command: 'docker', args: ['exec', '-i', ...(opts.user ? ['-u', opts.user] : []), CONTAINER, ...command], cwd: process.cwd(), stdin: input, signal: opts.signal })

/** Gruppe aller Bot-Benutzer (siehe isolation.ts). */
const BOTS_GID = 10000

const sq = (s: string) => `'${s.replace(/'/g, `'\\''`)}'`

/**
 * Shell-Funktion, die einen Prozess samt Kindern beendet (docker kill reicht dafür nicht).
 * Beendet nur Prozesse, die wirklich zu einem Lauf gehören (Umgebungsvariable MYBOT_RUN), damit eine
 * wiederverwendete Prozess-ID nie versehentlich etwas anderes trifft.
 */
const KILL_FUNCTIONS =
  'killtree() { for c in $(pgrep -P "$1"); do killtree "$c"; done; kill -TERM "$1" 2>/dev/null; }; ' +
  'killrun() { p=$(cat "$1" 2>/dev/null); if [ -n "$p" ] && tr "\\0" "\\n" < /proc/$p/environ 2>/dev/null | grep -q "^MYBOT_RUN="; then killtree "$p"; fi; rm -f "$1"; }; '

/** Beendet einen Lauf samt allen Kindprozessen im Container. */
function killInContainer(runId: string): void {
  // Als root: die Läufe gehören den Benutzern der Bots
  spawn('docker', ['exec', '-u', 'root', CONTAINER, 'sh', '-c', `${KILL_FUNCTIONS}killrun /tmp/run-${runId}.pid`], { windowsHide: true })
}

/** Beendet Läufe, die ein früher beendeter Server im Container zurückgelassen hat. */
export async function cleanupStaleRuns(): Promise<void> {
  if (!(await computerReady())) return
  await docker(['exec', '-u', 'root', CONTAINER, 'sh', '-c', `${KILL_FUNCTIONS}for f in /tmp/run-*.pid; do [ -e "$f" ] && killrun "$f"; done; true`])
}

/** Aufräumen nach Läufen, das noch nicht fertig ist (Dateien löschen, Anmeldedaten zurückschreiben). */
const cleanups = new Set<Promise<void>>()

/** Die KI-Programme: nur vor und nach ihnen werden die Anmeldedaten abgeglichen (siehe isolation.ts). */
const AI_CLIS = new Set(['claude', 'codex', 'agy'])

/**
 * Führt eine CLI im Arbeitsrechner aus, im Ordner /workspaces/<botId>. Mit `account` als eigener Benutzer des Bots
 * (eigenes Home mit eigenen Ordnern der KI-Programme); `syncAuth` gleicht deren Anmeldedaten vor und nach dem Lauf ab.
 */
export function containerExecutor(
  botId?: string,
  display?: string,
  screenSlot?: number,
  account?: BotAccount | null,
  syncAuth?: (direction: 'in' | 'out') => Promise<void>,
): Executor {
  const cwd = botId ? `/workspaces/${botId}` : '/workspaces'
  const home = account?.home ?? '/home/node'
  return {
    sandboxed: true,
    cwd,
    botId,
    display,
    screenSlot,
    isolated: !!account,
    home,
    async run(spec: CliSpec): Promise<CliResult> {
      const runId = randomUUID()
      const command = [spec.command, ...spec.args].map(sq).join(' ')
      // Dateien mit Zugangsdaten (z. B. die MCP-Konfiguration) kommen über die Umgebung statt über die Befehlszeile,
      // die im Container jeder sehen könnte, und liegen nur während des Laufs im privaten Home.
      const files = spec.files ?? []
      const writeFiles = files.map((f, i) => `mkdir -p "$(dirname ${sq(`${home}/${f.path}`)})" && printf '%s' "$MYBOT_FILE_${i}" > ${sq(`${home}/${f.path}`)} && unset MYBOT_FILE_${i} && `).join('')
      const script = `umask 077 && mkdir -p ${sq(cwd)} && cd ${sq(cwd)} && ${writeFiles}export MYBOT_RUN=${runId} && echo $$ > /tmp/run-${runId}.pid && exec ${command}`
      const env: string[] = [
        ...(display ? ['-e', `DISPLAY=${display}`] : []),
        ...(account
          ? ['-u', `${account.uid}:${BOTS_GID}`, '-e', `HOME=${home}`, '-e', `CLAUDE_CONFIG_DIR=${home}/.claude`, '-e', `CODEX_HOME=${home}/.codex`, '-e', `XAUTHORITY=${home}/.Xauthority`, '-e', `USER=${account.user}`]
          : []),
        ...files.flatMap((f, i) => ['-e', `MYBOT_FILE_${i}=${f.content}`]),
      ]
      const withAuth = !!syncAuth && AI_CLIS.has(spec.command)
      // Erst warten, bis das Aufräumen früherer Läufe fertig ist: sonst holte der Bot evtl. veraltete Anmeldedaten
      // oder das Löschen des alten Laufs träfe die Dateien dieses Laufs
      await Promise.all(cleanups)
      if (withAuth) await syncAuth!('in')
      const onAbort = () => killInContainer(runId)
      spec.signal?.addEventListener('abort', onAbort, { once: true })
      try {
        return await runCli({ command: 'docker', args: ['exec', '-i', ...env, CONTAINER, 'sh', '-c', script], cwd: process.cwd(), stdin: spec.stdin, signal: spec.signal, onLine: spec.onLine })
      } finally {
        spec.signal?.removeEventListener('abort', onAbort)
        // Aufräumen im Hintergrund: Die Antwort des Bots ist schon da und soll nicht auf zwei weitere Aufrufe im Arbeitsrechner warten
        const cleanup = (async () => {
          if (files.length) await docker(['exec', '-u', 'root', CONTAINER, 'rm', '-f', ...files.map((f) => `${home}/${f.path}`)]).catch(() => null)
          if (withAuth) await syncAuth!('out').catch(() => null)
        })()
        cleanups.add(cleanup)
        void cleanup.finally(() => cleanups.delete(cleanup))
      }
    },
  }
}
