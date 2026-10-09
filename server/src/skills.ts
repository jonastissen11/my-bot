import { randomUUID } from 'node:crypto'
import { db } from './db.js'
import { changed } from './events.js'
import { APP_SKILLS } from './apps/skills.js'

// Private Skills (wie bei Grok Bot): Rezepte für wiederkehrende Aufgaben mit Name, Beschreibung und Anweisungen. Sie gehören dir und
// stehen allen deinen Bots zur Verfügung. Du startest einen Skill im Chat mit „/name“; Bots legen Skills auf Wunsch selbst an
// (Werkzeug skill_speichern) und holen sich die Anweisungen, wenn eine Aufgabe passt (skill_verwenden).

export interface Skill {
  id: string
  /** Kurzname für „/…“ im Chat, aus dem Namen gebildet. */
  slug: string
  name: string
  description: string
  instructions: string
  /** Bot, der den Skill angelegt hat (leer = von dir). */
  created_by: string | null
  created_at: number
  updated_at: number
  /** Gehört zu dieser App (siehe apps/skills.ts); nicht bearbeitbar. */
  app?: string
}

// ---------- Skills der Apps ----------

const query = <T>(sql: string, ...params: string[]): T[] => {
  try {
    return db.prepare(sql).all(...params) as unknown as T[]
  } catch {
    return [] // Tabelle der Apps gibt es (noch) nicht
  }
}
/** Verbundene Apps, insgesamt oder die, die ein Bot benutzen darf. */
const connectedApps = (botId?: string): string[] =>
  botId
    ? query<{ id: string }>('SELECT a.id FROM apps a JOIN bot_apps b ON b.app_id = a.id WHERE a.tokens IS NOT NULL AND b.bot_id = ?', botId).map((r) => r.id)
    : query<{ id: string }>('SELECT id FROM apps WHERE tokens IS NOT NULL').map((r) => r.id)

export function appSkills(appIds: string[]): Skill[] {
  return appIds.flatMap((app) =>
    (APP_SKILLS[app] ?? []).map((s) => ({ id: `app:${s.slug}`, slug: s.slug, name: s.name, description: s.description, instructions: s.instructions, created_by: null, created_at: 0, updated_at: 0, app })),
  )
}

/** Private Skills und die der verbundenen Apps (mit botId: nur Apps, die dieser Bot benutzen darf). */
export const allSkills = (botId?: string): Skill[] => [...listSkills(), ...appSkills(connectedApps(botId))]

export const MAX_NAME = 60
export const MAX_DESCRIPTION = 300
export const MAX_INSTRUCTIONS = 20_000
/** Schon vergeben („/model“ öffnet die Modellauswahl). */
const RESERVED = new Set(['model'])

/** „Chrome-Suche bereitmachen“ → „chrome-suche-bereitmachen“ */
export function slugify(name: string): string {
  return name
    .toLowerCase()
    .replace(/ä/g, 'ae')
    .replace(/ö/g, 'oe')
    .replace(/ü/g, 'ue')
    .replace(/ß/g, 'ss')
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 50)
}

export const listSkills = (): Skill[] => db.prepare('SELECT * FROM skills ORDER BY name COLLATE NOCASE').all() as unknown as Skill[]
export const getSkill = (id: string): Skill | undefined => db.prepare('SELECT * FROM skills WHERE id = ?').get(id) as unknown as Skill | undefined
export const skillBySlug = (slug: string): Skill | undefined =>
  (db.prepare('SELECT * FROM skills WHERE slug = ?').get(slug) as unknown as Skill | undefined) ?? appSkills(connectedApps()).find((s) => s.slug === slug)

interface SkillInput {
  name?: string
  description?: string
  instructions?: string
}

