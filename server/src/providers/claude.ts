import type { Provider, Step } from './types.js'
import { clip } from './types.js'
import { assertSafeModel } from './cli.js'
import { getSetting } from '../settings.js'
import { randomUUID } from 'node:crypto'
import { allServers, claudeMcpArgs, claudeMcpConfig } from './mcp.js'
import { TOOL_SERVER, splitClaudeToolName } from '../tools.js'
import { parseClaudeLimit, recordUsage } from '../usage.js'

const SANDBOX_PROMPT = 'Du arbeitest als persönlicher KI-Teammate. Rolle und Gedächtnis stehen im Nutzer-Prompt. Antworte immer in der Sprache des Nutzers.'
const CHAT_PROMPT = 'Du bist ein hilfsbereiter KI-Teammate. Die Rolle steht im Nutzer-Prompt.'

/** Übersetzt einen Claude-Tool-Aufruf in einen anzeigbaren Schritt. */
function toolStep(id: string, name: string, input: any): Step {
  const str = (v: unknown) => (typeof v === 'string' ? v : '')
  switch (name) {
    case 'Bash':
      return { id, kind: 'command', title: str(input?.command), status: 'running' }
    case 'Read':
      return { id, kind: 'read', title: str(input?.file_path), status: 'running' }
    case 'Write':
    case 'Edit':
    case 'MultiEdit':
    case 'NotebookEdit':
      return { id, kind: 'edit', title: str(input?.file_path || input?.notebook_path), status: 'running' }
    case 'Grep':
    case 'Glob':
      return { id, kind: 'search', title: str(input?.pattern), status: 'running' }
    case 'WebFetch':
      return { id, kind: 'web', title: str(input?.url), status: 'running' }
    case 'WebSearch':
      return { id, kind: 'web', title: str(input?.query), status: 'running' }
    default:
      return { id, kind: 'tool', title: name, status: 'running' }
  }
}

function resultText(content: unknown): string {
  if (typeof content === 'string') return content
  if (Array.isArray(content)) return content.map((c) => (c?.type === 'text' ? c.text : '')).join('')
  return ''
}

/** „claude-sonnet-5-5“ → „Claude Sonnet 5.5“, „claude-haiku-4-5-20251001“ → „Claude Haiku 4.5“. */
export function claudeModelName(id: string): string {
  const m = /^claude-([a-z]+)-(\d+)(?:-(\d{1,2}))?(?:-\d{8})?$/.exec(id)
  if (!m) return id
  return `Claude ${m[1][0].toUpperCase()}${m[1].slice(1)} ${m[2]}${m[3] ? `.${m[3]}` : ''}`
}

/**
 * Feste Versionen, damit immer klar ist, welches Modell arbeitet; die CLI kann keine Liste ausgeben.
 * Neue Versionen hier eintragen. Bots mit Alias („sonnet“) stellt db.ts beim Start auf die feste Version um.
 */
export const CLAUDE_MODELS = ['claude-sonnet-5-5', 'claude-opus-5-5', 'claude-haiku-4-5']
/** Im Abo nicht enthalten (getestet am 2026-10-06), nur mit Zusatz-Guthaben auf claude.ai */
export const CLAUDE_EXTRA_PAID = 'claude-fable-5-1'

/** Modelle, die das nächtliche Update neu entdeckt und mit einer Probeantwort geprüft hat (siehe updates.ts). */
export const discoveredClaudeModels = (): string[] => {
  try {
    const list = JSON.parse(getSetting('models:claude:discovered') ?? '[]') as unknown
    return Array.isArray(list) ? list.filter((id): id is string => typeof id === 'string' && /^claude-[a-z]+-\d{1,2}-\d{1,2}$/.test(id)) : []
  } catch {
    return []
  }
}

/** „claude-sonnet-5-5“ → { family: 'sonnet', version: 505 } zum Vergleichen. */
const parts = (id: string) => {
  const m = /^claude-([a-z]+)-(\d+)(?:-(\d{1,2}))?/.exec(id)
  return m ? { family: m[1], version: Number(m[2]) * 100 + Number(m[3] ?? 0) } : null
}

/**
 * Veraltetes ausblenden: Pro Familie (Sonnet, Opus, Haiku, Fable) nur die neueste Version zeigen.
 * Ältere bleiben, solange ein Bot sie noch benutzt, damit seine Auswahl nicht leer aussieht.
 */
export function currentClaudeModels(ids: string[], inUse: string[] = []): string[] {
  const newest = new Map<string, number>()
  for (const id of ids) {
    const p = parts(id)
    if (p && p.version > (newest.get(p.family) ?? -1)) newest.set(p.family, p.version)
  }
  return [...new Set(ids)].filter((id) => {
    const p = parts(id)
    return !p || p.version === newest.get(p.family) || inUse.includes(id)
  })
}

