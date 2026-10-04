export interface Bot {
  id: string
  name: string
  role: string
  instructions: string
  provider: string
  model: string
  color: string
}
export interface Conversation {
  id: string
  kind: 'dm' | 'group'
  title: string
  pinned: boolean
  pinnedAt: number
  hidden: boolean
  unread: boolean
  running: boolean
  sectionId: string | null
  preview: string
  lastAt: number
  botIds: string[]
}
export interface Section {
  id: string
  name: string
  position: number
}
export interface Step {
  id: string
  kind: 'command' | 'edit' | 'read' | 'search' | 'web' | 'tool' | 'note' | 'send'
  title: string
  /** Bei kind 'send': Empfänger der privaten Nachricht. */
  botId?: string
  output?: string
  status: 'running' | 'done' | 'error'
}
export interface Message {
  id: string
  author: 'user' | 'bot'
  bot_id: string | null
  content: string
  /** JSON-Liste von Step, falls der Bot Werkzeuge benutzt hat. */
  steps?: string | null
  /** z. B. 'routine:Morgenbriefing' bei automatisch gesendeten Nachrichten. */
  source?: string | null
  /** JSON {text, status} einer Freigabe-Anfrage. */
  approval?: string | null
  created_at: number
}
export interface Approval {
  text: string
  status: 'pending' | 'approved' | 'rejected'
}
export const parseApproval = (m: Message): Approval | null => {
  try {
    return m.approval ? (JSON.parse(m.approval) as Approval) : null
  } catch {
    return null
  }
}
export const parseSteps = (m: Message): Step[] => {
  try {
    return m.steps ? (JSON.parse(m.steps) as Step[]) : []
  } catch {
    return []
  }
}
export interface ChatDetail {
  id: string
  title: string
  kind: 'dm' | 'group'
  bots: Bot[]
  messages: Message[]
}
export interface ProviderInfo {
  id: string
  label: string
  models: { id: string; label: string }[]
}
export type ProviderStatus = { mode: 'computer' | 'host'; providers: Record<string, { ok: boolean; detail: string }> }
export interface ComputerStatus {
  docker: boolean
  image: boolean
  container: 'running' | 'stopped' | 'missing'
  busy: boolean
  error: string
  log: string[]
}
export type Activity = Step & { at: number }
export type Schedule = { type: 'interval'; minutes: number } | { type: 'daily'; time: string; days: number[] }
export interface Routine {
  id: string
  botId: string
  name: string
  prompt: string
  schedule: Schedule
  scheduleText: string
  enabled: boolean
  nextRunAt: number | null
  lastRunAt: number | null
  lastStatus: string
}
/** Eine private Nachricht zwischen zwei Bots. */
export interface BotThreadMessage {
  id: string
  from: string
  to: string
  content: string
  priority: boolean
  created_at: number
}
export interface WorkspaceFile {
  path: string
  size: number
  modified: number
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`/api${path}`, {
    ...init,
    headers: init?.body ? { 'Content-Type': 'application/json' } : undefined,
  })
  const data = await res.json().catch(() => ({}))
  if (!res.ok) throw new Error(data.error || `Fehler ${res.status}`)
  return data as T
}

const json = (method: string, body: unknown): RequestInit => ({ method, body: JSON.stringify(body) })

export interface ChatPatch {
  title?: string
  pinned?: boolean
  hidden?: boolean
  unread?: boolean
  sectionId?: string | null
}

