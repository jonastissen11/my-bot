import { deflateSync } from 'node:zlib'
import { botColor, EYE_COLOR, EYES, shapePath, type BotLook } from './botLook.js'

// Bot-Figur als PNG für die Hinweise der Windows- und Mac-App (dort gehen nur PNG/JPEG, kein SVG).
// Kleiner eigener Zeichner statt einer Bildbibliothek: Die Formen bestehen nur aus Linien und Kurven (M, L, C, Z).

type Point = [number, number]

/** Zerlegt einen SVG-Pfad (nur absolute M, L, C, Z) in Eckpunkte; Kurven werden in kurze Linien geteilt. */
function pathPoints(d: string): Point[] {
  const tokens = d.match(/[MLCZ]|-?\d*\.?\d+/g) ?? []
  const pts: Point[] = []
  let cmd = ''
  let i = 0
  const num = () => Number(tokens[i++])
  while (i < tokens.length) {
    if (/[MLCZ]/.test(tokens[i])) cmd = tokens[i++]
    if (cmd === 'Z') continue
    if (cmd === 'C') {
      const [x0, y0] = pts[pts.length - 1]
      const x1 = num(), y1 = num(), x2 = num(), y2 = num(), x3 = num(), y3 = num()
      for (let s = 1; s <= 16; s++) {
        const t = s / 16
        const u = 1 - t
        pts.push([
          u * u * u * x0 + 3 * u * u * t * x1 + 3 * u * t * t * x2 + t * t * t * x3,
          u * u * u * y0 + 3 * u * u * t * y1 + 3 * u * t * t * y2 + t * t * t * y3,
        ])
      }
    } else pts.push([num(), num()])
  }
  return pts
}

function ellipsePoints(e: (typeof EYES)[number]): Point[] {
  const rot = (e.rotate * Math.PI) / 180
  const pts: Point[] = []
  for (let s = 0; s < 48; s++) {
    const a = (s / 48) * Math.PI * 2
    const x = e.rx * Math.cos(a)
    const y = e.ry * Math.sin(a)
    pts.push([e.cx + x * Math.cos(rot) - y * Math.sin(rot), e.cy + x * Math.sin(rot) + y * Math.cos(rot)])
  }
  return pts
}

/** Deckung jedes Pixels (0–1) für ein Vieleck im 100er-Raster, mit 4×4 Proben pro Pixel für glatte Kanten. */
function coverage(poly: Point[], size: number): Float32Array {
  const out = new Float32Array(size * size)
  const scale = size / 100
  const ss = 4
  for (let sy = 0; sy < size * ss; sy++) {
    const y = (sy + 0.5) / ss / scale
    const xs: number[] = []
    for (let k = 0; k < poly.length; k++) {
      const [ax, ay] = poly[k]
      const [bx, by] = poly[(k + 1) % poly.length]
      if (ay <= y !== by <= y) xs.push(ax + ((y - ay) / (by - ay)) * (bx - ax))
    }
    xs.sort((a, b) => a - b)
    const row = Math.floor(sy / ss) * size
    for (let k = 0; k + 1 < xs.length; k += 2) {
      for (let sx = Math.max(0, Math.ceil(xs[k] * scale * ss - 0.5)); sx < size * ss && (sx + 0.5) / ss / scale < xs[k + 1]; sx++) {
        out[row + Math.floor(sx / ss)] += 1 / (ss * ss)
      }
    }
  }
  return out
}

const rgb = (hex: string): [number, number, number] => {
  const m = /^#?([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(hex)
  return m ? [parseInt(m[1], 16), parseInt(m[2], 16), parseInt(m[3], 16)] : [26, 115, 232]
}

const CRC_TABLE = Array.from({ length: 256 }, (_, n) => {
  let c = n
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
  return c >>> 0
})
function crc32(buf: Buffer): number {
  let c = 0xffffffff
  for (const b of buf) c = CRC_TABLE[(c ^ b) & 0xff] ^ (c >>> 8)
  return (c ^ 0xffffffff) >>> 0
}
function chunk(type: string, data: Buffer): Buffer {
  const len = Buffer.alloc(4)
  len.writeUInt32BE(data.length)
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data])
  const crc = Buffer.alloc(4)
  crc.writeUInt32BE(crc32(body))
  return Buffer.concat([len, body, crc])
}

const cache = new Map<string, Buffer>()

/** Die Figur des Bots (Form, Farbe, Augen) als PNG mit durchsichtigem Hintergrund. */
export function botIconPng(bot: BotLook, size = 128): Buffer {
  const key = `${bot.id}|${bot.color}|${bot.shape ?? ''}|${size}`
  const hit = cache.get(key)
  if (hit) return hit
  const body = coverage(pathPoints(shapePath(bot)), size)
  const eyes = EYES.map((e) => coverage(ellipsePoints(e), size))
  const [br, bg, bb] = rgb(botColor(bot))
  const [er, eg, eb] = rgb(EYE_COLOR)
  const raw = Buffer.alloc(size * (size * 4 + 1))
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const p = y * size + x
      const a = Math.min(1, body[p])
      const eye = Math.min(1, eyes.reduce((sum, c) => sum + c[p], 0))
      const o = y * (size * 4 + 1) + 1 + x * 4
      raw[o] = Math.round(br + (er - br) * eye)
      raw[o + 1] = Math.round(bg + (eg - bg) * eye)
      raw[o + 2] = Math.round(bb + (eb - bb) * eye)
      raw[o + 3] = Math.round(a * 255)
    }
  }
  const ihdr = Buffer.alloc(13)
  ihdr.writeUInt32BE(size, 0)
  ihdr.writeUInt32BE(size, 4)
  ihdr[8] = 8 // 8 Bit je Kanal
  ihdr[9] = 6 // RGBA
  const png = Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(raw)),
    chunk('IEND', Buffer.alloc(0)),
  ])
  if (cache.size > 200) cache.clear()
  cache.set(key, png)
  return png
}
