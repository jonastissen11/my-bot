import type { Provider, Step } from './types.js'
import { clip } from './types.js'
import { assertSafeModel } from './cli.js'
import { codexMcpArgs } from './browser.js'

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
      return { id: item.id, kind: 'web', title: String(item.query ?? 'Websuche'), status: finished ? 'done' : 'running' }
    case 'mcp_tool_call':
      return { id: item.id, kind: 'tool', title: `${item.server ?? ''} ${item.tool ?? ''}`.trim(), status }
    default:
      return null // reasoning, todo_list … zeigen wir nicht an
  }
}

export const codexProvider: Provider = {
  id: 'codex',
  label: 'ChatGPT (Codex)',
  models: [
    { id: '', label: 'Standard (laut Codex-Konfiguration)' },
    { id: 'gpt-5', label: 'GPT-5' },
    { id: 'gpt-5-codex', label: 'GPT-5 Codex' },
    { id: 'o3', label: 'o3' },
  ],

  async run({ prompt, model, exec, signal, onDelta, onSegmentEnd, onStep, images }) {
    // -i nimmt mehrere Dateien; die folgende Option (--json) beendet die Liste.
    const args = ['exec', ...(images?.length ? ['-i', ...images] : []), '--json', '--skip-git-repo-check', '-C', exec.cwd]
    // Im Container ist Codex frei (der Container ist die Sandbox); auf dem PC bleibt es beim Lesemodus.
    args.push(...(exec.sandboxed ? ['--dangerously-bypass-approvals-and-sandbox', ...codexMcpArgs(exec)] : ['-s', 'read-only']))
    if (model) {
      assertSafeModel(model)
      args.push('-m', model)
    }
    args.push('-') // Prompt von stdin lesen

    let segment: string[] = []
    let failure = ''
    const result = await exec.run({
      command: 'codex',
      args,
      stdin: prompt,
      signal,
      onLine(line) {
        let ev: any
        try {
          ev = JSON.parse(line)
        } catch {
          return
        }
        if (ev.type === 'item.completed' && ev.item?.type === 'agent_message' && ev.item.text) {
          onDelta(segment.length ? `\n\n${ev.item.text}` : ev.item.text)
          segment.push(ev.item.text)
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
