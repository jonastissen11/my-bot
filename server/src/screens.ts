import { db } from './db.js'
import { computerReady, containerExecutor, onContainerRestart, runInContainer } from './computer.js'
import { hostExecutor } from './providers/cli.js'
import type { Executor } from './providers/types.js'
import { workspaceDir } from './memory.js'
import { vncPassword } from './auth.js'
import { BOTS_GID, prepareBot, syncAuth, type BotAccount } from './isolation.js'

/** Jeder Bot bekommt im Arbeitsrechner einen eigenen Bildschirm (Slot 1 bis 39). */
export const MAX_SLOTS = 39

export const displayOf = (slot: number) => `:${10 + slot}`
export const wsPortOf = (slot: number) => 6100 + slot
/** Debug-Port des dauerhaften Browsers auf dem Bildschirm (nur im Container erreichbar). */
export const cdpPortOf = (slot: number) => 9222 + slot

export function slotOf(botId: string): number | null {
  const row = db.prepare('SELECT screen_slot FROM bots WHERE id = ?').get(botId) as { screen_slot: number | null } | undefined
  return row?.screen_slot ?? null
}

/** Gibt dem Bot den ersten freien Slot (bleibt dauerhaft derselbe). */
export function assignSlot(botId: string): number {
  const existing = slotOf(botId)
  if (existing) return existing
  const used = new Set(
    (db.prepare('SELECT screen_slot FROM bots WHERE screen_slot IS NOT NULL').all() as { screen_slot: number }[]).map((r) => r.screen_slot),
  )
  for (let slot = 1; slot <= MAX_SLOTS; slot++) {
    if (!used.has(slot)) {
      db.prepare('UPDATE bots SET screen_slot = ? WHERE id = ?').run(slot, botId)
      return slot
    }
  }
  throw new Error(`Es gibt höchstens ${MAX_SLOTS} Bildschirme`)
}

const started = new Map<number, number>() // Slot → Zeitpunkt des letzten erfolgreichen Starts
const STARTED_TTL_MS = 20_000
const starting = new Map<number, Promise<void>>() // Slot → Start, der gerade läuft

/**
 * Stellt sicher, dass der Bildschirm des Bots läuft (idempotent, nach einem Neustart des Containers startet er neu).
 * Er läuft unter dem eigenen Benutzer des Bots (siehe isolation.ts), sonst als „node“.
 */
/** Höchstzahl offener Dateien für Bildschirm, VNC und Browser eines Bots */
export const SCREEN_NOFILE = 65536

export async function ensureScreen(botId: string, opts: { quick?: boolean } = {}): Promise<{ slot: number; display: string; account: BotAccount | null }> {
  const slot = assignSlot(botId)
  if (!(await computerReady())) throw new Error('Der Arbeitsrechner läuft nicht')
  const account = await prepareBot(botId, slot)
  const last = started.get(slot)
  if (Date.now() - (last ?? 0) > STARTED_TTL_MS) {
    let start = starting.get(slot)
    if (!start) {
      // Das VNC-Passwort über die Umgebung, nicht in der Befehlszeile (die sieht im Container jeder)
      // Begrenzte Zahl offener Dateien: Erbt der Container „unendlich“ (containerd LimitNOFILE=infinity), dreht x11vnc
      // bei jeder neuen Verbindung durch (100 % CPU, der Bildschirm lädt ewig). Gefunden am 16.11.2026 auf dem Heimserver.
      start = runInContainer(['sh', '-c', `ulimit -n ${SCREEN_NOFILE} 2>/dev/null; exec mybot-screen "$@"`, 'sh', String(slot), botId], {
        env: { MYBOT_VNC_PASS: vncPassword(botId), ...(account ? { HOME: account.home, USER: account.user } : {}) },
        user: account ? `${account.uid}:${BOTS_GID}` : undefined,
      })
        .then((result) => {
          if (result.code !== 0) throw new Error(`Bildschirm konnte nicht gestartet werden: ${(result.stderr || result.stdout).trim().slice(-300)}`)
          started.set(slot, Date.now())
        })
        .finally(() => starting.delete(slot))
      starting.set(slot, start)
    }
    // Lief der Bildschirm eben noch, prüft My Bot nur im Hintergrund nach (spart bei jeder Antwort einen Aufruf im
    // Arbeitsrechner); ist er aus (Schlafmodus, Neustart), muss der Bot warten, bis er läuft.
    if (last && opts.quick) start.catch((e: Error) => {
      started.delete(slot)
      console.warn(e.message)
    })
    else await start
  }
  lastUse.set(slot, Date.now())
  return { slot, display: displayOf(slot), account }
}

/** Beendet den Bildschirm eines Bots samt Browser und löscht sein Browser-Profil (beim Löschen des Bots). */
export async function releaseScreen(botId: string): Promise<void> {
  if (!/^[0-9a-f-]{36}$/.test(botId)) return // landet in Shell-Befehlen
  const slot = slotOf(botId)
  started.delete(slot ?? -1)
  if (!(await computerReady())) return
  // Erst höflich beenden, kurz warten, dann hart; der Browser schreibt beim Beenden noch ins Profil.
  const profile = `[u]ser-data-dir=/home/node/profiles/${botId}`
  const pidFiles = slot ? `/tmp/screen-${slot}/*.pid` : ''
  const script = [
    slot ? `for f in ${pidFiles}; do [ -f "$f" ] && kill -TERM "$(cat "$f")" 2>/dev/null; done` : 'true',
    `pkill -TERM -f "${profile}" 2>/dev/null`,
    `i=0; while pgrep -f "${profile}" >/dev/null && [ $i -lt 30 ]; do sleep 0.1; i=$((i+1)); done`,
    `pkill -KILL -f "${profile}" 2>/dev/null`,
    slot ? `for f in ${pidFiles}; do [ -f "$f" ] && kill -KILL "$(cat "$f")" 2>/dev/null; done` : 'true',
    slot ? `rm -rf /tmp/screen-${slot}` : 'true',
    `rm -rf /home/node/profiles/${botId}`,
    // Der Ordner gehört dem Benutzer des Bots; der PC darf ihn über ACLs zwar löschen, als root klappt es aber immer
    `rm -rf /workspaces/${botId}`,
    'true',
  ].join('; ')
  await runInContainer(['sh', '-c', script], { user: 'root' })
}

