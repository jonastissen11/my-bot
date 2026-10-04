import { spawn, type ChildProcess } from 'node:child_process'
import type { CliResult, CliSpec, Executor } from './types.js'

const isWin = process.platform === 'win32'

export function killTree(child: ChildProcess): void {
  if (child.pid === undefined) return
  if (isWin) spawn('taskkill', ['/pid', String(child.pid), '/T', '/F'], { windowsHide: true })
  else child.kill('SIGTERM')
}

/** Argument für cmd.exe quoten (nur nötig für npm-.cmd-Shims wie `claude`). */
const winQuote = (arg: string) => (arg === '' || /[\s"]/.test(arg) ? `"${arg.replace(/"/g, '\\"')}"` : arg)

export interface HostRun extends CliSpec {
  cwd: string
}

/**
 * Startet ein Programm auf dem PC. Der Prompt geht über stdin, damit weder Quoting-Probleme
 * noch Längenlimits der Windows-Kommandozeile auftreten.
 */
export function runCli(opts: HostRun): Promise<CliResult> {
  return new Promise((resolve, reject) => {
    // `claude` ist unter Windows ein npm-.cmd-Shim und braucht eine Shell; alles andere startet direkt.
    const useShell = isWin && opts.command === 'claude'
    const child = spawn(opts.command, useShell ? opts.args.map(winQuote) : opts.args, {
      cwd: opts.cwd,
      shell: useShell,
      windowsHide: true,
      stdio: ['pipe', 'pipe', 'pipe'],
    })

    let stdout = ''
    let stderr = ''
    let pending = ''

    const onAbort = () => killTree(child)
    if (opts.signal?.aborted) onAbort()
    opts.signal?.addEventListener('abort', onAbort, { once: true })

    child.stdout.setEncoding('utf8')
    child.stderr.setEncoding('utf8')
    child.stdout.on('data', (chunk: string) => {
      stdout += chunk
      if (!opts.onLine) return
      pending += chunk
      let nl: number
      while ((nl = pending.indexOf('\n')) !== -1) {
        const line = pending.slice(0, nl).trim()
        pending = pending.slice(nl + 1)
        if (line) opts.onLine(line)
      }
    })
    child.stderr.on('data', (chunk: string) => (stderr += chunk))
    child.on('error', reject)
    child.on('close', (code) => {
      opts.signal?.removeEventListener('abort', onAbort)
      if (opts.onLine && pending.trim()) opts.onLine(pending.trim())
      resolve({ code, stdout, stderr })
    })

    child.stdin.on('error', () => {})
    child.stdin.end(opts.stdin ?? '')
  })
}

/** Ausführung direkt auf dem PC, nur für reinen Chat ohne Tools. */
export function hostExecutor(cwd: string): Executor {
  return { sandboxed: false, cwd, run: (spec) => runCli({ ...spec, cwd }) }
}

/** Erlaubt nur harmlose Modellnamen, da sie als CLI-Argument verwendet werden. */
export function assertSafeModel(model: string): void {
  if (!/^[A-Za-z0-9._:\-[\]]{1,64}$/.test(model)) throw new Error(`Ungültiger Modellname: ${model}`)
}
