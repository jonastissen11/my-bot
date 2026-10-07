import type { Executor, ModelOption, Provider, Step } from './types.js'
import { clip } from './types.js'
import { assertSafeModel } from './cli.js'
import { agyMcpConfig, allServers } from './mcp.js'
import { TOOL_SERVER } from '../tools.js'

// Google-Modelle über die Antigravity CLI (`agy`), angemeldet mit deinem Google-Konto (Google AI Pro/Ultra).
// Sie ersetzt seit Juni 2026 die Gemini CLI. Anders als claude/codex hat sie keinen eigenen System-Prompt-Schalter,
// deshalb steht die Einleitung vorne im Prompt.

const SANDBOX_PROMPT = 'Du arbeitest als persönlicher KI-Teammate. Rolle und Gedächtnis stehen weiter unten. Antworte immer in der Sprache des Nutzers.'
const CHAT_PROMPT = 'Du bist ein hilfsbereiter KI-Teammate. Die Rolle steht weiter unten.'
/** App-Konfiguration pro Arbeitsordner (relativ zum Ordner des Bots). */
const MCP_DIR = '.agents'
const MCP_FILE = `${MCP_DIR}/mcp_config.json`

/** „gemini-3.8-flash-medium“ → „Gemini 3.8 Flash (Medium)“; Unbekanntes bleibt, wie es ist. */
export function googleModelName(id: string): string {
  const m = /^gemini-([\d.]+)-([a-z]+(?:-[a-z]+)*?)(?:-(low|medium|high|xhigh|max))?$/.exec(id)
  if (!m) return id
  const variant = m[2].split('-').map((w) => w[0].toUpperCase() + w.slice(1)).join(' ')
  return `Gemini ${m[1]} ${variant}${m[3] ? ` (${m[3][0].toUpperCase()}${m[3].slice(1)})` : ''}`
}

/**
 * Liest die Ausgabe von `agy models`. Akzeptiert JSON (Liste von Objekten oder Strings)
 * und Text mit einem Modell pro Zeile („id  Beschreibung“ oder „id“).
 */
export function parseAgyModels(out: string): ModelOption[] {
  const fromJson = (() => {
    try {
      const data = JSON.parse(out)
      const list: unknown[] = Array.isArray(data) ? data : (data?.models ?? [])
      return list
        .map((m: any) => (typeof m === 'string' ? { id: m, label: googleModelName(m) } : { id: String(m?.slug ?? m?.id ?? m?.name ?? ''), label: String(m?.display_name ?? m?.displayName ?? m?.label ?? '') }))
        .filter((m) => m.id)
        .map((m) => ({ id: m.id, label: m.label || googleModelName(m.id) }))
    } catch {
      return null
    }
  })()
  if (fromJson) return fromJson
  const models: ModelOption[] = []
  for (const line of out.split('\n')) {
    const m = /^\s*[-*•]?\s*([a-z0-9][a-z0-9._-]*[a-z0-9])(?:\s{2,}|\s+[-–:]\s+|\t)?(.*)$/i.exec(line)
    // nur Zeilen, die wie ein Modell-Kürzel aussehen (mit Bindestrich oder Ziffer), keine Überschriften oder Hinweise
    if (!m || !/[-\d]/.test(m[1]) || /\s/.test(m[1])) continue
    if (/^(fetching|error|usage|available)/i.test(line.trim())) continue
    const label = m[2].trim().replace(/^\((.*)\)$/, '$1') // „(Beschreibung)“ ohne Klammern
    models.push({ id: m[1], label: label && label.length < 60 ? label : googleModelName(m[1]) })
  }
  return models
}

/** Übersetzt einen Antigravity-Werkzeugaufruf in einen anzeigbaren Schritt. */
function toolStep(id: string, tool: any, status: Step['status']): Step {
  const name = String(tool?.name ?? 'Werkzeug')
  const p = tool?.parameters ?? {}
  const str = (v: unknown) => (typeof v === 'string' ? v : '')
  const output = tool?.output !== undefined ? clip(typeof tool.output === 'string' ? tool.output : JSON.stringify(tool.output)) : undefined
  const base = { id, status, output }
  // Werkzeug einer App (MCP), z. B. „notion notion-search“
  if (name === 'call_mcp_tool') return { ...base, kind: 'tool', title: `${str(p.ServerName)} ${str(p.ToolName)}`.trim() || name }
  if (/command|shell|terminal/i.test(name)) return { ...base, kind: 'command', title: str(p.command || p.CommandLine || p.cmd) || name }
  if (/write|edit|replace|create_file/i.test(name)) return { ...base, kind: 'edit', title: str(p.path || p.file_path || p.TargetFile) || name }
  if (/read|view_file|list_dir/i.test(name)) return { ...base, kind: 'read', title: str(p.path || p.file_path || p.AbsolutePath) || name }
  if (/grep|search_files|find/i.test(name)) return { ...base, kind: 'search', title: str(p.pattern || p.query || p.Query) || name }
  if (/web|url|fetch|browse/i.test(name)) return { ...base, kind: 'web', title: str(p.url || p.query || p.Url) || name }
  return { ...base, kind: 'tool', title: name }
}

/** Letzte vollständige Liste: `agy models` liefert direkt nach einer Antwort manchmal kurz nichts, dann gilt diese. */
let lastModels: ModelOption[] = []

