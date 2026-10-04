import type { Provider } from './types.js'
import { claudeProvider } from './claude.js'
import { codexProvider } from './codex.js'

export const providers: Record<string, Provider> = {
  claude: claudeProvider,
  codex: codexProvider,
}