/** Löscht Browser-Profile von Bots, die es nicht mehr gibt (z. B. nach einem Absturz beim Löschen). */
export async function cleanupOrphanProfiles(): Promise<void> {
  if (!(await computerReady())) return
  const listed = await runInContainer(['ls', '/home/node/profiles'], { user: 'root' })
  if (listed.code !== 0) return
  const known = new Set((db.prepare('SELECT id FROM bots').all() as { id: string }[]).map((b) => b.id))
  for (const dir of listed.stdout.split('\n').map((d) => d.trim())) {
    // Nur echte Bot-IDs anfassen, nie etwas anderes.
    if (/^[0-9a-f-]{36}$/.test(dir) && !known.has(dir)) await runInContainer(['rm', '-rf', `/home/node/profiles/${dir}`], { user: 'root' })
  }
}

// Nach einem Neustart des Containers sind alle Bildschirme weg.
onContainerRestart(() => {
  started.clear()
  lastUse.clear()
})

// ---------- Schlafmodus ----------
// Jeder Bildschirm startet einen eigenen Chromium mit über hundert Prozessen; der Arbeitsrechner hat eine feste Obergrenze
// (--pids-limit) und begrenzten Speicher. Bildschirme, die niemand benutzt, werden deshalb nach einer Weile beendet und beim
// nächsten Auftrag oder Ansehen wieder gestartet. Das Browser-Profil (Anmeldungen) bleibt erhalten.

/** Ohne Auftrag und ohne Zuschauer so lange offen lassen. Ein Auftrag dauert höchstens 20 Minuten. */
export const SCREEN_IDLE_MS = Number(process.env.SCREEN_IDLE_MINUTES || 30) * 60_000
const lastUse = new Map<number, number>() // Slot → letzte Benutzung (Auftrag oder Zuschauer)
const viewers = new Map<number, number>() // Slot → offene Verbindungen aus dem Computer-Reiter

/** Merkt sich, dass der Bildschirm eines Bots gerade benutzt wird (Beginn und Ende eines Auftrags). */
export function touchScreen(botId: string): void {
  const slot = slotOf(botId)
  if (slot) lastUse.set(slot, Date.now())
}

/** Zählt Zuschauer im Computer-Reiter; solange jemand zusieht, schläft der Bildschirm nicht ein. Gibt die Abmeldung zurück. */
export function watchScreen(slot: number): () => void {
  viewers.set(slot, (viewers.get(slot) ?? 0) + 1)
  lastUse.set(slot, Date.now())
  let done = false
  return () => {
    if (done) return
    done = true
    viewers.set(slot, Math.max(0, (viewers.get(slot) ?? 1) - 1))
    lastUse.set(slot, Date.now())
  }
}

/** Beendet Bildschirme, die länger als SCREEN_IDLE_MS weder einen Auftrag noch einen Zuschauer hatten. */
export async function sleepIdleScreens(now = Date.now()): Promise<number[]> {
  const idle = [...started.keys()].filter((slot) => !(viewers.get(slot) ?? 0) && now - (lastUse.get(slot) ?? started.get(slot) ?? 0) > SCREEN_IDLE_MS)
  if (!idle.length || !(await computerReady())) return []
  for (const slot of idle) {
    started.delete(slot)
    lastUse.delete(slot)
    // Erst höflich (der Browser schreibt beim Beenden noch ins Profil), dann hart
    await runInContainer([
      'sh',
      '-c',
      `for f in /tmp/screen-${slot}/*.pid; do [ -f "$f" ] && kill -TERM "$(cat "$f")" 2>/dev/null; done; sleep 3; ` +
        `for f in /tmp/screen-${slot}/*.pid; do [ -f "$f" ] && kill -KILL "$(cat "$f")" 2>/dev/null; rm -f "$f"; done; true`,
    ], { user: 'root' }).catch(() => null)
  }
  return idle
}

/**
 * Der passende Executor für einen Bot: Arbeitsrechner (mit eigenem Bildschirm), wenn er läuft, sonst reiner Chat auf dem PC.
 * Der Bildschirm wird nur gestartet, wenn der Arbeitsrechner läuft; scheitert das, arbeitet der Bot ohne Browser weiter.
 */
export async function executorFor(botId: string): Promise<Executor> {
  if (!(await computerReady())) return hostExecutor(workspaceDir(botId))
  const slot = assignSlot(botId)
  // Ohne eigenen Benutzer (Fehler beim Anlegen) nicht weiterarbeiten: sonst sähe der Bot wieder die Ordner der anderen
  const account = await prepareBot(botId, slot)
  const sync = account ? (direction: 'in' | 'out') => syncAuth(account, direction) : undefined
  try {
    const { display } = await ensureScreen(botId, { quick: true })
    return containerExecutor(botId, display, slot, account, sync)
  } catch {
    return containerExecutor(botId, undefined, undefined, account, sync)
  }
}