export const api = {
  providers: () => request<ProviderInfo[]>('/providers'),
  providerStatus: () => request<ProviderStatus>('/providers/status'),
  bots: () => request<Bot[]>('/bots'),
  createBot: (b: Partial<Bot>) => request<Bot & { chatId: string }>('/bots', json('POST', b)),
  updateBot: (id: string, b: Partial<Bot>) => request<Bot>(`/bots/${id}`, json('PATCH', b)),
  deleteBot: (id: string) => request<unknown>(`/bots/${id}`, { method: 'DELETE' }),
  memory: (id: string) => request<{ content: string }>(`/bots/${id}/memory`),
  saveMemory: (id: string, content: string) => request<unknown>(`/bots/${id}/memory`, json('PUT', { content })),
  activity: (id: string) => request<Activity[]>(`/bots/${id}/activity`),
  computer: () => request<ComputerStatus>('/computer'),
  setupComputer: (rebuild = false) => request<unknown>('/computer/setup', json('POST', { rebuild })),
  restartComputer: () => request<unknown>('/computer/restart', { method: 'POST' }),
  screen: (botId: string) => request<{ slot: number; password: string }>(`/bots/${botId}/screen`, { method: 'POST' }),
  botThread: (a: string, b: string) => request<BotThreadMessage[]>(`/bots/${a}/with/${b}`),
  sharedFiles: () => request<WorkspaceFile[]>('/shared/files'),
  settings: () => request<{ userName: string }>('/settings'),
  saveSettings: (s: { userName: string }) => request<{ userName: string }>('/settings', json('PUT', s)),
  logout: () => request<unknown>('/logout', { method: 'POST' }),
  files: (id: string) => request<WorkspaceFile[]>(`/bots/${id}/files`),
  sections: () => request<Section[]>('/sections'),
  createSection: (name: string) => request<Section>('/sections', json('POST', { name })),
  deleteSection: (id: string) => request<unknown>(`/sections/${id}`, { method: 'DELETE' }),
  conversations: () => request<Conversation[]>('/conversations'),
  createGroup: (botIds: string[], title?: string) => request<{ id: string }>('/chats', json('POST', { botIds, title })),
  patchChat: (id: string, patch: ChatPatch) => request<unknown>(`/chats/${id}`, json('PATCH', patch)),
  deleteChat: (id: string) => request<unknown>(`/chats/${id}`, { method: 'DELETE' }),
  chat: (id: string) => request<ChatDetail>(`/chats/${id}`),
  send: (chatId: string, content: string) => request<unknown>(`/chats/${chatId}/messages`, json('POST', { content })),
  stop: (chatId: string) => request<unknown>(`/chats/${chatId}/stop`, { method: 'POST' }),
  decide: (chatId: string, messageId: string, decision: 'approve' | 'reject') =>
    request<unknown>(`/chats/${chatId}/approvals/${messageId}`, json('POST', { decision })),
  routines: (botId: string) => request<Routine[]>(`/bots/${botId}/routines`),
  createRoutine: (botId: string, r: { name: string; prompt: string; schedule: Schedule }) => request<Routine>(`/bots/${botId}/routines`, json('POST', r)),
  updateRoutine: (id: string, r: Partial<{ name: string; prompt: string; schedule: Schedule; enabled: boolean }>) => request<Routine>(`/routines/${id}`, json('PATCH', r)),
  deleteRoutine: (id: string) => request<unknown>(`/routines/${id}`, { method: 'DELETE' }),
  runRoutine: (id: string) => request<unknown>(`/routines/${id}/run`, { method: 'POST' }),
}

export type StreamEvent =
  | { type: 'snapshot'; running: boolean; speaker: { botId: string; text: string; steps: Step[] } | null }
  | { type: 'start' }
  | { type: 'turn_start'; botId: string }
  | { type: 'delta'; botId: string; text: string }
  | { type: 'segment_reset'; botId: string }
  | { type: 'step'; botId: string; step: Step }
  | { type: 'turn_done'; botId: string; remembered: number; approval: string | null }
  | { type: 'done'; truncated: boolean; pending: string[] }
  | { type: 'error'; message: string }

const STREAM_EVENTS = ['snapshot', 'start', 'turn_start', 'delta', 'segment_reset', 'step', 'turn_done', 'done', 'error'] as const

/** Verbindet sich mit dem Live-Stream eines Chats (Antworten laufen auf dem Server, auch ohne offenen Browser). */
export function watchChat(chatId: string, onEvent: (e: StreamEvent) => void): () => void {
  const source = new EventSource(`/api/chats/${chatId}/stream`)
  for (const type of STREAM_EVENTS) {
    source.addEventListener(type, (ev) => onEvent({ type, ...JSON.parse((ev as MessageEvent).data) }))
  }
  return () => source.close()
}

export interface Notice {
  title: string
  body: string
  chatId: string
  botId?: string
  approvalMessageId?: string
}

/** Globale Ereignisse: Seitenleiste neu laden, Benachrichtigungen anzeigen. */
export function watchEvents(handlers: { onChanged: () => void; onNotify: (n: Notice) => void }): () => void {
  const source = new EventSource('/api/events')
  source.addEventListener('changed', handlers.onChanged)
  source.addEventListener('notify', (ev) => handlers.onNotify(JSON.parse((ev as MessageEvent).data)))
  return () => source.close()
}
