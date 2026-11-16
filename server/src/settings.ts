import { db } from './db.js'

db.exec('CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL)')

export function getSetting(key: string): string | undefined {
  return (db.prepare('SELECT value FROM settings WHERE key = ?').get(key) as { value: string } | undefined)?.value
}

export function setSetting(key: string, value: string): void {
  db.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(key, value)
}

/** Merkt sich, welches Modell hinter einer Auswahl zuletzt geantwortet hat (z. B. Alias „sonnet“ → „Claude Sonnet 5.5“). */
export function rememberModel(provider: string, choice: string, name: string): void {
  if (name && getSetting(`model:${provider}:${choice}`) !== name) setSetting(`model:${provider}:${choice}`, name)
}

export const rememberedModel = (provider: string, choice: string): string | undefined => getSetting(`model:${provider}:${choice}`)

/** Wie die Bots dich ansprechen. Einstellbar in der App, sonst USER_NAME aus der Umgebung, sonst "Jonas". */
export const userName = (): string => getSetting('userName') || process.env.USER_NAME || 'Jonas'

/** Zeitzone des Servers ohne eigene Einstellung (vom Betriebssystem oder aus TZ beim Start). */
const startTz = process.env.TZ
export const systemTimeZone = Intl.DateTimeFormat().resolvedOptions().timeZone

/** Eigene Zeitzone (Einstellungen → Allgemein), leer = die des Servers. Gilt für Routinen, Uhrzeit der Bots und Hauptbot. */
export const timeZone = (): string => getSetting('timeZone') || ''

/** Prüft eine Zeitzone wie „Europe/Berlin“; leer heißt: die des Servers. */
export function validTimeZone(tz: string): boolean {
  if (!tz) return true
  if (tz.length > 64 || !/^[A-Za-z0-9_+\-/]+$/.test(tz)) return false
  try {
    new Intl.DateTimeFormat('de-DE', { timeZone: tz })
    return true
  } catch {
    return false
  }
}

/** Stellt die Uhr des Servers auf die eingestellte Zeitzone (Node rechnet Datum und Intl danach in dieser Zone). */
export function applyTimeZone(): void {
  const tz = timeZone()
  if (tz && validTimeZone(tz)) process.env.TZ = tz
  else if (startTz === undefined) delete process.env.TZ
  else process.env.TZ = startTz
}
applyTimeZone()

/** Akzentfarbe der Oberfläche (Einstellungen → Allgemein), leer = Standard. */
export const accentColor = (): string => getSetting('accentColor') || ''

/** Größe des Hauptbots oben in der Mitte (Pixel), einstellbar unter Einstellungen → Hauptbot */
export const TOP_BOT_SIZE = { min: 44, max: 120, standard: 64 }
export const topBotSize = (): number => {
  const n = Number(getSetting('topBotSize'))
  return Number.isInteger(n) && n >= TOP_BOT_SIZE.min && n <= TOP_BOT_SIZE.max ? n : TOP_BOT_SIZE.standard
}
export const validAccentColor = (c: string) => c === '' || /^#[0-9a-f]{6}$/i.test(c)

/** Freigabe-Regeln in eigenen Worten (Einstellungen → Freigabe-Regeln), z. B. „Mails an mich selbst immer erlauben“. */
export const approvalRules = (): string => getSetting('approvalRules') || ''
export const MAX_APPROVAL_RULES = 4000

/** Für den Vergleich: klein, ohne Aufzählungszeichen, Anführungszeichen und Satzzeichen am Ende, Leerraum zusammengefasst. */
const normalizeRule = (s: string) =>
  s
    .toLowerCase()
    .replace(/[„“”"'‚‘’«»]/g, '')
    .replace(/^\s*(?:[-*•]|\d+[.)])\s*/, '')
    .replace(/\s+/g, ' ')
    .replace(/[\s.!;,]+$/, '')
    .trim()

/**
 * Die Regel, auf die sich ein Bot beruft, wenn sie wirklich so in den Freigabe-Regeln steht (eine ganze Zeile, wörtlich);
 * sonst null. So kann ein Bot keine Regel erfinden und kein Stück aus einer „erst fragen“-Regel herauslösen.
 */
export function matchApprovalRule(cited: string, rules = approvalRules()): string | null {
  const want = normalizeRule(cited)
  if (!want || ASKS_FIRST.test(want.replace(WITHOUT_ASKING, ''))) return null
  for (const line of rules.split('\n')) {
    if (normalizeRule(line) === want) return line.trim().replace(/^(?:[-*•]|\d+[.)])\s*/, '')
  }
  return null
}

