// Aussehen der Bot-Figuren (Farbe und Form). Liegt hier, damit Oberfläche (web/src/Avatar.tsx) und Server
// (Symbol in den Hinweisen, botIcon.ts) dieselben Formen benutzen. Keine Node-Module importieren: die Oberfläche bündelt die Datei mit.

/** Farben ohne eigene Wahl, aus der Bot-ID (nicht ändern, sonst wechseln alle Bots ohne gewählte Farbe ihre Farbe). */
export const DEFAULT_COLORS = ['#1a73e8', '#e5334b', '#8b6b4a', '#2e9e5b', '#a855f7', '#f59e0b', '#14b8a6', '#ec4899']

export const BLOBS = [
  'M50 6 C74 6 94 22 94 48 C94 76 74 94 50 94 C26 94 6 78 6 50 C6 24 26 6 50 6Z',
  'M30 10 C52 2 88 8 92 40 C96 70 78 92 50 92 C20 92 4 74 8 46 C10 28 16 14 30 10Z',
  'M50 12 C70 6 96 18 94 50 C92 82 70 94 44 90 C16 86 4 66 8 42 C10 24 30 14 50 12Z',
]

/** Weiche Form mit Wellen am Rand (Blume, Stern): Radius schwankt mit `bumps` Ausbuchtungen. */
function wavy(bumps: number, base: number, depth: number, turn = 0): string {
  const points: string[] = []
  for (let i = 0; i < 96; i++) {
    const a = (i / 96) * Math.PI * 2
    const r = base + depth * Math.cos(bumps * a + turn)
    points.push(`${(50 + r * Math.sin(a)).toFixed(1)} ${(50 - r * Math.cos(a)).toFixed(1)}`)
  }
  return `M${points.join(' L')}Z`
}

/** Die wählbaren Formen (wie bei Grok Bot); „Automatisch“ nimmt einen der Blobs aus der ID. */
export const SHAPES: { id: string; label: string; path: string }[] = [
  { id: 'blob', label: 'Blob', path: BLOBS[0] },
  { id: 'rund', label: 'Rund', path: 'M50 5 C75 5 95 25 95 50 C95 75 75 95 50 95 C25 95 5 75 5 50 C5 25 25 5 50 5Z' },
  { id: 'eckig', label: 'Eckig', path: 'M50 6 C86 6 94 14 94 50 C94 86 86 94 50 94 C14 94 6 86 6 50 C6 14 14 6 50 6Z' },
  { id: 'tropfen', label: 'Tropfen', path: 'M50 4 C60 20 90 42 90 64 C90 84 72 96 50 96 C28 96 10 84 10 64 C10 42 40 20 50 4Z' },
  { id: 'wolke', label: 'Wolke', path: 'M26 84 C12 84 4 74 6 62 C8 50 18 44 26 46 C26 30 38 18 54 20 C68 22 76 32 76 42 C88 42 96 52 94 64 C92 78 82 84 70 84Z' },
  { id: 'blume', label: 'Blume', path: wavy(8, 40, 6) },
  { id: 'stern', label: 'Stern', path: wavy(5, 37, 9, Math.PI) },
  { id: 'geist', label: 'Geist', path: 'M50 6 C75 6 90 26 90 50 L90 90 C84 84 78 84 72 90 C66 96 60 96 52 90 C46 84 40 84 34 90 C28 96 20 96 10 90 L10 50 C10 26 25 6 50 6Z' },
]

/** Augen der Figur (Mitte x/y, Radien, Drehung in Grad) und ihre Farbe. */
export const EYES = [
  { cx: 40, cy: 44, rx: 5.5, ry: 10, rotate: -12 },
  { cx: 63, cy: 42, rx: 5.5, ry: 10, rotate: -12 },
]
export const EYE_COLOR = '#0b1220'

function hash(text: string): number {
  let h = 0
  for (const ch of text) h = (h * 31 + ch.charCodeAt(0)) >>> 0
  return h
}

export interface BotLook {
  id: string
  color: string
  shape?: string
}

export const botColor = (bot: Pick<BotLook, 'id' | 'color'>): string => bot.color || DEFAULT_COLORS[hash(bot.id) % DEFAULT_COLORS.length]

export const shapePath = (bot: Pick<BotLook, 'id' | 'shape'>): string => SHAPES.find((s) => s.id === bot.shape)?.path ?? BLOBS[hash(bot.id) % BLOBS.length]
