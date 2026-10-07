import type { Executor } from './types.js'

// Werkzeuge der Bots als MCP-Server: der Browser auf dem Bildschirm des Bots und die verbundenen Apps (siehe apps/store.ts).
// Jede CLI bekommt sie in ihrem eigenen Format; die Apps aus den Konten der CLIs selbst (z. B. claude.ai-Connectors) bleiben aus,
// damit alle Anbieter dieselben Apps haben und My Bot bestimmt, welcher Bot was darf.

export type McpServer =
  | { type: 'stdio'; command: string; args: string[]; env: Record<string, string> }
  | { type: 'http'; url: string; headers: Record<string, string> }

export type McpServers = Record<string, McpServer>

/**
 * Playwright-MCP, das den dauerhaften Browser auf dem eigenen Bildschirm des Bots steuert (siehe mybot-screen.sh).
 * Du siehst ihn live im Computer-Reiter und kannst ihn übernehmen; Profil und Anmeldungen bleiben zwischen den Aufträgen erhalten.
 */
export function browserServer(exec: Executor): McpServer | null {
  if (!exec.display || !exec.screenSlot) return null
  return {
    type: 'stdio',
    command: 'playwright-mcp',
    args: ['--cdp-endpoint', `http://127.0.0.1:${9222 + exec.screenSlot}`],
    env: { DISPLAY: exec.display },
  }
}

/** Browser (falls der Bot einen Bildschirm hat) und Apps zusammen. */
export function allServers(exec: Executor, apps: McpServers = {}): McpServers {
  const browser = browserServer(exec)
  return { ...(browser ? { browser } : {}), ...apps }
}

/** Inhalt der MCP-Konfiguration für `claude --mcp-config`. */
export function claudeMcpConfig(servers: McpServers): string {
  const config = Object.fromEntries(
    Object.entries(servers).map(([name, s]) => [name, s.type === 'http' ? { type: 'http', url: s.url, headers: s.headers } : { command: s.command, args: s.args, env: s.env }]),
  )
  return JSON.stringify({ mcpServers: config })
}

/** Argumente für `claude`: nur diese Server, ohne die claude.ai-Connectors des Kontos. */
export function claudeMcpArgs(servers: McpServers): string[] {
  return ['--strict-mcp-config', '--mcp-config', claudeMcpConfig(servers)]
}

/** TOML-Wert für Codex' `-c key=value` (Strings, Listen, Inline-Tabellen). */
const toml = (v: unknown): string =>
  typeof v === 'string'
    ? JSON.stringify(v)
    : Array.isArray(v)
      ? `[${v.map(toml).join(', ')}]`
      : `{ ${Object.entries(v as Record<string, unknown>).map(([k, x]) => `${JSON.stringify(k)} = ${toml(x)}`).join(', ')} }`

/** Argumente für `codex exec` (Überschreibungen der Konfiguration). */
export function codexMcpArgs(servers: McpServers): string[] {
  const args: string[] = []
  for (const [name, s] of Object.entries(servers)) {
    const key = `mcp_servers.${name}`
    if (s.type === 'http') args.push('-c', `${key}.url=${toml(s.url)}`, '-c', `${key}.http_headers=${toml(s.headers)}`)
    else args.push('-c', `${key}.command=${toml(s.command)}`, '-c', `${key}.args=${toml(s.args)}`, '-c', `${key}.env=${toml(s.env)}`)
  }
  return args
}

/** Dieselben Server als `config.toml` für Codex (im eigenen CODEX_HOME des Bots, statt in der Befehlszeile). */
export function codexMcpToml(servers: McpServers): string {
  const lines: string[] = []
  for (const [name, s] of Object.entries(servers)) {
    lines.push(`[mcp_servers.${toml(name)}]`)
    if (s.type === 'http') lines.push(`url = ${toml(s.url)}`, `http_headers = ${toml(s.headers)}`)
    else lines.push(`command = ${toml(s.command)}`, `args = ${toml(s.args)}`, `env = ${toml(s.env)}`)
    lines.push('')
  }
  return lines.join('\n')
}

/** Inhalt von `.agents/mcp_config.json` im Arbeitsordner für die Antigravity CLI (sie hat keinen Schalter dafür). */
export function agyMcpConfig(servers: McpServers): string {
  const config = Object.fromEntries(
    Object.entries(servers).map(([name, s]) => [name, s.type === 'http' ? { serverUrl: s.url, headers: s.headers } : { command: s.command, args: s.args, env: s.env }]),
  )
  return JSON.stringify({ mcpServers: config }, null, 2)
}