export const claudeProvider: Provider = {
  id: 'claude',
  label: 'Claude',
  async models() {
    const { db } = await import('../db.js')
    const inUse = (db.prepare("SELECT DISTINCT model FROM bots WHERE provider = 'claude'").all() as { model: string }[]).map((r) => r.model)
    const discovered = discoveredClaudeModels().filter((id) => !CLAUDE_MODELS.includes(id))
    const shown = currentClaudeModels([...discovered, ...CLAUDE_MODELS, CLAUDE_EXTRA_PAID], inUse)
    return shown.map((id) => ({
      id,
      label: `${claudeModelName(id)}${discovered.includes(id) ? ' (neu)' : ''}${id === CLAUDE_EXTRA_PAID ? ' (nur mit Zusatz-Guthaben)' : ''}`,
    }))
  },

  resumable: true,

  async run({ prompt, model, exec, signal, onDelta, onSegmentEnd, onStep, onModel, apps, onToolCall, onToolFailed, session, onSession }) {
    const args = ['-p', '--output-format', 'stream-json', '--verbose', '--include-partial-messages']
    // Durchgehendes Gespräch: Sitzung speichern (im eigenen Claude-Ordner des Bots) und ggf. fortsetzen
    if (!session) args.push('--no-session-persistence')
    else if (session.resume) args.push('--resume', session.resume)
    const files: { path: string; content: string }[] = []
    if (exec.sandboxed) {
      // Im Container darf Claude alle Werkzeuge frei benutzen; der Container ist die Sandbox.
      args.push('--permission-mode', 'bypassPermissions', '--max-turns', '40', '--append-system-prompt', SANDBOX_PROMPT)
      const servers = allServers(exec, apps)
      if (exec.home) {
        // Die Konfiguration enthält Zugangstokens: als Datei im privaten Home statt in der Befehlszeile
        const path = `.mybot/mcp-${randomUUID()}.json`
        files.push({ path, content: claudeMcpConfig(servers) })
        args.push('--strict-mcp-config', '--mcp-config', `${exec.home}/${path}`)
      } else args.push(...claudeMcpArgs(servers))
    } else {
      args.push('--tools', '', '--system-prompt', CHAT_PROMPT) // reiner Chat ohne Tools
    }
    if (model) {
      assertSafeModel(model)
      args.push('--model', model)
    }

    let segment = ''
    let finalText = ''
    let failure = ''
    const steps = new Map<string, Step>()
    const myTools = new Set<string>()

    const result = await exec.run({
      command: 'claude',
      args,
      files,
      stdin: prompt,
      signal,
      onLine(line) {
        let ev: any
        try {
          ev = JSON.parse(line)
        } catch {
          return
        }
        if (ev.type === 'system' && ev.subtype === 'init' && typeof ev.model === 'string') {
          onModel?.(claudeModelName(ev.model))
          if (session && typeof ev.session_id === 'string') onSession?.(ev.session_id)
        } else if (ev.type === 'stream_event' && ev.event?.type === 'content_block_delta') {
          const text = ev.event.delta?.type === 'text_delta' ? ev.event.delta.text : ''
          if (text) {
            segment += text
            onDelta(text)
          }
        } else if (ev.type === 'assistant') {
          const tools = (ev.message?.content ?? []).filter((b: any) => b.type === 'tool_use')
          // My-Bot-Werkzeuge führt My Bot selbst aus; sie sind kein Arbeitsschritt, und der Text davor bleibt Teil der Antwort
          const work = tools.filter((t: any) => {
            // ToolSearch lädt nur die Beschreibung weiterer Werkzeuge nach (intern in Claude Code), keine Arbeit für Jonas
            if (t.name === 'ToolSearch') return false
            const mcp = splitClaudeToolName(t.name)
            if (mcp?.server !== TOOL_SERVER) return true
            myTools.add(t.id)
            onToolCall?.({ id: t.id, server: mcp.server, tool: mcp.tool, args: t.input ?? {} })
            return false
          })
          if (work.length === 0 && tools.length > 0 && segment.trim()) {
            // Absatz zwischen dem Text vor und nach dem Werkzeug, sonst kleben die Sätze aneinander
            segment += '\n\n'
            onDelta('\n\n')
          }
          if (work.length > 0) {
            onSegmentEnd()
            segment = ''
            for (const t of work) {
              const step = toolStep(t.id, t.name, t.input)
              steps.set(t.id, step)
              onStep(step)
            }
          }
        } else if (ev.type === 'user') {
          for (const block of ev.message?.content ?? []) {
            if (block.type !== 'tool_result') continue
            if (myTools.has(block.tool_use_id) && block.is_error) onToolFailed?.(block.tool_use_id)
            const step = steps.get(block.tool_use_id)
            if (!step) continue
            const done: Step = { ...step, output: clip(resultText(block.content)), status: block.is_error ? 'error' : 'done' }
            steps.set(step.id, done)
            onStep(done)
          }
        } else if (ev.type === 'rate_limit_event') {
          recordUsage('claude', parseClaudeLimit(ev))
        } else if (ev.type === 'result') {
          if (ev.is_error) failure = typeof ev.result === 'string' ? ev.result : 'Claude meldete einen Fehler'
          else finalText = typeof ev.result === 'string' ? ev.result : ''
        }
      },
    })

    if (signal.aborted) return segment
    if (failure) throw new Error(failure)
    if (result.code !== 0 && !segment && !finalText) {
      throw new Error(result.stderr.trim().slice(-500) || `claude beendete mit Code ${result.code}`)
    }
    // Falls keine Teilstücke kamen, den fertigen Text nachliefern.
    if (!segment && finalText) onDelta(finalText)
    return segment || finalText
  },

  async status(exec) {
    try {
      const r = await exec.run({ command: 'claude', args: ['auth', 'status'] })
      const info = JSON.parse(r.stdout || '{}')
      return info.loggedIn
        ? { ok: true, detail: `eingeloggt (${info.authMethod})` }
        : { ok: false, detail: 'nicht eingeloggt' }
    } catch {
      return { ok: false, detail: 'claude ist nicht installiert oder nicht erreichbar' }
    }
  },
}
