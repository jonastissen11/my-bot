import { computerReady, runInContainer } from './computer.js'
import { notify } from './events.js'
import { underMaintenance, maintenanceRunning } from './maintenance.js'
import { CLAUDE_EXTRA_PAID, CLAUDE_MODELS, claudeModelName, discoveredClaudeModels } from './providers/claude.js'
import { runningChatIds } from './runs.js'
import { getSetting, setSetting } from './settings.js'

// Updates der KI-Programme im Arbeitsrechner: Jede Nacht schaut My Bot, ob es neue Versionen von Claude Code, Codex und dem
// Browser-Werkzeug gibt, und spielt sie ein, wenn gerade kein Bot arbeitet. Danach sucht es neue Modelle: Claude Code kennt
// neue Claude-Modelle schon, bevor wir sie in die Auswahl eintragen; jedes neue wird mit einer kurzen Probeantwort geprüft.
// So braucht niemand (auch kein Bot) Admin-Zugang zum Heimserver.

export const PACKAGES = [
  { npm: '@anthropic-ai/claude-code', label: 'Claude Code' },
  { npm: '@openai/codex', label: 'Codex' },
  { npm: '@playwright/mcp', label: 'Browser-Werkzeug' },
] as const

/** Zwischen 3 und 5 Uhr nachts, höchstens einmal am Tag. */
const NIGHT_START = 3
const NIGHT_END = 5
const MIN_GAP_MS = 20 * 3_600_000
const TICK_MS = 15 * 60_000

export interface PackageState {
  npm: string
  label: string
  installed: string | null
  latest: string | null
}

export interface UpdateResult {
  at: number
  changes: { label: string; from: string | null; to: string }[]
  newModels: string[]
  error?: string
  skipped?: 'busy' | 'offline'
}

const semver = /^\d+\.\d+\.\d+(?:-[\w.]+)?$/

/** Versionen, die im Arbeitsrechner installiert sind. */
export async function installedVersions(): Promise<Record<string, string>> {
  const r = await runInContainer(['npm', 'ls', '-g', '--depth=0', '--json'], { signal: AbortSignal.timeout(60_000) })
  try {
    const deps = (JSON.parse(r.stdout) as { dependencies?: Record<string, { version?: string }> }).dependencies ?? {}
    return Object.fromEntries(Object.entries(deps).flatMap(([name, d]) => (d.version ? [[name, d.version]] : [])))
  } catch {
    return {}
  }
}

/** Neueste Version laut npm. */
export async function latestVersion(pkg: string): Promise<string | null> {
  try {
    const res = await fetch(`https://registry.npmjs.org/${pkg}/latest`, { signal: AbortSignal.timeout(20_000) })
    const version = res.ok ? ((await res.json()) as { version?: string }).version : undefined
    return version && semver.test(version) ? version : null
  } catch {
    return null
  }
}

export async function packageStates(): Promise<PackageState[]> {
  const installed = await installedVersions()
  return Promise.all(PACKAGES.map(async (p) => ({ npm: p.npm, label: p.label, installed: installed[p.npm] ?? null, latest: await latestVersion(p.npm) })))
}

/** Claude-Modell-IDs, die im Programm von Claude Code vorkommen. */
async function claudeIdsInCli(): Promise<string[]> {
  const r = await runInContainer(
    ['sh', '-c', 'grep -aoE "claude-(opus|sonnet|haiku|fable)-[0-9]+-[0-9]+" "$(readlink -f "$(command -v claude)")" | sort -u'],
    { signal: AbortSignal.timeout(120_000) },
  )
  return r.stdout.split('\n').map((l) => l.trim()).filter(Boolean)
}

/**
 * Welche der IDs sind neuer als alles, was wir von dieser Modellfamilie schon kennen? (Ältere und schon bekannte zählen nicht.)
 */
export function newerClaudeModels(ids: string[], known: string[]): string[] {
  const parse = (id: string) => {
    // Nur „claude-opus-5-6“; alte IDs mit Datum („claude-opus-4-20250514“) zählen nicht
    const m = /^claude-([a-z]+)-(\d{1,2})-(\d{1,2})$/.exec(id)
    return m ? { family: m[1], version: Number(m[2]) * 100 + Number(m[3]) } : null
  }
  const best = new Map<string, number>()
  for (const id of known) {
    const p = parse(id)
    if (p) best.set(p.family, Math.max(best.get(p.family) ?? 0, p.version))
  }
  return [...new Set(ids)].filter((id) => {
    const p = parse(id)
    return !!p && best.has(p.family) && p.version > best.get(p.family)! && !known.includes(id)
  })
}

/** Probeantwort mit einem neuen Modell: Nur was wirklich antwortet, kommt in die Auswahl. */
async function claudeModelWorks(id: string): Promise<boolean> {
  const r = await runInContainer(['claude', '-p', 'Antworte nur mit: OK', '--model', id, '--no-session-persistence'], { signal: AbortSignal.timeout(120_000) })
  // Unbekannte Modelle beenden Claude Code trotzdem mit 0, aber mit einer Fehlermeldung statt der Antwort
  return r.code === 0 && /^\W*OK\W*$/i.test(r.stdout.trim())
}

