import { readFileSync, readdirSync, statSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import type { Executor, Provider, Step } from './types.js'
import { clip } from './types.js'
import { assertSafeModel } from './cli.js'
import { allServers, codexMcpArgs, codexMcpToml } from './mcp.js'
import { TOOL_SERVER } from '../tools.js'
import { lastCodexLimits, recordUsage } from '../usage.js'

/** Entfernt den Shell-Wrapper (`bash -lc '…'`), den Codex um jeden Befehl legt. */
function unwrapShell(command: string): string {
  const m = /^(?:\S*\/)?(?:bash|sh|zsh)\s+-l?c\s+(['"])([\s\S]*)\1$/.exec(command.trim())
  return m ? m[2] : command
}

function stepFromItem(item: any, finished: boolean): Step | null {
  const status: Step['status'] = !finished ? 'running' : item.status === 'failed' || (item.exit_code ?? 0) !== 0 ? 'error' : 'done'
  switch (item.type) {
    case 'command_execution':
      return {
        id: item.id,
        kind: 'command',
        title: unwrapShell(String(item.command ?? '')),
        output: finished ? clip(String(item.aggregated_output ?? '')) : undefined,
        status,
      }
    case 'file_change':
      return {
        id: item.id,
        kind: 'edit',
        title: (item.changes ?? []).map((c: any) => `${c.kind} ${c.path}`).join(', ') || 'Dateien geändert',
        status: finished && item.status === 'failed' ? 'error' : finished ? 'done' : 'running',
      }
    case 'web_search':
      return { id: item.id, kind: 'web', title: String(item.query || 'Websuche'), status: finished ? 'done' : 'running' }
    case 'mcp_tool_call':
      return { id: item.id, kind: 'tool', title: `${item.server ?? ''} ${item.tool ?? ''}`.trim(), status }
    default:
      return null // reasoning, todo_list … zeigen wir nicht an
  }
}

/** Merkt sich den Stand der Limits aus der neuesten Sitzungsdatei (Codex schreibt ihn dort nach jeder Antwort mit). */
async function recordCodexUsage(exec: Executor): Promise<void> {
  try {
    let text = ''
    if (exec.sandboxed) {
      const script = 'd="${CODEX_HOME:-$HOME/.codex}/sessions"; f=$(find "$d" -name "*.jsonl" -printf "%T@ %p\\n" 2>/dev/null | sort -n | tail -1 | cut -d" " -f2-); [ -n "$f" ] && grep "\\"rate_limits\\"" "$f" | tail -3'
      text = (await exec.run({ command: 'sh', args: ['-c', script] })).stdout
    } else {
      const dir = join(process.env.CODEX_HOME || join(homedir(), '.codex'), 'sessions')
      const files: { path: string; time: number }[] = []
      const walk = (d: string) => {
        for (const e of readdirSync(d, { withFileTypes: true })) {
          const path = join(d, e.name)
          if (e.isDirectory()) walk(path)
          else if (e.name.endsWith('.jsonl')) files.push({ path, time: statSync(path).mtimeMs })
        }
      }
      walk(dir)
      const newest = files.sort((a, b) => b.time - a.time)[0]
      if (newest) text = readFileSync(newest.path, 'utf8').split('\n').filter((l) => l.includes('"rate_limits"')).slice(-3).join('\n')
    }
    recordUsage('codex', lastCodexLimits(text))
  } catch {}
}

/** Liest eine Datei aus dem Codex-Ordner (CODEX_HOME, sonst ~/.codex), im Arbeitsrechner per `cat`. */
async function readCodexFile(exec: Executor, file: string): Promise<string> {
  if (!exec.sandboxed) {
    try {
      return readFileSync(join(process.env.CODEX_HOME || join(homedir(), '.codex'), file), 'utf8')
    } catch {
      return ''
    }
  }
  const r = await exec.run({ command: 'sh', args: ['-c', `cat "\${CODEX_HOME:-$HOME/.codex}/${file}" 2>/dev/null`] }).catch(() => null)
  return r?.stdout ?? ''
}

interface CodexModel {
  slug: string
  name: string
}

/**
 * Die Modelle, die Codex für dein Abo kennt (Codex legt die Liste in models_cache.json ab), sortiert wie in Codex.
 * Das erste ist das Standardmodell, außer config.toml legt mit `model = "…"` ein anderes fest.
 */
async function codexModels(exec: Executor): Promise<{ list: CodexModel[]; standard: string }> {
  let list: CodexModel[] = []
  try {
    const cache = JSON.parse((await readCodexFile(exec, 'models_cache.json')) || '{}')
    list = (cache.models ?? [])
      .filter((m: any) => typeof m?.slug === 'string' && m.visibility === 'list')
      .sort((a: any, b: any) => Number(a.priority ?? 99) - Number(b.priority ?? 99))
      .map((m: any) => ({ slug: m.slug, name: String(m.display_name || m.slug) }))
  } catch {}
  const configured = /^\s*model\s*=\s*"([^"]+)"/m.exec(await readCodexFile(exec, 'config.toml'))?.[1]
  return { list, standard: configured ?? list[0]?.slug ?? '' }
}

export const codexProvider: Provider = {
  id: 'codex',
  label: 'ChatGPT (Codex)',
  async models(exec) {
    const { list, standard } = await codexModels(exec)
    const name = (slug: string) => list.find((m) => m.slug === slug)?.name ?? slug
    return [
      { id: '', label: standard ? `Standard – zurzeit ${name(standard)}` : 'Standard (laut Codex-Konfiguration)' },
      ...list.map((m) => ({ id: m.slug, label: m.name })),
    ]
  },

  resumable: true,

  async run({ prompt, model, exec, signal, onDelta, onSegmentEnd, onStep, images, onModel, apps, onToolCall, onToolFailed, session, onSession }) {
    // Codex meldet das Modell nicht im Ereignisstrom; deshalb vorher aus Auswahl bzw. Standard bestimmen.
    if (onModel) {
      const { list, standard } = await codexModels(exec)
      const slug = model || standard
      if (slug) onModel(list.find((m) => m.slug === slug)?.name ?? slug)
    }
    // -i nimmt mehrere Dateien; die folgende Option (--json) beendet die Liste.
    // Fortsetzen: `codex exec resume` kennt kein -C, der Ordner ist ohnehin das aktuelle Verzeichnis (und in der Sitzung gespeichert)
    const resume = session?.resume
    const args = [
      'exec',
      ...(resume ? ['resume'] : []),
      ...(images?.length ? ['-i', ...images] : []),
      '--json',
      '--skip-git-repo-check',
      ...(resume ? [] : ['-C', exec.cwd]),
      ...(session ? [] : ['--ephemeral']),
    ]
    // Im Container ist Codex frei (der Container ist die Sandbox); auf dem PC bleibt es beim Lesemodus.
    // Mit eigenem Benutzer hat der Bot sein eigenes CODEX_HOME: die Server (mit Zugangstokens) kommen dort in die config.toml
    // statt in die Befehlszeile. Ohne Trennung teilen sich alle Bots CODEX_HOME, dann bleibt es bei -c.
    const files = exec.sandboxed && exec.isolated ? [{ path: '.codex/config.toml', content: codexMcpToml(allServers(exec, apps)) }] : []
    // Die Apps aus dem ChatGPT-Konto (codex_apps) bleiben aus: welcher Bot welche App darf, bestimmt My Bot (wie bei Claude)
    args.push('-c', 'features.apps=false')
    args.push(...(exec.sandboxed ? ['--dangerously-bypass-approvals-and-sandbox', ...(exec.isolated ? [] : codexMcpArgs(allServers(exec, apps)))] : ['-s', 'read-only']))
    if (model) {
      assertSafeModel(model)
      args.push('-m', model)
    }
    if (resume) args.push(resume)
    args.push('-') // Prompt von stdin lesen

    let segment: string[] = []
    let failure = ''
    const result = await exec.run({
      command: 'codex',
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
        if (ev.type === 'thread.started' && typeof ev.thread_id === 'string') {
          if (session) onSession?.(ev.thread_id)
        } else if (ev.type === 'item.completed' && ev.item?.type === 'agent_message' && String(ev.item.text ?? '').trim()) {
          // Codex hängt oft einen Zeilenumbruch an; sonst stünden zwischen zwei Absätzen drei Leerzeilen
          const text = String(ev.item.text).trim()
          onDelta(segment.length ? `\n\n${text}` : text)
          segment.push(text)
        } else if ((ev.type === 'item.started' || ev.type === 'item.completed') && ev.item?.type === 'mcp_tool_call' && ev.item.server === TOOL_SERVER) {
          // My-Bot-Werkzeuge führt My Bot selbst aus; sie sind kein Arbeitsschritt
          let args = ev.item.arguments ?? {}
          if (typeof args === 'string') {
            try {
              args = JSON.parse(args)
            } catch {
              args = {}
            }
          }
          onToolCall?.({ id: String(ev.item.id), server: TOOL_SERVER, tool: String(ev.item.tool ?? ''), args })
          if (ev.type === 'item.completed' && (ev.item.status === 'failed' || ev.item.error || ev.item.result?.isError || ev.item.result?.is_error)) onToolFailed?.(String(ev.item.id))
        } else if (ev.type === 'item.started' || ev.type === 'item.completed') {
          const finished = ev.type === 'item.completed'
          const step = stepFromItem(ev.item ?? {}, finished)
          if (!step) return
          if (!finished) {
            onSegmentEnd()
            segment = []
          }
          onStep(step)
        } else if (ev.type === 'error' || ev.type === 'turn.failed') {
          failure = ev.message ?? ev.error?.message ?? failure
        }
      },
    })

    const text = segment.join('\n\n')
    if (session) await recordCodexUsage(exec) // ohne Sitzung (--ephemeral) gibt es keine Datei
    if (signal.aborted) return text
    if (result.code !== 0 && !text) {
      throw new Error(failure || result.stderr.trim().slice(-500) || `codex beendete mit Code ${result.code}`)
    }
    return text
  },

  async status(exec) {
    try {
      const r = await exec.run({ command: 'codex', args: ['login', 'status'] })
      const out = (r.stdout + r.stderr).trim()
      return { ok: r.code === 0, detail: out || 'unbekannt' }
    } catch {
      return { ok: false, detail: 'codex ist nicht installiert' }
    }
  },
}
