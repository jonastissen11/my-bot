import { createCipheriv, createDecipheriv, randomBytes, randomUUID } from 'node:crypto'
import { existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { DATA_DIR } from './db.js'
import type { LoginField } from './logins.js'

// Tresor (wie bei Grok Bot): Logins, Adresse und Kontaktdaten einmal in den Einstellungen speichern.
// - Verschlüsselt (AES-256-GCM) in data/vault.bin, der Schlüssel liegt getrennt in data/vault.key (nur für My Bot lesbar).
// - Passwörter verlassen den Server nie zur Oberfläche und nie zu den Bots: Die Bots sehen nur Titel, Seite, Benutzername
//   und Hinweis. Bei einer Anmeldung (Werkzeug anmeldung_anfragen) trägt My Bot das passende Login selbst über das sichere
//   Formular in den Browser des Bots ein.
// - Daten-Einträge (Adresse, Telefon …) bekommen die Bots als Text, damit sie Formulare ausfüllen können.

export interface VaultLogin {
  id: string
  kind: 'login'
  title: string
  /** Adresse der Seite, z. B. „aboutyou.de“ (ohne https:// und www.) */
  host: string
  username: string
  password: string
  /** Hinweis für die Bots, z. B. „für Arbeit benutzen“ */
  hint: string
  /** Darf My Bot es ohne Nachfrage eintragen, wenn ein Bot sich anmelden will? */
  auto: boolean
  updated_at: number
}

export interface VaultData {
  id: string
  kind: 'data'
  /** z. B. „Adresse“, „Telefon“, „Kontakt Arbeit“ */
  title: string
  /** Freier Text, z. B. „Jonas Tissen\nMusterstraße 1\n88471 Laupheim“ */
  text: string
  hint: string
  updated_at: number
}

export type VaultEntry = VaultLogin | VaultData

/** Was die Oberfläche sieht: Passwort nur als „gesetzt“. */
export type VaultView = Omit<VaultLogin, 'password'> & { hasPassword: boolean } | VaultData

const FILE = () => join(DATA_DIR, 'vault.bin')
const KEY_FILE = () => join(DATA_DIR, 'vault.key')
export const MAX_ENTRIES = 500

function key(): Buffer {
  if (existsSync(KEY_FILE())) return Buffer.from(readFileSync(KEY_FILE(), 'utf8').trim(), 'hex')
  const k = randomBytes(32)
  writeFileSync(KEY_FILE(), k.toString('hex'), { mode: 0o600 })
  return k
}

let cache: VaultEntry[] | null = null

function load(): VaultEntry[] {
  if (cache) return cache
  if (!existsSync(FILE())) return (cache = [])
  const raw = readFileSync(FILE())
  const iv = raw.subarray(0, 12)
  const tag = raw.subarray(12, 28)
  const decipher = createDecipheriv('aes-256-gcm', key(), iv)
  decipher.setAuthTag(tag)
  const json = Buffer.concat([decipher.update(raw.subarray(28)), decipher.final()]).toString('utf8')
  cache = JSON.parse(json) as VaultEntry[]
  return cache
}

function save(entries: VaultEntry[]): void {
  const iv = randomBytes(12)
  const cipher = createCipheriv('aes-256-gcm', key(), iv)
  const body = Buffer.concat([cipher.update(JSON.stringify(entries), 'utf8'), cipher.final()])
  const tmp = `${FILE()}.tmp`
  writeFileSync(tmp, Buffer.concat([iv, cipher.getAuthTag(), body]), { mode: 0o600 })
  renameSync(tmp, FILE())
  cache = entries
}

/** „https://www.About-You.de/login?x“ → „about-you.de“ */
export function normalizeHost(input: string): string {
  let h = input.trim().toLowerCase()
  if (!h) return ''
  try {
    h = new URL(/^[a-z][a-z0-9+.-]*:\/\//.test(h) ? h : `https://${h}`).hostname
  } catch {
    return ''
  }
  return h.replace(/^www\./, '')
}

const clean = (v: unknown, max: number) => (typeof v === 'string' ? v.slice(0, max) : '')

export const listVault = (): VaultView[] =>
  load().map((e) => (e.kind === 'login' ? { ...withoutPassword(e), hasPassword: !!e.password } : e))

function withoutPassword(e: VaultLogin): Omit<VaultLogin, 'password'> {
  const { password: _, ...rest } = e
  return rest
}

export interface VaultInput {
  kind?: string
  title?: unknown
  host?: unknown
  username?: unknown
  password?: unknown
  hint?: unknown
  text?: unknown
  auto?: unknown
}

/** Neuer Eintrag oder Änderung (id); ein leeres Passwort beim Ändern lässt das alte stehen. */
export function saveVaultEntry(input: VaultInput, id?: string): VaultView {
  const entries = [...load()]
  const old = id ? entries.find((e) => e.id === id) : undefined
  if (id && !old) throw new Error('Eintrag nicht gefunden')
  const kind = old?.kind ?? (input.kind === 'data' ? 'data' : 'login')
  const now = Date.now()
  let entry: VaultEntry
  if (kind === 'login') {
    const prev = old as VaultLogin | undefined
    const host = input.host !== undefined ? normalizeHost(clean(input.host, 200)) : (prev?.host ?? '')
    if (!host) throw new Error('Bitte die Adresse der Seite angeben (z. B. aboutyou.de)')
    const password = typeof input.password === 'string' && input.password ? input.password.slice(0, 500) : (prev?.password ?? '')
    entry = {
      id: prev?.id ?? randomUUID(),
      kind: 'login',
      title: clean(input.title, 80).trim() || prev?.title || host,
      host,
      username: input.username !== undefined ? clean(input.username, 200).trim() : (prev?.username ?? ''),
      password,
      hint: input.hint !== undefined ? clean(input.hint, 200).trim() : (prev?.hint ?? ''),
      auto: input.auto !== undefined ? input.auto !== false : (prev?.auto ?? true),
      updated_at: now,
    }
    if (!entry.password) throw new Error('Bitte ein Passwort angeben')
  } else {
    const prev = old as VaultData | undefined
    entry = {
      id: prev?.id ?? randomUUID(),
      kind: 'data',
      title: clean(input.title, 80).trim() || prev?.title || 'Daten',
      text: input.text !== undefined ? clean(input.text, 2000).trim() : (prev?.text ?? ''),
      hint: input.hint !== undefined ? clean(input.hint, 200).trim() : (prev?.hint ?? ''),
      updated_at: now,
    }
    if (!entry.text) throw new Error('Bitte etwas eintragen')
  }
  if (old) entries[entries.indexOf(old)] = entry
  else {
    if (entries.length >= MAX_ENTRIES) throw new Error(`Höchstens ${MAX_ENTRIES} Einträge`)
    entries.push(entry)
  }
  save(entries)
  return listVault().find((e) => e.id === entry.id)!
}

export function deleteVaultEntry(id: string): void {
  save(load().filter((e) => e.id !== id))
}

/** Logins, die zur Seite passen (gleiche Adresse oder Unterseite davon, z. B. login.aboutyou.de zu aboutyou.de). */
export function loginsFor(host: string): VaultLogin[] {
  const h = normalizeHost(host)
  if (!h) return []
  return load().filter((e): e is VaultLogin => e.kind === 'login' && (h === e.host || h.endsWith(`.${e.host}`)))
}

export const vaultLogin = (id: string): VaultLogin | undefined => load().find((e): e is VaultLogin => e.kind === 'login' && e.id === id)

/**
 * Ordnet ein Login den Feldern der Anmeldeseite zu: Passwortfelder bekommen das Passwort, das Feld davor (E-Mail,
 * Benutzername) den Benutzernamen. Felder, die es nicht füllen kann (z. B. ein Code), bleiben leer; ist dann ein
 * Pflichtfeld offen, gibt es null zurück (dann bleibt es beim Formular für dich).
 */
export function valuesFor(entry: VaultLogin, fields: LoginField[]): Record<string, string> | null {
  const values: Record<string, string> = {}
  for (const f of fields) {
    if (f.type === 'password') values[f.id] = entry.password
    else if ((f.type === 'email' || f.type === 'text') && !/one-time-code/.test(f.autocomplete ?? '') && entry.username) values[f.id] = entry.username
  }
  if (!Object.keys(values).length) return null
  if (fields.some((f) => f.required && !values[f.id])) return null
  return values
}

/** Für den Prompt: was im Tresor liegt, ohne Passwörter. Leer = nichts. */
export function vaultPromptSection(userName: string, withLogins = true): string {
  const entries = load().filter((e) => withLogins || e.kind === 'data')
  if (!entries.length) return ''
  const logins = entries.filter((e): e is VaultLogin => e.kind === 'login')
  const data = entries.filter((e): e is VaultData => e.kind === 'data')
  return [
    `# Tresor von ${userName}`,
    ...(logins.length
      ? [
          `Gespeicherte Logins (das Passwort kennst du nicht und brauchst es nicht): Musst du dich auf einer dieser Seiten anmelden, öffne die Anmeldeseite in deinem Browser und ruf anmeldung_anfragen auf; My Bot trägt das Login selbst ein und weckt dich danach. Halte dich an die Hinweise.`,
          ...logins.slice(0, 60).map((l) => `- ${l.title} (${l.host})${l.username ? `, Benutzer ${l.username}` : ''}${l.hint ? `, Hinweis: ${l.hint}` : ''}`),
        ]
      : []),
    ...(data.length
      ? [`Daten von ${userName} für Formulare (z. B. Lieferadresse); nur benutzen, wenn es zur Aufgabe passt:`, ...data.slice(0, 20).map((d) => `## ${d.title}${d.hint ? ` (${d.hint})` : ''}\n${d.text}`)]
      : []),
  ].join('\n')
}

// ---------- Import aus einer Passwort-Liste (CSV aus Chrome, Edge, Firefox, Bitwarden, 1Password …) ----------

/** Einfacher CSV-Leser mit Anführungszeichen und Zeilenumbrüchen in Feldern. */
export function parseCsv(text: string): string[][] {
  const rows: string[][] = []
  let row: string[] = []
  let cell = ''
  let quoted = false
  const sep = (text.split('\n')[0].match(/;/g)?.length ?? 0) > (text.split('\n')[0].match(/,/g)?.length ?? 0) ? ';' : ','
  for (let i = 0; i < text.length; i++) {
    const c = text[i]
    if (quoted) {
      if (c === '"' && text[i + 1] === '"') {
        cell += '"'
        i++
      } else if (c === '"') quoted = false
      else cell += c
    } else if (c === '"') quoted = true
    else if (c === sep) {
      row.push(cell)
      cell = ''
    } else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++
      row.push(cell)
      if (row.some((x) => x.trim())) rows.push(row)
      row = []
      cell = ''
    } else cell += c
  }
  row.push(cell)
  if (row.some((x) => x.trim())) rows.push(row)
  return rows
}

const COLUMN: Record<'title' | 'host' | 'username' | 'password' | 'hint', RegExp> = {
  title: /^(name|title|titel)$/i,
  host: /^(url|login_uri|website|web ?site|adresse|address|uri)$/i,
  username: /^(username|login_username|user ?name|benutzer(name)?|login|e-?mail)$/i,
  password: /^(password|login_password|passwort|kennwort)$/i,
  hint: /^(note|notes|notiz|notizen|hinweis|extra)$/i,
}

/** Importiert Logins aus einer CSV-Datei; vorhandene (gleiche Seite und Benutzer) werden aktualisiert. */
export function importCsv(text: string): { added: number; updated: number; skipped: number } {
  const rows = parseCsv(text.replace(/^﻿/, ''))
  const head = rows.shift()?.map((h) => h.trim()) ?? []
  const col = (k: keyof typeof COLUMN) => head.findIndex((h) => COLUMN[k].test(h))
  const idx = { title: col('title'), host: col('host'), username: col('username'), password: col('password'), hint: col('hint') }
  if (idx.host < 0 || idx.password < 0) throw new Error('Die Datei hat keine Spalten für Adresse (url) und Passwort (password)')
  const entries = [...load()]
  let added = 0
  let updated = 0
  let skipped = 0
  const now = Date.now()
  for (const r of rows) {
    const host = normalizeHost(r[idx.host] ?? '')
    const password = (r[idx.password] ?? '').slice(0, 500)
    if (!host || !password) {
      skipped++
      continue
    }
    const username = (idx.username >= 0 ? r[idx.username] : '')?.trim().slice(0, 200) ?? ''
    const title = (idx.title >= 0 ? r[idx.title]?.trim() : '') || host
    const hint = (idx.hint >= 0 ? r[idx.hint]?.trim().slice(0, 200) : '') ?? ''
    const same = entries.find((e): e is VaultLogin => e.kind === 'login' && e.host === host && e.username === username)
    if (same) {
      Object.assign(same, { password, title: title.slice(0, 80), ...(hint ? { hint } : {}), updated_at: now })
      updated++
    } else if (entries.length < MAX_ENTRIES) {
      entries.push({ id: randomUUID(), kind: 'login', title: title.slice(0, 80), host, username, password, hint, auto: true, updated_at: now })
      added++
    } else skipped++
  }
  save(entries)
  return { added, updated, skipped }
}

/** Nur für Tests: Zwischenspeicher leeren. */
export const resetVaultCache = () => {
  cache = null
}
