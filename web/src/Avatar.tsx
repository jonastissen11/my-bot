import type { Bot } from './api'
import { botColor, EYE_COLOR, EYES, shapePath, SHAPES } from '../../server/src/botLook'

// Formen und Standardfarben liegen in server/src/botLook.ts, damit die Hinweise am PC dieselbe Figur zeigen.
export { botColor, SHAPES }

/** Farben zum Auswählen. */
export const PALETTE = [
  '#1a73e8', '#0a84ff', '#14b8a6', '#2e9e5b', '#84cc16', '#f59e0b',
  '#f97316', '#e5334b', '#ec4899', '#a855f7', '#6366f1', '#8b6b4a',
]

type Look = Pick<Bot, 'id' | 'color'> & { shape?: string; avatar?: string }

/** Schrift auf der Farbe des Bots: dunkel auf hellen Farben, sonst weiß. */
export function textOn(color: string): string {
  const m = /^#?([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(color)
  if (!m) return '#fff'
  const [r, g, b] = m.slice(1).map((x) => {
    const c = parseInt(x, 16) / 255
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
  })
  return 0.2126 * r + 0.7152 * g + 0.0722 * b > 0.45 ? '#111' : '#fff'
}

/** Figur mit zwei Augen; Farbe und Form sind einstellbar, sonst stammen sie aus der Bot-ID. */
export function Avatar({ bot, size = 40 }: { bot: Look; size?: number }) {
  // Eigenes Profilbild statt der Figur (der Stand in der Adresse sorgt dafür, dass ein neues Bild sofort erscheint)
  if (bot.avatar) {
    return <img className="avatar avatar-photo" width={size} height={size} src={`/api/bots/${bot.id}/avatar?v=${bot.avatar}`} alt="" />
  }
  return (
    <svg className="avatar" width={size} height={size} viewBox="0 0 100 100" aria-hidden>
      <path d={shapePath(bot)} fill={botColor(bot)} />
      {EYES.map((e) => (
        <ellipse key={e.cx} cx={e.cx} cy={e.cy} rx={e.rx} ry={e.ry} transform={`rotate(${e.rotate} ${e.cx} ${e.cy})`} fill={EYE_COLOR} />
      ))}
    </svg>
  )
}

/** Mehrere Avatare übereinander gestapelt, wie bei Gruppenchats; der Rest als „+N". */
export function GroupAvatar({ bots, size = 44 }: { bots: Look[]; size?: number }) {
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

/** Zahnrad wie beim Einstellungen-Symbol von iOS: Zahnkranz außen, feiner Ring innen, drei Speichen zur Nabe. */
function gearPath(cx: number, cy: number, teeth: number, outer: number, root: number): string {
  const step = (Math.PI * 2) / teeth
  const pts: string[] = []
  for (let i = 0; i < teeth; i++) {
    const a = i * step
    // Zahn: flacher Kopf (40 % der Teilung), schräge Flanken zum Fuß
    for (const [da, r] of [[0, root], [0.18, outer], [0.58, outer], [0.76, root]] as const) {
      const t = a + da * step
      pts.push(`${(cx + r * Math.cos(t)).toFixed(2)},${(cy + r * Math.sin(t)).toFixed(2)}`)
    }
  }
  return `M${pts.join('L')}Z`
}
const OUTER_GEAR = gearPath(50, 50, 36, 41, 36.5)
const INNER_GEAR = gearPath(50, 50, 48, 27, 25)

export function SettingsIcon({ size = 36 }: { size?: number }) {
  return (
    <svg viewBox="0 0 100 100" width={size} height={size} aria-hidden>
      <defs>
        <linearGradient id="set-bg" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#4a4a4e" />
          <stop offset="1" stopColor="#232325" />
        </linearGradient>
        <linearGradient id="set-gear" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#c9c9ce" />
          <stop offset="1" stopColor="#8a8a90" />
        </linearGradient>
      </defs>
      <rect x="1" y="1" width="98" height="98" rx="23" fill="url(#set-bg)" stroke="rgba(255,255,255,.14)" strokeWidth="1.5" />
      {/* äußerer Zahnkranz mit Loch in der Mitte */}
      <path d={`${OUTER_GEAR}M50,19.5A30.5,30.5 0 1,0 50,80.5A30.5,30.5 0 1,0 50,19.5Z`} fill="url(#set-gear)" fillRule="evenodd" />
      {/* feiner innerer Zahnring */}
      <path d={`${INNER_GEAR}M50,27A23,23 0 1,0 50,73A23,23 0 1,0 50,27Z`} fill="#77777c" fillRule="evenodd" />
      {/* drei Speichen und Nabe */}
      <g stroke="url(#set-gear)" strokeWidth="5" strokeLinecap="round">
        <line x1="50" y1="50" x2="50" y2="24" />
        <line x1="50" y1="50" x2="27.5" y2="63" />
        <line x1="50" y1="50" x2="72.5" y2="63" />
      </g>
      <circle cx="50" cy="50" r="7" fill="url(#set-gear)" />
      <circle cx="50" cy="50" r="3" fill="#3a3a3d" />
    </svg>
  )
}
