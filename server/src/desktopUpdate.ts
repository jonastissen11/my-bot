import { execFile } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, renameSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { DATA_DIR } from './db.js'

// Updates der Windows-App: Das Repo auf GitHub ist privat, die App kann den Installer dort also nicht selbst holen.
// Der Server (z. B. der Heimserver) ist mit `gh auth login` angemeldet und reicht die Dateien des neuesten Windows-Releases
// (Tag app-v…) an die App weiter: latest.yml (Version, Dateiname, Prüfsumme) und den Installer. latest.yml gibt es erst, wenn der
// Installer schon auf dem Server liegt; so wartet die App nie minutenlang auf eine Antwort.
// Die App fragt danach mit electron-updater (desktop/main.cjs). Ohne gh oder ohne Anmeldung gibt es einfach keine Updates.

/** Führt gh aus und liefert die Ausgabe; in Tests ersetzbar. */
export type GhRunner = (args: string[]) => Promise<string>

const runGh: GhRunner = (args) =>
  new Promise((resolve, reject) => {
    execFile('gh', args, { timeout: 15 * 60_000, windowsHide: true, maxBuffer: 4 * 1024 * 1024 }, (error, stdout, stderr) =>
      error ? reject(new Error(String(stderr || error.message).trim())) : resolve(stdout),
    )
  })

/** Nur einfache Dateinamen (keine Pfade, keine Platzhalter für gh). */
const SAFE_NAME = /^[\w][\w.-]*$/

export function createDesktopUpdates({
  dir = join(DATA_DIR, 'desktop-update'),
  repo = process.env.MYBOT_UPDATE_REPO || 'jonastissen11/my-bot',
  gh = runGh,
  checkMs = 30 * 60_000,
  now = Date.now,
}: { dir?: string; repo?: string; gh?: GhRunner; checkMs?: number; now?: () => number } = {}) {
  let latest: { tag: string | null; checkedAt: number } | null = null
  let checking: Promise<string | null> | null = null
  const downloads = new Map<string, Promise<void>>()

  /** Lädt eine Datei des Releases über einen Zwischenordner, damit nie eine halbe Datei liegen bleibt. */
  async function download(tag: string, name: string) {
    const target = join(dir, tag)
    mkdirSync(target, { recursive: true })
    const tmp = mkdtempSync(join(dir, '.laden-'))
    try {
      await gh(['release', 'download', tag, '--repo', repo, '--pattern', name, '--dir', tmp])
      renameSync(join(tmp, name), join(target, name))
    } finally {
      rmSync(tmp, { recursive: true, force: true })
    }
  }

  function ensureFile(tag: string, name: string): Promise<void> {
    if (existsSync(join(dir, tag, name))) return Promise.resolve()
    const key = `${tag}/${name}`
    let pending = downloads.get(key)
    if (!pending) {
      pending = download(tag, name).finally(() => downloads.delete(key))
      downloads.set(key, pending)
    }
    return pending
  }

  /** Tag des neuesten Windows-Releases (höchstens alle 30 Minuten bei GitHub nachgefragt); alte Ordner werden entfernt. */
  async function latestTag(): Promise<string | null> {
    if (latest && now() - latest.checkedAt < checkMs) return latest.tag
    checking ??= (async () => {
      try {
        const list = JSON.parse(await gh(['release', 'list', '--repo', repo, '--limit', '30', '--json', 'tagName,isDraft,isPrerelease'])) as {
          tagName: string
          isDraft: boolean
          isPrerelease: boolean
        }[]
        const tag = list.find((r) => r.tagName.startsWith('app-v') && !r.isDraft && !r.isPrerelease && SAFE_NAME.test(r.tagName))?.tagName ?? null
        latest = { tag, checkedAt: now() }
        if (existsSync(dir)) for (const entry of readdirSync(dir)) if (entry !== tag && !entry.startsWith('.')) rmSync(join(dir, entry), { recursive: true, force: true })
        return tag
      } finally {
        checking = null
      }
    })()
    return checking
  }

  /**
   * Pfad einer Update-Datei des neuesten Windows-Releases oder null (kein gh, kein passendes Release, ältere Releases ohne latest.yml,
   * Installer wird gerade erst auf den Server geladen – dann fragt die App später noch einmal).
   */
  async function file(name: string): Promise<string | null> {
    if (!SAFE_NAME.test(name) || !(name === 'latest.yml' || name.endsWith('.exe'))) return null
    try {
      const tag = await latestTag()
      if (!tag) return null
      if (name !== 'latest.yml') {
        await ensureFile(tag, name)
        return join(dir, tag, name)
      }
      await ensureFile(tag, 'latest.yml')
      const yml = join(dir, tag, 'latest.yml')
      const installer = /^path:\s*['"]?([^'"\r\n]+?)['"]?\s*$/m.exec(readFileSync(yml, 'utf8'))?.[1]
      if (!installer || !SAFE_NAME.test(installer)) return null
      if (existsSync(join(dir, tag, installer))) return yml
      ensureFile(tag, installer).catch((e) => console.warn(`Desktop-Update: ${installer} nicht geladen: ${e.message}`))
      return null
    } catch (e) {
      // z. B. gh fehlt oder ist nicht angemeldet, oder ein älteres Release ohne latest.yml
      console.warn(`Desktop-Update: ${name} nicht verfügbar: ${e instanceof Error ? e.message : e}`)
      return null
    }
  }

  return { file, latestTag }
}

export const desktopUpdates = createDesktopUpdates()
