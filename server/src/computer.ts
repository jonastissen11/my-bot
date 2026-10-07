import { randomUUID } from 'node:crypto'
import { spawn } from 'node:child_process'
import { join } from 'node:path'
import { mkdirSync } from 'node:fs'
import { runCli } from './providers/cli.js'
import type { CliResult, CliSpec, Executor } from './providers/types.js'
import { SHARED_DIR, WORKSPACES_DIR } from './memory.js'

/** Der Docker-Arbeitsrechner: ein Linux-Container, den sich alle Bots teilen. */
export const CONTAINER = 'mybot-computer'
export const IMAGE = 'mybot-computer:latest'
/** Muss zu `LABEL mybot.computer.version` im Dockerfile passen. Erhöhen, wenn der Arbeitsrechner neu gebaut werden muss. */
export const IMAGE_VERSION = '3'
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

const docker = (args: string[], stdin?: string) => runCli({ command: 'docker', args, cwd: process.cwd(), stdin })

let busy = false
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
  const r = await docker(['inspect', '-f', '{{json .HostConfig.PortBindings}} {{.HostConfig.Init}} pids={{.HostConfig.PidsLimit}}|{{range .Mounts}}{{.Destination}}={{.Source}};{{end}}', CONTAINER])
  if (r.code !== 0) return false
  const [flags, mounts = ''] = r.stdout.trim().split('|')
  if (!flags.includes('6101/tcp') || !flags.includes('true')) return true
  // Ältere Container hatten nur 2048 Prozesse; mit mehreren Bildschirmen (je ein Chromium) reicht das nicht
  if (Number(/pids=(\d+)/.exec(flags)?.[1] ?? 0) < 4096) return true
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
    '--memory', '6g', '--cpus', '4', '--pids-limit', '4096',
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

/** Baut bei Bedarf das Image und startet den Container. Läuft im Hintergrund; der Fortschritt steht in computerStatus().log. */
export async function setupComputer(rebuild = false): Promise<void> {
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
      addLog('Baue Image (das dauert beim ersten Mal einige Minuten) …')
      if ((await dockerLogged(['build', '-t', IMAGE, BUILD_CONTEXT])) !== 0) throw new Error('Image konnte nicht gebaut werden')
      if (rebuild) await docker(['rm', '-f', CONTAINER])
    }
    await startContainer()
    if (oldImage) {
      const newImage = (await docker(['image', 'inspect', '-f', '{{.Id}}', IMAGE])).stdout.trim()
      if (newImage && newImage !== oldImage) await docker(['rmi', oldImage]).catch(() => {})
    }
    addLog('Fertig.')
  } catch (e) {
    lastError = e instanceof Error ? e.message : String(e)
    addLog(`Fehler: ${lastError}`)
  } finally {
    busy = false
    readyCache.at = 0
  }
}

const restartHooks: (() => void)[] = []
/** Wird aufgerufen, wenn der Container neu gestartet wurde (alle Prozesse darin sind dann weg). */
export const onContainerRestart = (hook: () => void) => void restartHooks.push(hook)

export async function restartComputer(): Promise<void> {
  readyCache.at = 0
  await docker(['restart', CONTAINER])
  restartHooks.forEach((hook) => hook())
}

/** Führt einen Befehl im Container aus (ohne Bot-Kontext). */
export const runInContainer = (command: string[]) => docker(['exec', CONTAINER, ...command])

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
  spawn('docker', ['exec', CONTAINER, 'sh', '-c', `${KILL_FUNCTIONS}killrun /tmp/run-${runId}.pid`], { windowsHide: true })
}

/** Beendet Läufe, die ein früher beendeter Server im Container zurückgelassen hat. */
export async function cleanupStaleRuns(): Promise<void> {
  if (!(await computerReady())) return
  await docker(['exec', CONTAINER, 'sh', '-c', `${KILL_FUNCTIONS}for f in /tmp/run-*.pid; do [ -e "$f" ] && killrun "$f"; done; true`])
}

/** Führt eine CLI im Arbeitsrechner aus, im Ordner /workspaces/<botId>. */
export function containerExecutor(botId?: string, display?: string, screenSlot?: number): Executor {
  const cwd = botId ? `/workspaces/${botId}` : '/workspaces'
  return {
    sandboxed: true,
    cwd,
    botId,
    display,
    screenSlot,
    run(spec: CliSpec): Promise<CliResult> {
      const runId = randomUUID()
      const command = [spec.command, ...spec.args].map(sq).join(' ')
      const script = `mkdir -p ${sq(cwd)} && cd ${sq(cwd)} && export MYBOT_RUN=${runId} && echo $$ > /tmp/run-${runId}.pid && exec ${command}`
      const onAbort = () => killInContainer(runId)
      spec.signal?.addEventListener('abort', onAbort, { once: true })
      return runCli({ command: 'docker', args: ['exec', '-i', ...(display ? ['-e', `DISPLAY=${display}`] : []), CONTAINER, 'sh', '-c', script], cwd: process.cwd(), stdin: spec.stdin, signal: spec.signal, onLine: spec.onLine }).finally(() =>
        spec.signal?.removeEventListener('abort', onAbort),
      )
    },
  }
}
