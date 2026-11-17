export interface Bot {
  id: string
  name: string
  role: string
  instructions: string
  provider: string
  model: string
  color: string
  shape: string
  /** Stand des eigenen Profilbilds; leer = Figur */
  avatar?: string
  /** Der Hauptbot (Stern) */
  primary?: boolean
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
/** Link-Vorschau (GET /api/link-preview); ohne Titel gibt es keine Karte */
export interface LinkPreview {
  url: string
  title: string
  description: string
  image: string | null
  site: string
}

/** Was auf deine Antwort wartet; reply = Rückfrage im normalen Text (z. B. aus einer Routine) */
export interface TodayWaiting {
  kind: 'approval' | 'question' | 'login' | 'reply'
  messageId: string
  chatId: string
  botId: string | null
  text: string
  at: number
  /** Ganze Nachricht des Bots (gekürzt) */
  content: string
  routine?: string
  /** Karte als JSON wie in der Nachricht (approval, question oder login) */
  card?: string
}

/** Startseite „Heute“ (GET /api/today) */
/** Offenes Ticket aus Notion (Seite „Aufgaben“) */
export interface NotionTask {
  id: string
  number: string
  title: string
  status: string
  priority: string
  area: string
  owner: string
  due: string
  next: string
  url: string
  updated: string
}

export interface NotionTasks {
  configured: boolean
  connected: boolean
  name: string
  link: string
  tasks: NotionTask[]
  error?: string
}

export interface Today {
  /** Hinweise von My Bot selbst (Backup, Platte, Gedächtnis) */
  notices?: { id: string; text: string; action?: { kind: 'cleanup'; label: string; botId: string } | { kind: 'settings'; label: string } }[]
  waiting: TodayWaiting[]
  routines: { id: string; botId: string; name: string; next: number | null; last: number | null; status: string }[]
  pages: { id: string; title: string; botId: string | null; updatedAt: number; updatedBy: string }[]
  files: { messageId: string; chatId: string; botId: string | null; file: Attachment; at: number }[]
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
  /** Zeile im Chat für eine Aktion des Bots, z. B. „Routine erstellt ⟳ Name“ (routine: Name öffnet die Routine). */
  line?: { text: string; name?: string; routine?: boolean }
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
  /** JSON-Liste angehängter Dateien (siehe Attachment). */
  attachments?: string | null
  /** JSON-Rückfrage mit Antwortknöpfen (siehe Question). */
  question?: string | null
  /** JSON-Liste deiner Emoji-Reaktionen. */
  reactions?: string | null
  /** Nachricht, auf die du antwortest. */
  reply_to?: string | null
  login?: string | null
  skill?: string | null
  page?: string | null
  /** JSON {scheduledAt, reason}: die Routine lief später als geplant */
  late?: string | null
  created_at: number
}
/** Rückfrage eines Bots mit Antwortknöpfen. */
export interface Question {
  text: string
  options: string[]
  multiple: boolean
  custom: boolean
  hint?: string
  status: 'open' | 'answered' | 'dismissed'
  answers?: string[]
}
/**
 * „[nichts]“: Der Bot hatte nichts zu melden (z. B. Routine ohne Neuigkeiten). Solche Antworten zeigt die App nicht an
 * (gleiche Regel wie server/src/nothing.ts).
 */
export const isNothingReply = (m: Message): boolean =>
  m.author === 'bot' &&
  !m.attachments && !m.approval && !m.question && !m.login && !m.page && !m.skill &&
  (/^\s*\[?\s*nichts\s*\]?\s*[.!]?\s*$/i.test(m.content) || /^\s*\[\s*nichts\s*\]|\[\s*nichts\s*\][\s.!]*$/i.test(m.content))

export const parseQuestion = (m: Message): Question | null => {
  try {
    return m.question ? (JSON.parse(m.question) as Question) : null
  } catch {
    return null
  }
}
/** Treffer der globalen Suche (Chats und Aktionen sucht die Oberfläche selbst). */
export interface SearchResults {
  messages: { id: string; chatId: string; chatTitle: string; author: 'user' | 'bot'; botId: string | null; text: string; createdAt: number }[]
  files: { id: string; name: string; size: number; mime: string; messageId: string; chatId: string; chatTitle: string; fromBot: boolean; createdAt: number }[]
  routines: { id: string; name: string; botId: string; botName: string; scheduleText: string; enabled: boolean }[]
  skills: { id: string; name: string; slug: string; description: string }[]
}

/** Privater Skill: Rezept für eine wiederkehrende Aufgabe, im Chat mit /slug aufrufbar. */
export interface Skill {
  id: string
  slug: string
  name: string
  description: string
  instructions: string
  created_by: string | null
  created_at: number
  updated_at: number
  /** Gehört zu dieser App; nicht bearbeitbar. */
  app?: string
}
/** Link auf einen Skill, den ein Bot gespeichert hat. */
export interface SkillLink {
  id: string
  name: string
  slug: string
  created: boolean
}
export function parseLateInfo(m: Message): Late | null {
  try {
    const v = JSON.parse(m.late || 'null')
    return v && typeof v.scheduledAt === 'number' ? (v as Late) : null
  } catch {
    return null
  }
}
export const parseSkillLink = (m: Message): SkillLink | null => {
  try {
    return m.skill ? (JSON.parse(m.skill) as SkillLink) : null
  } catch {
    return null
  }
}

/** Seite (Bericht, Memo, Dashboard), die ein Bot gebaut hat. */
export interface PageMeta {
  id: string
  bot_id: string | null
  title: string
  created_at: number
  updated_at: number
  updated_by: string
  size: number
}
export interface Page extends Omit<PageMeta, 'size'> {
  content: string
}
export interface PageLink {
  id: string
  title: string
  created: boolean
}
export const parsePageLink = (m: Message): PageLink | null => {
  try {
    return m.page ? (JSON.parse(m.page) as PageLink) : null
  } catch {
    return null
  }
}

/** Bitte eines Bots, sich in seinem Browser anzumelden (sicheres Formular). */
export interface LoginRequest {
  service: string
  host: string
  icon?: string
  status: 'open' | 'done' | 'dismissed'
  /** 'screen': kurz den Bildschirm übernehmen (z. B. „Mit Google anmelden“) statt Formular. */
  mode?: 'form' | 'screen'
  /** Von My Bot mit diesem Login aus dem Tresor eingetragen */
  vault?: string
}
/** Eintrag im Tresor (Einstellungen); Passwörter kommen nie zur Oberfläche. */
export type VaultEntry =
  | { id: string; kind: 'login'; title: string; host: string; username: string; hint: string; auto: boolean; hasPassword: boolean; updated_at: number }
  | { id: string; kind: 'data'; title: string; text: string; hint: string; updated_at: number }
export interface LoginField {
  id: string
  label: string
  type: 'password' | 'email' | 'tel' | 'text'
  required: boolean
  autocomplete?: string
}
export const parseLogin = (m: Message): LoginRequest | null => {
  try {
    return m.login ? (JSON.parse(m.login) as LoginRequest) : null
  } catch {
    return null
  }
}
export const parseReactions = (m: Message): string[] => {
  try {
    return m.reactions ? (JSON.parse(m.reactions) as string[]) : []
  } catch {
    return []
  }
}
/** Schnelle Reaktionen (erste sechs) und weitere. */
export const REACTIONS = ['👍', '👎', '❤️', '😂', '🎉', '😮', '🙏', '🔥', '✅', '👀']
export interface Approval {
  text: string
  status: 'pending' | 'approved' | 'rejected'
  /** Was My Bot nach der Freigabe selbst erledigt hat (z. B. „Mail an … ist gesendet.“) */
  result?: string
  /** Ohne Nachfrage erlaubt, weil diese Freigabe-Regel passte (Einstellungen → Freigabe-Regeln) */
  rule?: string
  /** Vorschlag nach einer Freigabe: „Soll ich das künftig immer dürfen?“ mit dieser Regel */
  suggest?: string
  /** Vorschlag angenommen: diese Regel steht jetzt in den Freigabe-Regeln */
  ruleSaved?: string
}
export const parseApproval = (m: Message): Approval | null => {
  try {
    return m.approval ? (JSON.parse(m.approval) as Approval) : null
  } catch {
    return null
  }
}
/** Eine Datei, die zu einer Nachricht gehört. */
export interface Attachment {
  id: string
  name: string
  saved: string
  size: number
  mime: string
}
export const parseAttachments = (m: Message): Attachment[] => {
  try {
    return m.attachments ? (JSON.parse(m.attachments) as Attachment[]) : []
  } catch {
    return []
  }
}
export const isImageMime = (mime: string) => mime.startsWith('image/') && mime !== 'image/svg+xml'
export const formatBytes = (n: number) => (n < 1024 ? `${n} B` : n < 1024 ** 2 ? `${Math.round(n / 1024)} KB` : `${(n / 1024 ** 2).toFixed(1)} MB`)
export const fileUrl = (id: string) => `/api/uploads/${id}`
export const botFileUrl = (botId: string, path: string) => `/api/bots/${botId}/file?path=${encodeURIComponent(path)}`
export const sharedFileUrl = (path: string) => `/api/shared/file?path=${encodeURIComponent(path)}`

/** Was die Dateivorschau zeigen kann; alles andere gibt es nur zum Herunterladen. */
export type PreviewKind = 'image' | 'pdf' | 'markdown' | 'table' | 'text' | 'none'
const TEXT_EXT = /\.(txt|csv|tsv|json|jsonl|log|ya?ml|toml|ini|xml|html?|svg|css|js|mjs|ts|tsx|jsx|py|sh|sql|rb|go|rs|java|c|h|cpp|ics|vcf|env)$/i
export function previewKind(name: string, mime = ''): PreviewKind {
  if (isImageMime(mime) || /\.(png|jpe?g|gif|webp)$/i.test(name)) return 'image'
  if (mime === 'application/pdf' || /\.pdf$/i.test(name)) return 'pdf'
  if (/\.(md|markdown)$/i.test(name)) return 'markdown'
  if (/\.(csv|tsv)$/i.test(name)) return 'table'
  if (mime.startsWith('text/') || TEXT_EXT.test(name) || !/\.[^./]+$/.test(name)) return 'text'
  return 'none'
}

/** Eine Datei, die ein Bot im Chat gezeigt hat (Bibliothek). */
export interface LibraryFile extends Attachment {
  messageId: string
  chatId: string
  botId: string | null
  created_at: number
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
  /** Es gibt ältere Nachrichten (werden beim Hochscrollen nachgeladen). */
  hasMore?: boolean
  /** Zitierte Nachrichten, die weiter oben stehen. */
  quoted?: Message[]
  unread?: number
  /** Zuletzt gelesen (für den „NEU“-Trenner) */
  read_at?: number
}
export interface ProviderInfo {
  id: string
  label: string
  models: { id: string; label: string }[]
}
/** Eine App (z. B. Notion), die My Bot verbindet und den Bots mitgibt. */
export interface AppInfo {
  id: string
  label: string
  description: string
  category: 'produktivitaet' | 'projekte' | 'entwicklung' | 'design' | 'finanzen' | 'google'
  featured?: boolean
  /** Grund, warum die App noch nicht geht (z. B. Google-Apps) */
  soon?: string
  /** Lässt sie sich verbinden? „unknown“: der Server konnte es noch nicht prüfen, versuchen geht trotzdem. */
  available: 'yes' | 'no' | 'unknown'
  connected: boolean
  connectedAt: number | null
  error: string
  botIds: string[]
  /** Skills, die die App mitbringt. */
  skills: { slug: string; name: string; description: string }[]
}
/** Ein Werkzeug einer App mit seinem Schalter. */
export interface AppTool {
  name: string
  title: string
  description: string
  readOnly: boolean
  enabled: boolean
}
export type ProviderStatus = { mode: 'computer' | 'host'; providers: Record<string, { ok: boolean; detail: string }> }
export interface ComputerStatus {
  docker: boolean
  image: boolean
  outdated: boolean
  container: 'running' | 'stopped' | 'missing'
  busy: boolean
  error: string
  log: string[]
}
/** Updates der KI-Programme im Arbeitsrechner (siehe server/src/updates.ts). */
export interface UsageWindow {
  id: string
  label: string
  /** Wie voll, 0 bis 100 */
  used: number
  /** Zurücksetzen (ms) */
  resetsAt: number
}
export interface ProviderUsage {
  at: number
  windows: UsageWindow[]
  blocked: boolean
  /** Höchster Füllstand der Fenster */
  highest: number
}
export interface UpdateStatus {
  packages: { npm: string; label: string; installed: string | null; latest: string | null }[]
  last: { at: number; changes: { label: string; from: string | null; to: string }[]; newModels: string[]; error?: string } | null
  running: boolean
}
export interface Settings {
  userName: string
  /** Hauptbot (Stern), null = keiner */
  primaryBotId: string | null
  /** Wie oft der Hauptbot mitdenkt (Rundgang), in Minuten; 0 = aus */
  proactiveMinutes: number
  /** Akzentfarbe der Oberfläche (#rrggbb), leer = Standard */
  accentColor: string
  /** Eigene Zeitzone für Routinen und Uhrzeit der Bots, leer = die des Servers */
  timeZone: string
  /** Zeitzone des Servers (für „Automatisch“) */
  systemTimeZone: string
  /** Freigabe-Regeln in eigenen Worten, eine pro Zeile */
  approvalRules: string
  /** Größe des Hauptbots oben in der Mitte, in Pixeln (44–120) */
  topBotSize: number
}
export type Schedule =
  | { type: 'interval'; minutes: number }
  | { type: 'daily'; time: string; days: number[] }
  | { type: 'once'; at: string }
  | { type: 'mail'; query: string }
  | { type: 'calendar'; minutesBefore: number }
  | { type: 'webhook' }
export interface Routine {
  id: string
  botId: string
  name: string
  prompt: string
  schedule: Schedule
  scheduleText: string
  /** Läuft bei Ereignissen (Mail, Termin, Link) statt nach Uhr. */
  event: boolean
  webhookUrl: string | null
  enabled: boolean
  nextRunAt: number | null
  lastRunAt: number | null
  lastStatus: string
  /** Der letzte Lauf kam später als geplant */
  lastLate: Late | null
  /** Fällig, wartet aber, bis der Bot frei ist */
  waiting: boolean
}
/** Eine Routine, die später als geplant lief: der Bot war beschäftigt, oder My Bot war nicht erreichbar. */
export interface Late {
  scheduledAt: number
  reason: 'busy' | 'offline'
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
  apps: () => request<AppInfo[]>('/apps'),
  appIconUrl: (id: string) => `/api/apps/${encodeURIComponent(id)}/icon`,
  appTools: (id: string) => request<AppTool[]>(`/apps/${id}/tools`),
  setAppTools: (id: string, disabled: string[]) => request<unknown>(`/apps/${id}/tools`, json('PUT', { disabled })),
  connectApp: (id: string) => request<{ url: string }>(`/apps/${id}/connect`, { method: 'POST' }),
  disconnectApp: (id: string) => request<unknown>(`/apps/${id}`, { method: 'DELETE' }),
  setAppBots: (id: string, botIds: string[]) => request<unknown>(`/apps/${id}/bots`, json('PUT', { botIds })),
  bots: () => request<Bot[]>('/bots'),
  createBot: (b: Partial<Bot>) => request<Bot & { chatId: string }>('/bots', json('POST', b)),
  updateBot: (id: string, b: Partial<Bot>) => request<Bot>(`/bots/${id}`, json('PATCH', b)),
  uploadAvatar: async (id: string, image: Blob): Promise<Bot> => {
    const res = await fetch(`/api/bots/${id}/avatar`, { method: 'PUT', headers: { 'Content-Type': 'application/octet-stream' }, body: image })
    const data = await res.json().catch(() => ({}))
    if (!res.ok) throw new Error(data.error || `Fehler ${res.status}`)
    return data as Bot
  },
  removeAvatar: (id: string) => request<Bot>(`/bots/${id}/avatar`, { method: 'DELETE' }),
  startOnboarding: (id: string) => request<unknown>(`/bots/${id}/onboarding`, { method: 'POST' }),
  deleteBot: (id: string) => request<unknown>(`/bots/${id}`, { method: 'DELETE' }),
  memory: (id: string) => request<{ content: string }>(`/bots/${id}/memory`),
  saveMemory: (id: string, content: string) => request<unknown>(`/bots/${id}/memory`, json('PUT', { content })),
  userMemory: () => request<{ content: string }>('/memory'),
  saveUserMemory: (content: string) => request<unknown>('/memory', json('PUT', { content })),
  computer: () => request<ComputerStatus>('/computer'),
  setupComputer: (rebuild = false) => request<unknown>('/computer/setup', json('POST', { rebuild })),
  restartComputer: () => request<unknown>('/computer/restart', { method: 'POST' }),
  resetComputer: (update = false) => request<unknown>('/computer/reset', json('POST', { update })),
  screen: (botId: string) => request<{ slot: number; password: string }>(`/bots/${botId}/screen`, { method: 'POST' }),
  botThread: (a: string, b: string) => request<BotThreadMessage[]>(`/bots/${a}/with/${b}`),
  sharedFiles: () => request<WorkspaceFile[]>('/shared/files'),
  library: (by: { bot: string } | { chat: string }) =>
    request<LibraryFile[]>(`/library?${'bot' in by ? `bot=${encodeURIComponent(by.bot)}` : `chat=${encodeURIComponent(by.chat)}`}`),
  settings: () => request<Settings>('/settings'),
  saveSettings: (s: Partial<Settings>) => request<Settings>('/settings', json('PUT', s)),
  demo: (botId: string) => request<{ demo: { startedAt: number; steps: number } | null }>(`/bots/${botId}/demo`),
  startDemo: (botId: string) => request<{ startedAt: number }>(`/bots/${botId}/demo/start`, { method: 'POST' }),
  stopDemo: (botId: string, cancel = false) => request<unknown>(`/bots/${botId}/demo/stop`, json('POST', { cancel })),
  search: (q: string) => request<SearchResults>(`/search?q=${encodeURIComponent(q)}`),
  skills: () => request<Skill[]>('/skills'),
  createSkill: (s: Pick<Skill, 'name' | 'description' | 'instructions'>) => request<Skill>('/skills', json('POST', s)),
  updateSkill: (id: string, s: Partial<Pick<Skill, 'name' | 'description' | 'instructions'>>) => request<Skill>(`/skills/${id}`, json('PATCH', s)),
  deleteSkill: (id: string) => request<unknown>(`/skills/${id}`, { method: 'DELETE' }),
  usage: () => request<Record<string, ProviderUsage | null>>('/usage'),
  updates: () => request<UpdateStatus>('/updates'),
  runUpdates: () => request<{ started: boolean }>('/updates/run', { method: 'POST' }),
  runProactive: () => request<{ started: boolean }>('/proactive/run', { method: 'POST' }),
  logout: async () => {
    // Den offline gemerkten Stand (Chats, Nachrichten) beim Abmelden vom Gerät löschen
    await caches?.delete('mybot-data-v1').catch(() => false)
    localStorage.removeItem('mybot-outbox')
    return request<unknown>('/logout', { method: 'POST' })
  },
  pushKey: () => request<{ key: string }>('/push/key'),
  pushStatus: (endpoint: string) => request<{ subscribed: boolean }>(`/push/status?endpoint=${encodeURIComponent(endpoint)}`),
  pushSubscribe: (subscription: unknown) => request<unknown>('/push/subscribe', json('POST', { subscription })),
  pushUnsubscribe: (endpoint: string) => request<unknown>('/push/unsubscribe', json('POST', { endpoint })),
  pair: () => request<{ code: string; expiresAt: number }>('/pair', { method: 'POST' }),
  files: (id: string) => request<WorkspaceFile[]>(`/bots/${id}/files`),
  sections: () => request<Section[]>('/sections'),
  createSection: (name: string) => request<Section>('/sections', json('POST', { name })),
  renameSection: (id: string, name: string) => request<unknown>(`/sections/${id}`, json('PATCH', { name })),
  moveSection: (id: string, move: 'up' | 'down') => request<unknown>(`/sections/${id}`, json('PATCH', { move })),
  deleteSection: (id: string) => request<unknown>(`/sections/${id}`, { method: 'DELETE' }),
  conversations: () => request<Conversation[]>('/conversations'),
  createGroup: (botIds: string[], title?: string) => request<{ id: string }>('/chats', json('POST', { botIds, title })),
  patchChat: (id: string, patch: ChatPatch) => request<unknown>(`/chats/${id}`, json('PATCH', patch)),
  deleteChat: (id: string) => request<unknown>(`/chats/${id}`, { method: 'DELETE' }),
  addGroupBot: (chatId: string, botId: string) => request<unknown>(`/chats/${chatId}/bots`, json('POST', { botId })),
  removeGroupBot: (chatId: string, botId: string) => request<unknown>(`/chats/${chatId}/bots/${botId}`, { method: 'DELETE' }),
  replaceGroupBot: (chatId: string, botId: string, newBotId: string) => request<unknown>(`/chats/${chatId}/bots/${botId}`, json('PUT', { botId: newBotId })),
  linkPreview: (url: string) => request<LinkPreview>(`/link-preview?url=${encodeURIComponent(url)}`),
  today: (start: number, end: number) => request<Today>(`/today?start=${start}&end=${end}`),
  /** Rückfrage unter Aufgaben als erledigt weglegen */
  taskDone: (messageId: string) => request<unknown>('/today/done', json('POST', { messageId })),
  notionTasks: (fresh = false) => request<NotionTasks>(`/notion/tasks${fresh ? '?fresh=1' : ''}`),
  setNotionTasks: (link: string) => request<NotionTasks>('/notion/tasks', json('PUT', { link })),
  /** Die letzten `limit` Nachrichten; mit `from` reicht der Ausschnitt bis zu dieser Nachricht zurück. */
  chat: (id: string, opts: { limit?: number; from?: string } = {}) => {
    const q = new URLSearchParams()
    if (opts.limit) q.set('limit', String(opts.limit))
    if (opts.from) q.set('from', opts.from)
    return request<ChatDetail>(`/chats/${id}${q.size ? `?${q}` : ''}`)
  },
  /** voice: kommt aus einem Sprachanruf, der Bot antwortet dann kurz und zum Vorlesen. */
  send: (chatId: string, content: string, attachments: string[] = [], replyTo?: string, voice?: boolean) =>
    request<unknown>(`/chats/${chatId}/messages`, json('POST', { content, attachments, replyTo, voice })),
  answer: (chatId: string, messageId: string, body: { answers?: string[]; custom?: string; dismiss?: boolean }) =>
    request<Question>(`/chats/${chatId}/questions/${messageId}`, json('POST', body)),
  loginForm: (messageId: string) => request<{ host: string; fields: LoginField[]; icon?: string; vault?: { id: string; title: string; username: string }[] }>(`/messages/${messageId}/login`),
  pages: (botId?: string) => request<PageMeta[]>(`/pages${botId ? `?bot=${encodeURIComponent(botId)}` : ''}`),
  page: (id: string) => request<Page>(`/pages/${id}`),
  savePage: (id: string, patch: { title?: string; content?: string }) => request<Page>(`/pages/${id}`, json('PATCH', patch)),
  deletePage: (id: string) => request<unknown>(`/pages/${id}`, { method: 'DELETE' }),
  vault: () => request<VaultEntry[]>('/vault'),
  saveVault: (entry: Record<string, unknown>, id?: string) => request<VaultEntry>(id ? `/vault/${id}` : '/vault', json(id ? 'PUT' : 'POST', entry)),
  deleteVault: (id: string) => request<unknown>(`/vault/${id}`, { method: 'DELETE' }),
  importVault: (csv: string) => request<{ added: number; updated: number; skipped: number }>('/vault/import', json('POST', { csv })),
  login: (messageId: string, body: { host: string; values: Record<string, string> } | { host: string; vaultId: string } | { dismiss: true } | { done: true }) =>
    request<{ status: string }>(`/messages/${messageId}/login`, json('POST', body)),
  react: (messageId: string, emoji: string) => request<{ reactions: string[] }>(`/messages/${messageId}/reactions`, json('POST', { emoji })),
  /** Lädt eine Datei hoch (rohe Bytes, der Name steht in der Adresse). */
  /** Schickt eine Aufnahme (WAV) zur Spracherkennung im Arbeitsrechner und liefert den erkannten Text. `prompt`: Vorwort (Namen, Text davor). */
  dictate: async (wav: Blob, prompt = ''): Promise<string> => {
    // Das Vorwort steht im Kopf statt in der Adresse, damit es nicht im Server-Log landet (kodiert, Köpfe vertragen nur ASCII)
    const headers = { 'Content-Type': 'audio/wav', ...(prompt ? { 'X-Dictation-Prompt': encodeURIComponent(prompt) } : {}) }
    const res = await fetch('/api/dictation', { method: 'POST', headers, body: wav })
    const data = await res.json().catch(() => ({}))
    if (!res.ok) throw new Error(data.error || `Fehler ${res.status}`)
    return (data as { text: string }).text
  },
  upload: async (file: File): Promise<Attachment> => {
    const res = await fetch(`/api/uploads?name=${encodeURIComponent(file.name || 'datei')}&type=${encodeURIComponent(file.type || '')}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/octet-stream' },
      body: file,
    })
    const data = await res.json().catch(() => ({}))
    if (!res.ok) throw new Error(data.error || `Fehler ${res.status}`)
    return data as Attachment
  },
  deleteUpload: (id: string) => request<unknown>(`/uploads/${id}`, { method: 'DELETE' }),
  deleteMessage: (id: string) => request<unknown>(`/messages/${id}`, { method: 'DELETE' }),
  retry: (chatId: string, messageId: string) => request<unknown>(`/chats/${chatId}/retry`, json('POST', { messageId })),
  editMessage: (chatId: string, messageId: string, content: string) => request<unknown>(`/chats/${chatId}/edit`, json('POST', { messageId, content })),
  ruleSuggestion: (messageId: string, accept: boolean) => request<unknown>(`/messages/${messageId}/rule`, json('POST', { accept })),
  stop: (chatId: string) => request<unknown>(`/chats/${chatId}/stop`, { method: 'POST' }),
  decide: (chatId: string, messageId: string, decision: 'approve' | 'reject') =>
    request<unknown>(`/chats/${chatId}/approvals/${messageId}`, json('POST', { decision })),
  routines: (botId: string) => request<Routine[]>(`/bots/${botId}/routines`),
  createRoutine: (botId: string, r: { name: string; prompt: string; schedule: Schedule }) => request<Routine>(`/bots/${botId}/routines`, json('POST', r)),
  updateRoutine: (id: string, r: Partial<{ name: string; prompt: string; schedule: Schedule; enabled: boolean }>) => request<Routine>(`/routines/${id}`, json('PATCH', r)),
  deleteRoutine: (id: string) => request<unknown>(`/routines/${id}`, { method: 'DELETE' }),
  runRoutine: (id: string) => request<unknown>(`/routines/${id}/run`, { method: 'POST' }),
  allRoutines: () => request<Routine[]>('/routines'),
  /** Link für den iPhone-Kurzbefehl „An My Bot senden“ (mit Schlüssel) */
  shareLink: () => request<{ url: string }>('/share-link'),
  /** Eigene Mail-Adresse des Bots (Gmail-Zusatzadresse); address null = Gmail nicht verbunden */
  mailAddress: (botId: string) => request<{ address: string | null; routineId?: string | null }>(`/bots/${botId}/mail-address`),
  mailRoutine: (botId: string) => request<Routine>(`/bots/${botId}/mail-address/routine`, { method: 'POST' }),
  /** Angemeldete Geräte (eigene Sitzung pro Gerät) */
  sessions: () => request<{ id: string; name: string; created_at: number; last_seen: number; current: boolean }[]>('/sessions'),
  removeSession: (id: string) => request<unknown>(`/sessions/${id}`, { method: 'DELETE' }),
  renameSession: (id: string, name: string) => request<unknown>(`/sessions/${id}`, json('PATCH', { name })),
  logoutOthers: () => request<{ removed: number }>('/sessions/others/logout', { method: 'POST' }),
  computerLimits: () => request<{ memoryGb: number; cpus: number; host: { memoryGb: number; cpus: number } }>('/computer/limits'),
  setComputerLimits: (body: { memoryGb: number; cpus: number }) =>
    request<{ memoryGb: number; cpus: number; host: { memoryGb: number; cpus: number } }>('/computer/limits', json('PUT', body)),
  /** Platz pro Bot, Uploads, Datenbank, freie Platte; neu = nicht aus dem Zwischenspeicher */
  storage: (neu = false) =>
    request<{ bots: { id: string; name: string; bytes: number }[]; uploads: number; shared: number; database: number; disk: { total: number; free: number } | null; at: number }>(`/storage${neu ? '?neu=1' : ''}`),
  /** Rechner, die gerade als Arbeitsrechner verbunden sind (Windows-/Mac-App) */
  devices: () => request<{ id: string; name: string; platform: string; folders: string[] }[]>('/devices'),
  /** Du arbeitest gerade am Computer: Das Handy piepst dann erst später */
  activity: () => request<unknown>('/activity', { method: 'POST' }),
}

/** Ganzer Chat als Markdown-Datei (zum Herunterladen). */
export const exportUrl = (chatId: string) => `/api/chats/${chatId}/export`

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
  let source: EventSource | null = null
  const open = () => {
    source = new EventSource(`/api/chats/${chatId}/stream`)
    for (const type of STREAM_EVENTS) {
      source.addEventListener(type, (ev) => {
        // Das eingebaute „error“ der Verbindung (Abbruch, Server-Neustart) hat keine Daten; nur Fehler des Servers zeigen
        const data = (ev as MessageEvent).data
        if (typeof data === 'string') onEvent({ type, ...JSON.parse(data) })
      })
    }
  }
  open()
  // Wie bei watchEvents: Am Handy zählt ein offener Chat im Hintergrund nicht als „angesehen“, sonst schickt der Server
  // keinen Push und setzt keinen Ungelesen-Punkt. Beim Zurückkommen neu verbinden; der Stand kommt dann neu (snapshot).
  const touch = window.matchMedia('(pointer: coarse)').matches
  const onHide = () => {
    source?.close()
    source = null
  }
  const onVisibility = () => {
    if (document.hidden) onHide()
    else if (!source) open()
  }
  if (touch) {
    document.addEventListener('visibilitychange', onVisibility)
    window.addEventListener('pagehide', onHide)
  }
  return () => {
    document.removeEventListener('visibilitychange', onVisibility)
    window.removeEventListener('pagehide', onHide)
    source?.close()
  }
}

export interface Notice {
  title: string
  body: string
  chatId: string
  botId?: string
  approvalMessageId?: string
}

/** Wurde über eine Freigabe schon entschieden (z. B. woanders)? Das ist kein Fehler, nur ein veralteter Knopf. */
export const isAlreadyDecided = (e: unknown) => /schon entschieden/.test((e as Error)?.message ?? '')

/** Push-Adresse dieses Geräts, falls es angemeldet ist (ohne Service Worker gibt es keine). */
export async function pushEndpoint(): Promise<string | undefined> {
  if (!('serviceWorker' in navigator) || !('PushManager' in window)) return undefined
  try {
    const reg = await navigator.serviceWorker.getRegistration()
    return (await reg?.pushManager.getSubscription())?.endpoint
  } catch {
    return undefined
  }
}

/** Globale Ereignisse: Seitenleiste neu laden, Benachrichtigungen anzeigen. */
export function watchEvents(handlers: { onChanged: () => void; onNotify: (n: Notice) => void; onDismiss?: (approvalMessageId: string) => void }): () => void {
  let source: EventSource | null = null
  let closed = false
  const touch = window.matchMedia('(pointer: coarse)').matches
  const open = async () => {
    // Am Handy die eigene Push-Adresse mitschicken: Solange die App offen ist, zeigt sie Hinweise selbst statt per Push.
    const endpoint = touch ? await pushEndpoint() : undefined
    if (closed || source || (touch && document.hidden)) return
    source = new EventSource(endpoint ? `/api/events?push=${encodeURIComponent(endpoint)}` : '/api/events')
    source.addEventListener('changed', handlers.onChanged)
    source.addEventListener('notify', (ev) => handlers.onNotify(JSON.parse((ev as MessageEvent).data)))
    source.addEventListener('dismiss', (ev) => handlers.onDismiss?.(JSON.parse((ev as MessageEvent).data).approvalMessageId))
  }
  void open()

  // Am Handy gilt eine App im Hintergrund als „nicht offen“: Die Verbindung wird dann beendet, damit der Server stattdessen
  // einen Push schickt (und das Handy keinen Akku verbraucht). Beim Zurückkehren wird neu verbunden und alles neu geladen.
  // „pagehide“ zusätzlich, weil iOS beim Wegwischen der App nicht immer „visibilitychange“ meldet.
  const onHide = () => {
    source?.close()
    source = null
  }
  const onVisibility = () => {
    if (document.hidden) onHide()
    else if (!source) {
      void open()
      handlers.onChanged()
    }
  }
  if (touch) {
    document.addEventListener('visibilitychange', onVisibility)
    window.addEventListener('pagehide', onHide)
  }
  return () => {
    closed = true
    document.removeEventListener('visibilitychange', onVisibility)
    window.removeEventListener('pagehide', onHide)
    source?.close()
  }
}
