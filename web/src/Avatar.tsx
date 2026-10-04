import type { Bot } from './api'

export const PALETTE = ['#1a73e8', '#e5334b', '#8b6b4a', '#2e9e5b', '#a855f7', '#f59e0b', '#14b8a6', '#ec4899']

const BLOBS = [
  'M50 6 C74 6 94 22 94 48 C94 76 74 94 50 94 C26 94 6 78 6 50 C6 24 26 6 50 6Z',
  'M30 10 C52 2 88 8 92 40 C96 70 78 92 50 92 C20 92 4 74 8 46 C10 28 16 14 30 10Z',
  'M50 12 C70 6 96 18 94 50 C92 82 70 94 44 90 C16 86 4 66 8 42 C10 24 30 14 50 12Z',
]

function hash(text: string): number {
  let h = 0
  for (const ch of text) h = (h * 31 + ch.charCodeAt(0)) >>> 0
  return h
}

export const botColor = (bot: Pick<Bot, 'id' | 'color'>): string => bot.color || PALETTE[hash(bot.id) % PALETTE.length]

/** Runder „Blob" mit zwei Augen; Form und Farbe stammen aus der Bot-ID, die Farbe ist einstellbar. */
export function Avatar({ bot, size = 40 }: { bot: Pick<Bot, 'id' | 'color'>; size?: number }) {
  const shape = BLOBS[hash(bot.id) % BLOBS.length]
  return (
    <svg className="avatar" width={size} height={size} viewBox="0 0 100 100" aria-hidden>
      <path d={shape} fill={botColor(bot)} />
      <ellipse cx="40" cy="42" rx="5.5" ry="10" transform="rotate(-12 40 42)" fill="#0b1220" />
      <ellipse cx="63" cy="40" rx="5.5" ry="10" transform="rotate(-12 63 40)" fill="#0b1220" />
    </svg>
  )
}

/** Mehrere Avatare übereinander gestapelt, wie bei Gruppenchats; der Rest als „+N". */
export function GroupAvatar({ bots, size = 44 }: { bots: Pick<Bot, 'id' | 'color'>[]; size?: number }) {
  const shown = bots.slice(0, 3)
  const rest = bots.length - shown.length
  const mini = Math.round(size * 0.6)
  const spots = [
    { left: 0, top: 0 },
    { left: size - mini, top: 0 },
    { left: 0, top: size - mini },
  ]
  return (
    <div className="group-avatar" style={{ width: size, height: size }}>
      {shown.map((b, i) => (
        <div key={b.id} style={{ position: 'absolute', ...spots[i] }}>
          <Avatar bot={b} size={mini} />
        </div>
      ))}
      {rest > 0 && <span className="group-count">+{rest}</span>}
    </div>
  )
}
