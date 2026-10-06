import type { Provider } from './types.js'
import { claudeProvider } from './claude.js'
import { codexProvider } from './codex.js'
import { antigravityProvider } from './antigravity.js'

export const providers: Record<string, Provider> = {
  claude: claudeProvider,
  codex: codexProvider,
  google: antigravityProvider,
}
