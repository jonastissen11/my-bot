import { lookup } from 'node:dns/promises'
import { isIP } from 'node:net'
import { db } from './db.js'

// Link-Vorschau (wie bei Grok Bot): Schickt ein Bot einen Link, zeigt die App eine Karte mit Titel, Text und Bild der Seite.
// Der Server holt dafür nur den Anfang der Seite (höchstens 512 KB) und liest die üblichen Angaben (og:title, og:image …).
// Adressen im eigenen Netz (Router, Heimserver, Arbeitsrechner) werden nie abgerufen.

db.exec(`
CREATE TABLE IF NOT EXISTS link_previews (
  url TEXT PRIMARY KEY,
  data TEXT,
  fetched_at INTEGER NOT NULL
);
`)

export interface LinkPreview {
  url: string
  title: string
  description: string
  image: string | null
  site: string
}

const MAX_BYTES = 512 * 1024
const TIMEOUT_MS = 6000
const KEEP_MS = 7 * 24 * 60 * 60 * 1000
const KEEP_FAILED_MS = 6 * 60 * 60 * 1000

/** Private, lokale und besondere Adressen (IPv4 und IPv6). */
export function isPrivateAddress(ip: string): boolean {
  if (ip.startsWith('::ffff:')) return isPrivateAddress(ip.slice(7))
  if (isIP(ip) === 4) {
    const [a, b] = ip.split('.').map(Number)
    return (
      a === 0 || a === 10 || a === 127 || a >= 224 ||
      (a === 100 && b >= 64 && b <= 127) || // Tailscale und Carrier-NAT
      (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168) ||
      (a === 192 && b === 0) ||
      (a === 198 && (b === 18 || b === 19))
    )
  }
  const v6 = ip.toLowerCase()
  return v6 === '::' || v6 === '::1' || v6.startsWith('fc') || v6.startsWith('fd') || v6.startsWith('fe8') || v6.startsWith('fe9') || v6.startsWith('fea') || v6.startsWith('feb') || v6.startsWith('ff')
}

/** Darf diese Adresse abgerufen werden? Nur http(s), Standard-Ports, öffentliche Adressen. */
async function allowed(url: URL): Promise<boolean> {
  if (url.protocol !== 'https:' && url.protocol !== 'http:') return false
  if (url.port && url.port !== '80' && url.port !== '443') return false
  if (url.username || url.password) return false
  const host = url.hostname.replace(/^\[|\]$/g, '')
  if (/^(localhost|.*\.local|.*\.internal|.*\.ts\.net)$/i.test(host)) return false
  const addresses = isIP(host) ? [host] : (await lookup(host, { all: true }).catch(() => [])).map((a) => a.address)
  return addresses.length > 0 && addresses.every((a) => !isPrivateAddress(a))
}

const decode = (s: string) =>
  s
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#0?39;|&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
    .replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16)))
    .replace(/\s+/g, ' ')
    .trim()

/** Liest Titel, Beschreibung, Bild und Seitenname aus dem HTML-Kopf. */
export function parsePreview(html: string, url: string): LinkPreview | null {
  const head = html.slice(0, 200_000)
  const meta = (names: string[]) => {
    for (const name of names) {
      const re = new RegExp(`<meta[^>]+(?:property|name)=["']${name}["'][^>]*>`, 'i')
      const tag = re.exec(head)?.[0]
      const content = tag && /content=["']([^"']*)["']/i.exec(tag)?.[1]
      if (content) return decode(content)
    }
    return ''
  }
  const title = meta(['og:title', 'twitter:title']) || decode(/<title[^>]*>([^<]*)<\/title>/i.exec(head)?.[1] ?? '')
  if (!title) return null
  let image: string | null = meta(['og:image', 'og:image:url', 'twitter:image', 'twitter:image:src']) || null
  try {
    if (image) image = new URL(image, url).toString()
    if (image && !/^https:/.test(image)) image = null
  } catch {
    image = null
  }
  return {
    url,
    title: title.slice(0, 200),
    description: meta(['og:description', 'twitter:description', 'description']).slice(0, 300),
    image,
    site: meta(['og:site_name']) || new URL(url).hostname.replace(/^www\./, ''),
  }
}

async function fetchPreview(raw: string): Promise<LinkPreview | null> {
  let url = new URL(raw)
  for (let hop = 0; hop < 4; hop++) {
    if (!(await allowed(url))) return null
    const res = await fetch(url, {
      redirect: 'manual',
      signal: AbortSignal.timeout(TIMEOUT_MS),
      headers: { 'User-Agent': 'Mozilla/5.0 (compatible; MyBot-Linkvorschau)', Accept: 'text/html,application/xhtml+xml' },
    })
    if (res.status >= 300 && res.status < 400 && res.headers.get('location')) {
      url = new URL(res.headers.get('location')!, url)
      await res.body?.cancel()
      continue
    }
    if (!res.ok || !/html/i.test(res.headers.get('content-type') ?? '')) {
      await res.body?.cancel()
      return null
    }
    // Nur den Anfang lesen: Titel und Bild stehen im Kopf der Seite
    const reader = res.body!.getReader()
    const chunks: Uint8Array[] = []
    let size = 0
    while (size < MAX_BYTES) {
      const { done, value } = await reader.read()
      if (done) break
      chunks.push(value)
      size += value.length
    }
    await reader.cancel().catch(() => {})
    return parsePreview(new TextDecoder().decode(Buffer.concat(chunks)), url.toString())
  }
  return null
}

const inflight = new Map<string, Promise<LinkPreview | null>>()

/** Vorschau für einen Link (zwischengespeichert: gefundene eine Woche, fehlgeschlagene sechs Stunden). */
export async function linkPreview(raw: string): Promise<LinkPreview | null> {
  let url: string
  try {
    url = new URL(raw).toString()
  } catch {
    return null
  }
  const cached = db.prepare('SELECT data, fetched_at FROM link_previews WHERE url = ?').get(url) as { data: string | null; fetched_at: number } | undefined
  if (cached && Date.now() - cached.fetched_at < (cached.data ? KEEP_MS : KEEP_FAILED_MS)) return cached.data ? (JSON.parse(cached.data) as LinkPreview) : null
  let job = inflight.get(url)
  if (!job) {
    job = fetchPreview(url)
      .catch(() => null)
      .then((p) => {
        db.prepare('INSERT OR REPLACE INTO link_previews (url, data, fetched_at) VALUES (?,?,?)').run(url, p ? JSON.stringify(p) : null, Date.now())
        return p
      })
      .finally(() => inflight.delete(url))
    inflight.set(url, job)
  }
  return job
}