function clean(input: SkillInput, current?: Skill) {
  const name = (input.name ?? current?.name ?? '').trim().replace(/\s+/g, ' ')
  const description = (input.description ?? current?.description ?? '').trim()
  const instructions = (input.instructions ?? current?.instructions ?? '').trim()
  if (!name) throw new Error('Name fehlt')
  if (name.length > MAX_NAME) throw new Error(`Der Name ist zu lang (höchstens ${MAX_NAME} Zeichen)`)
  if (description.length > MAX_DESCRIPTION) throw new Error(`Die Beschreibung ist zu lang (höchstens ${MAX_DESCRIPTION} Zeichen)`)
  if (!instructions) throw new Error('Anweisungen fehlen')
  if (instructions.length > MAX_INSTRUCTIONS) throw new Error('Die Anweisungen sind zu lang')
  const slug = slugify(name)
  if (!slug) throw new Error('Der Name braucht Buchstaben oder Ziffern')
  if (RESERVED.has(slug)) throw new Error(`„/${slug}“ ist schon vergeben`)
  const clash = (db.prepare('SELECT * FROM skills WHERE slug = ?').get(slug) as unknown as Skill | undefined) ?? appSkills(Object.keys(APP_SKILLS)).find((s) => s.slug === slug)
  if (clash && clash.id !== current?.id) throw new Error(`Es gibt schon einen Skill „${clash.name}“`)
  return { name, slug, description, instructions }
}

export function createSkill(input: SkillInput, createdBy: string | null = null): Skill {
  const s = clean(input)
  const id = randomUUID()
  const now = Date.now()
  db.prepare('INSERT INTO skills (id, slug, name, description, instructions, created_by, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?)').run(
    id, s.slug, s.name, s.description, s.instructions, createdBy, now, now,
  )
  changed()
  return getSkill(id)!
}

export function updateSkill(id: string, input: SkillInput): Skill | undefined {
  const current = getSkill(id)
  if (!current) return undefined
  const s = clean(input, current)
  db.prepare('UPDATE skills SET slug = ?, name = ?, description = ?, instructions = ?, updated_at = ? WHERE id = ?').run(
    s.slug, s.name, s.description, s.instructions, Date.now(), id,
  )
  changed()
  return getSkill(id)
}

export function deleteSkill(id: string): void {
  db.prepare('DELETE FROM skills WHERE id = ?').run(id)
  changed()
}

/** Ein Bot speichert einen Skill: gleicher Name = überarbeiten, sonst neu. */
export function saveSkillFromBot(botId: string, input: Required<SkillInput>): { skill: Skill; created: boolean } {
  const existing = db.prepare('SELECT * FROM skills WHERE slug = ?').get(slugify(input.name)) as unknown as Skill | undefined
  if (existing) return { skill: updateSkill(existing.id, input)!, created: false }
  return { skill: createSkill(input, botId), created: true }
}

/** „/wochenbericht Projekt X“ → der Skill und der Rest der Nachricht; sonst null. */
export function parseSkillCall(content: string): { skill: Skill; rest: string } | null {
  const m = /^\/([a-z0-9-]+)(?:\s+([\s\S]*))?$/i.exec(content.trim())
  const skill = m ? skillBySlug(m[1].toLowerCase()) : undefined
  return skill ? { skill, rest: (m![2] ?? '').trim() } : null
}

/** Einmalige Anweisung für den Bot, wenn du einen Skill aufrufst. */
export function skillInstruction(skill: Skill, rest: string, userName: string): string {
  return [
    `# Skill „${skill.name}“ (${userName} hat ihn mit /${skill.slug} aufgerufen)`,
    skill.instructions,
    '',
    rest
      ? `Führe den Skill jetzt aus, mit diesen Angaben von ${userName}: ${rest}`
      : `Führe den Skill jetzt aus. Fehlt eine Angabe, die du wirklich brauchst, frag mit frage_stellen.`,
    'Halte dich an die Schritte; weicht etwas ab (Seite sieht anders aus, Angabe fehlt), sag es kurz statt zu raten.',
  ].join('\n')
}
