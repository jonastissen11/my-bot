import type { Executor } from './types.js'

export interface McpServer {
  command: string
  args: string[]
  env: Record<string, string>
}

/**
 * Playwright-MCP, das den dauerhaften Browser auf dem eigenen Bildschirm des Bots steuert (siehe mybot-screen.sh).
 * Du siehst ihn live im Computer-Reiter und kannst ihn übernehmen; Profil und Anmeldungen bleiben zwischen den Aufträgen erhalten.
 */
export function browserServer(exec: Executor): McpServer | null {
  if (!exec.display || !exec.screenSlot) return null
  return {
    command: 'playwright-mcp',
    args: ['--cdp-endpoint', `http://127.0.0.1:${9222 + exec.screenSlot}`],
    env: { DISPLAY: exec.display },
  }
}

/** Argumente für `claude`, die den Browser als MCP-Server einbinden. */
export function claudeMcpArgs(exec: Executor): string[] {
  const server = browserServer(exec)
  return server ? ['--mcp-config', JSON.stringify({ mcpServers: { browser: server } })] : []
}

/** Argumente für `codex exec` (TOML-Überschreibungen), die den Browser als MCP-Server einbinden. */
export function codexMcpArgs(exec: Executor): string[] {
  const server = browserServer(exec)
  if (!server) return []
  const env = Object.entries(server.env).map(([k, v]) => `${k}=${JSON.stringify(v)}`).join(', ')
  return [
    '-c', `mcp_servers.browser.command=${JSON.stringify(server.command)}`,
    '-c', `mcp_servers.browser.args=${JSON.stringify(server.args)}`,
    '-c', `mcp_servers.browser.env={ ${env} }`,
  ]
}