async function listModels(exec: Executor): Promise<{ ok: boolean; models: ModelOption[]; detail: string }> {
  try {
    const r = await exec.run({ command: 'agy', args: ['models'] })
    const out = `${r.stdout}\n${r.stderr}`.trim()
    if (r.code !== 0) return { ok: false, models: lastModels, detail: /sign in|log in|auth/i.test(out) ? 'nicht eingeloggt' : out.slice(-200) || 'Fehler' }
    const models = parseAgyModels(r.stdout)
    if (models.length) lastModels = models
    return { ok: true, models: models.length ? models : lastModels, detail: 'eingeloggt' }
  } catch {
    return { ok: false, models: lastModels, detail: 'agy ist nicht installiert oder nicht erreichbar' }
  }
}

export const antigravityProvider: Provider = {
  id: 'google',
  label: 'Google (Antigravity)',
  async models(exec) {
    const { models } = await listModels(exec)
    return [{ id: '', label: 'Standard (laut Antigravity)' }, ...models]
  },

  async run({ prompt, model, exec, signal, onDelta, onSegmentEnd, onStep, onModel, apps, onToolCall }) {
    // Prompt als NDJSON über stdin (keine Längenbegrenzung der Kommandozeile); stdin endet danach, die CLI beendet sich.
    const args = ['--input-format', 'stream-json', '--output-format', 'stream-json']
    // Im Container darf Antigravity alles (der Container ist die Sandbox); auf dem PC nur planen, nichts ausführen.
    args.push(...(exec.sandboxed ? ['--dangerously-skip-permissions'] : ['--mode', 'plan']))
    if (model) {
      assertSafeModel(model)
      args.push('--model', model)
    }
    const content = `${exec.sandboxed ? SANDBOX_PROMPT : CHAT_PROMPT}\n\n${prompt}`
    const stdin = `${JSON.stringify({ event: 'user', message: { content } })}\n`

    let segment = ''
    let response = ''
    let failure = ''
    const steps = new Map<string, Step>()

    // Browser und Apps: Antigravity liest sie nur aus einer Datei im Arbeitsordner, die nach dem Lauf wieder verschwindet
    // (sie enthält die Zugangstokens der Apps).
    const servers = exec.sandboxed ? allServers(exec, apps) : {}
    const withConfig = Object.keys(servers).length > 0
    if (withConfig) {
      await exec.run({
        command: 'sh',
        args: ['-c', `umask 077 && mkdir -p ${MCP_DIR} && cat > ${MCP_FILE}`],
        stdin: agyMcpConfig(servers),
      })
    }

    const result = await exec
      .run({
      command: 'agy',
      args,
      stdin,
      signal,
      onLine(line) {
        let ev: any
        try {
          ev = JSON.parse(line)
        } catch {
          return
        }
        // Jedes Ereignis trägt seine Daten unter seinem eigenen Namen: {event: 'init', init: {…}}, {event: 'step_update', step_update: {…}} …
        if (ev.event === 'init') {
          const m = ev.init?.model
          if (typeof m === 'string' && m) onModel?.(googleModelName(m))
          else if (model) onModel?.(googleModelName(model))
        } else if (ev.event === 'step_update') {
          const step = ev.step_update ?? {}
          const type = step.step_type
          if (type === 'agent_response' && typeof step.text_delta === 'string' && step.text_delta) {
            segment += step.text_delta
            onDelta(step.text_delta)
          } else if (type === 'tool' && step.tool_info?.name === 'call_mcp_tool' && step.tool_info.parameters?.ServerName === TOOL_SERVER) {
            // My-Bot-Werkzeuge führt My Bot selbst aus; sie sind kein Arbeitsschritt
            const p = step.tool_info.parameters
            let args = p.Arguments ?? {}
            if (typeof args === 'string') {
              try {
                args = JSON.parse(args)
              } catch {
                args = {}
              }
            }
            onToolCall?.({ id: `agy-${step.step_index}`, server: TOOL_SERVER, tool: String(p.ToolName ?? ''), args })
          } else if (type === 'tool' && step.tool_info) {
            // step_index bleibt zwischen ACTIVE und DONE gleich, so wird der Schritt aktualisiert statt doppelt angezeigt
            const key = `agy-${step.step_index ?? step.tool_info.name}`
            if (!steps.has(key)) {
              onSegmentEnd()
              segment = ''
            }
            const done = step.state === 'DONE'
            const s = toolStep(key, step.tool_info, done ? (step.tool_info.error ? 'error' : 'done') : 'running')
            steps.set(key, s)
            onStep(s)
          }
        } else if (ev.event === 'result') {
          const r = ev.result ?? {}
          if (r.status && r.status !== 'SUCCESS') failure = r.error || `Antigravity: ${r.status}`
          else response = typeof r.response === 'string' ? r.response : ''
        }
      },
    })
      .finally(() => withConfig && exec.run({ command: 'rm', args: ['-f', MCP_FILE] }).catch(() => {}))

    if (signal.aborted) return segment
    if (failure && !segment) throw new Error(/auth/i.test(failure) ? 'Antigravity ist nicht eingeloggt (im Arbeitsrechner `agy` starten und anmelden)' : failure)
    if (result.code !== 0 && !segment && !response) {
      throw new Error(result.stderr.trim().slice(-500) || `agy beendete mit Code ${result.code}`)
    }
    // Falls keine Teilstücke kamen, den fertigen Text nachliefern.
    if (!segment && response) onDelta(response)
    return segment || response
  },

  async status(exec) {
    const { ok, detail } = await listModels(exec)
    return { ok, detail }
  },
}