/** Sucht neue Claude-Modelle (einmal pro ID geprüft) und nimmt die, die antworten, in die Auswahl auf. */
async function discoverClaudeModels(): Promise<string[]> {
  const discovered = discoveredClaudeModels()
  const tried = new Set(JSON.parse(getSetting('models:claude:tried') ?? '[]') as string[])
  const candidates = newerClaudeModels(await claudeIdsInCli(), [...CLAUDE_MODELS, CLAUDE_EXTRA_PAID, ...discovered]).filter((id) => !tried.has(id))
  const added: string[] = []
  for (const id of candidates) {
    tried.add(id)
    if (await claudeModelWorks(id).catch(() => false)) added.push(id)
  }
  setSetting('models:claude:tried', JSON.stringify([...tried]))
  if (added.length) setSetting('models:claude:discovered', JSON.stringify([...discovered, ...added]))
  return added
}

let lastResult: UpdateResult | null = null
export const lastUpdate = (): UpdateResult | null => {
  if (lastResult) return lastResult
  try {
    return (lastResult = JSON.parse(getSetting('updates:last') ?? 'null') as UpdateResult | null)
  } catch {
    return null
  }
}

function remember(result: UpdateResult): UpdateResult {
  lastResult = result
  setSetting('updates:last', JSON.stringify(result))
  return result
}

/**
 * Prüft und spielt Updates ein. Arbeitet gerade ein Bot, passiert nichts (nächster Versuch beim nächsten Takt).
 * Schlägt die Prüfung nach dem Update fehl, kommen die alten Versionen zurück.
 */
export async function runUpdates(opts: { quiet?: boolean } = {}): Promise<UpdateResult> {
  if (!(await computerReady())) return { at: Date.now(), changes: [], newModels: [], skipped: 'offline' }
  if (runningChatIds().length > 0 || maintenanceRunning()) return { at: Date.now(), changes: [], newModels: [], skipped: 'busy' }
  const states = await packageStates()
  const outdated = states.filter((s): s is PackageState & { latest: string } => !!s.latest && s.latest !== s.installed)

  const result: UpdateResult = { at: Date.now(), changes: [], newModels: [] }
  if (outdated.length) {
    await underMaintenance(async () => {
      const install = (list: string[]) =>
        runInContainer(['npm', 'install', '-g', '--no-fund', '--no-audit', ...list], { user: 'root', signal: AbortSignal.timeout(15 * 60_000) })
      const r = await install(outdated.map((s) => `${s.npm}@${s.latest}`))
      // Laufen die Programme danach noch? Sonst die alten Versionen zurückholen.
      const check = r.code === 0 ? await runInContainer(['sh', '-c', 'claude --version && codex --version'], { signal: AbortSignal.timeout(60_000) }) : null
      if (r.code !== 0 || check?.code !== 0) {
        const back = outdated.filter((s) => s.installed).map((s) => `${s.npm}@${s.installed}`)
        if (back.length) await install(back)
        result.error = 'Das Update hat nicht geklappt; die bisherigen Versionen laufen weiter.'
        return
      }
      result.changes = outdated.map((s) => ({ label: s.label, from: s.installed, to: s.latest }))
    })
  }
  // Neue Claude-Modelle: nach jedem Update von Claude Code und beim ersten Mal
  if (!result.error && (result.changes.some((c) => c.label === 'Claude Code') || !getSetting('models:claude:tried'))) {
    result.newModels = await discoverClaudeModels().catch(() => [])
  }

  const parts = result.changes.map((c) => `${c.label} ${c.from ?? '–'} → ${c.to}`)
  if (result.newModels.length) parts.push(`Neu in der Modellauswahl: ${result.newModels.map(claudeModelName).join(', ')}`)
  if (result.error) notify({ title: 'Update des Arbeitsrechners fehlgeschlagen', body: result.error, chatId: '' })
  else if (parts.length && !opts.quiet) notify({ title: result.newModels.length ? 'Neues Modell verfügbar' : 'Arbeitsrechner aktualisiert', body: parts.join(' · '), chatId: '' })
  return remember(result)
}

let active: Promise<UpdateResult> | null = null
export const updateActive = () => active !== null

/** Wie runUpdates, aber nie zweimal gleichzeitig (Nacht-Takt und Knopf in den Einstellungen). */
export function runUpdatesOnce(opts: { quiet?: boolean } = {}): Promise<UpdateResult> {
  active ??= runUpdates(opts).finally(() => (active = null))
  return active
}

/** Nachts einmal prüfen (3 bis 5 Uhr); ist gerade ein Bot beschäftigt, beim nächsten Takt erneut. */
export function startUpdates(): void {
  setInterval(() => {
    const hour = new Date().getHours()
    if (hour < NIGHT_START || hour >= NIGHT_END) return
    const last = lastUpdate()
    if (last && !last.skipped && Date.now() - last.at < MIN_GAP_MS) return
    void runUpdatesOnce().catch((e) => console.warn('Update des Arbeitsrechners:', e instanceof Error ? e.message : e))
  }, TICK_MS).unref()
}