/** Verben, mit denen du eine Mail ausdrücklich in Auftrag gibst („Schick Lisa eine Mail …“, „Sende …“, „Antworte Peter …“). */
const SEND_VERB = /\b(?:schick\w*|send\w*|antwort\w*|mail\w*\s+an|schreib\w*)\b/

/**
 * Hat Jonas die Mail in seiner letzten Nachricht ausdrücklich verlangt? Der Bot zitiert den Satz wörtlich; er muss so in der
 * Nachricht stehen, nach Senden klingen und darf nicht nach Fragen oder Verbieten klingen. Dann gilt er wie eine Regel
 * (die Empfänger prüft mailFitsRule danach wie bei Regeln). Gibt den Satz zurück oder null.
 */
export function matchExplicitRequest(quote: string, userMessage: string): string | null {
  const want = normalizeRule(quote)
  if (want.length < 8 || !normalizeRule(userMessage).includes(want)) return null
  if (!SEND_VERB.test(want) || ASKS_FIRST.test(want.replace(WITHOUT_ASKING, ''))) return null
  return quote.trim().replace(/\s+/g, ' ')
}

/** Vorschlag für eine Freigabe-Regel nach einer genehmigten Mail („Soll ich das künftig immer dürfen?“), oder null. */
export function suggestMailRule(recipients: string[], rules = approvalRules()): string | null {
  const addresses = [...new Set(recipients.map((r) => (/<([^>]+)>/.exec(r)?.[1] ?? r).trim().toLowerCase()).filter((a) => /^[^\s@]+@[^\s@]+$/.test(a)))]
  if (!addresses.length || addresses.length > 3) return null
  const rule = `Mails an ${addresses.join(', ')} ohne Nachfrage senden`
  return rules.split('\n').some((l) => normalizeRule(l) === normalizeRule(rule)) ? null : rule
}

/** Hängt eine Regel an die Freigabe-Regeln an (Tipp auf „Als Regel speichern“). */
export function addApprovalRule(rule: string): void {
  const current = approvalRules().trim()
  if (current.split('\n').some((l) => normalizeRule(l) === normalizeRule(rule))) return
  const next = current ? `${current}\n- ${rule}` : `- ${rule}`
  if (next.length > MAX_APPROVAL_RULES) throw new Error('Die Freigabe-Regeln sind schon zu lang. Kürze sie in den Einstellungen.')
  setSetting('approvalRules', next)
}

/** „ohne Nachfrage“, „ohne zu fragen“ erlauben gerade etwas. */
const WITHOUT_ASKING = /\bohne\s+(?:zu\s+)?(?:nach|r(?:ü|ue)ck)?frag\w*/g
/**
 * Regeln, die nach Fragen oder Verbieten klingen („erst fragen“, „nie“, „nicht ohne mich“), erlauben nie etwas automatisch,
 * auch wenn ein Bot sie wörtlich angibt. Im Zweifel fragt My Bot also lieber einmal zu viel.
 */
const ASKS_FIRST = /\b(?:frag\w*|nachfrag\w*|r(?:ü|ue)ckfrag\w*|nie|niemals|nicht|kein\w*|verboten|bestätig\w*)\b/

/** Wörter, die in Regeln vorkommen, aber keinen Empfänger meinen. */
const RULE_FILLERS = new Set(['mails', 'mail', 'immer', 'erlauben', 'erlaubt', 'darf', 'dürfen', 'ohne', 'nachfrage', 'antworten', 'senden', 'schicken', 'raus', 'alle', 'mich', 'selbst', 'mir', 'meine', 'meinen', 'einfach', 'direkt', 'auch'])

/**
 * Passt eine Freigabe-Regel zu den Empfängern einer Mail? Jeder Empfänger muss deine eigene Adresse sein, wörtlich in der
 * Regel stehen oder einen Namen aus der Regel in der Adresse tragen („Antworten an Peter …“ → peter@…). Sonst entscheidest du
 * per Karte: So kann ein Bot „Mails an mich selbst immer erlauben“ nicht für eine Mail an Fremde benutzen.
 */
export function mailFitsRule(recipients: string[], rule: string, ownAddress: string | null): boolean {
  const text = rule.toLowerCase()
  const names = (text.match(/[\p{L}]{3,}/gu) ?? []).filter((w) => !RULE_FILLERS.has(w))
  const addresses = recipients.map((r) => (/<([^>]+)>/.exec(r)?.[1] ?? r).trim().toLowerCase()).filter(Boolean)
  return (
    addresses.length > 0 &&
    addresses.every((a) => a === ownAddress || text.includes(a) || names.some((n) => (a.split('@')[0] ?? '').includes(n)))
  )
}
