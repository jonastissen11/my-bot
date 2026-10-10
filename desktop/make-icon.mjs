// Erzeugt die App-Symbole: ein blauer „Blob“ mit zwei Augen, wie die Avatare der Teammates (eigene Zeichnung, keine Fremdgrafiken).
//   desktop/assets/icon.png            Desktop-App (512, transparent)
//   web/public/icon-192.png, icon-512.png   Web-App (transparent)
//   web/public/icon-maskable-512.png   für runde/abgerundete Ausschnitte (Android), mit Rand und dunklem Grund
//   web/public/apple-touch-icon.png    iPhone-Home-Bildschirm (180, dunkler Grund, iOS rundet selbst ab)
//   ios/MyBot/Assets.xcassets/AppIcon.appiconset/icon-1024.png   iPhone-App (1024, dunkler Grund, ohne Alphakanal, sonst lehnt Apple es ab)
// Aufruf: node make-icon.mjs
import { deflateSync } from 'node:zlib'
import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'

const SS = 4 // 4x4 Unterabtastung für glatte Kanten

/** Zeichnet den Blob; `scale` verkleinert ihn (für Ränder), `background` füllt den Hintergrund (sonst transparent). */
function draw(size, { scale = 1, background = null } = {}) {
  const pixels = Buffer.alloc(size * size * 4)
  const r = size * 0.44 * scale
  const inBlob = (x, y) => Math.abs((x - size / 2) / r) ** 3 + Math.abs((y - size / 2) / r) ** 3 <= 1
  const inEye = (x, y, cx, cy) => {
    const a = (-12 * Math.PI) / 180
    const dx = (x - size / 2) / scale + size / 2 - cx
    const dy = (y - size / 2) / scale + size / 2 - cy
    const u = dx * Math.cos(a) + dy * Math.sin(a)
    const v = -dx * Math.sin(a) + dy * Math.cos(a)
    return (u / (size * 0.045)) ** 2 + (v / (size * 0.1)) ** 2 <= 1
  }
  const bg = background ? [parseInt(background.slice(1, 3), 16), parseInt(background.slice(3, 5), 16), parseInt(background.slice(5, 7), 16)] : null

  for (let py = 0; py < size; py++) {
    for (let px = 0; px < size; px++) {
      let blob = 0
      let eye = 0
      for (let sy = 0; sy < SS; sy++) {
        for (let sx = 0; sx < SS; sx++) {
          const x = px + (sx + 0.5) / SS
          const y = py + (sy + 0.5) / SS
          if (inBlob(x, y)) {
            blob++
            if (inEye(x, y, size * 0.38, size * 0.42) || inEye(x, y, size * 0.62, size * 0.4)) eye++
          }
        }
      }
      const coverage = blob / (SS * SS)
      const e = blob ? eye / blob : 0
      // Blobfarbe (#1a73e8) und Augenfarbe (#0b1220)
      const color = [Math.round(0x1a * (1 - e) + 0x0b * e), Math.round(0x73 * (1 - e) + 0x12 * e), Math.round(0xe8 * (1 - e) + 0x20 * e)]
      const o = (py * size + px) * 4
      if (bg) {
        for (let k = 0; k < 3; k++) pixels[o + k] = Math.round(bg[k] * (1 - coverage) + color[k] * coverage)
        pixels[o + 3] = 255
      } else if (coverage > 0) {
        pixels[o] = color[0]
        pixels[o + 1] = color[1]
        pixels[o + 2] = color[2]
        pixels[o + 3] = Math.round(coverage * 255)
      }
    }
  }
  return pixels
}

// --- minimaler PNG-Encoder ---
const crcTable = Array.from({ length: 256 }, (_, n) => {
  let c = n
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
  return c >>> 0
})
const crc32 = (buf) => {
  let c = 0xffffffff
  for (const b of buf) c = crcTable[(c ^ b) & 0xff] ^ (c >>> 8)
  return (c ^ 0xffffffff) >>> 0
}
const chunk = (type, data) => {
  const len = Buffer.alloc(4)
  len.writeUInt32BE(data.length)
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data])
  const crc = Buffer.alloc(4)
  crc.writeUInt32BE(crc32(body))
  return Buffer.concat([len, body, crc])
}
function encodePng(size, pixels, { opaque = false } = {}) {
  const channels = opaque ? 3 : 4
  const header = Buffer.alloc(13)
  header.writeUInt32BE(size, 0)
  header.writeUInt32BE(size, 4)
  header[8] = 8 // Bit-Tiefe
  header[9] = opaque ? 2 : 6 // RGB oder RGBA
  const raw = Buffer.alloc((size * channels + 1) * size)
  for (let y = 0; y < size; y++)
    for (let x = 0; x < size; x++) pixels.copy(raw, y * (size * channels + 1) + 1 + x * channels, (y * size + x) * 4, (y * size + x) * 4 + channels)
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', header),
    chunk('IDAT', deflateSync(raw, { level: 9 })),
    chunk('IEND', Buffer.alloc(0)),
  ])
}

const root = join(import.meta.dirname, '..')
const DARK = '#101011'
const icons = [
  ['desktop/assets/icon.png', 512, {}],
  ['web/public/icon-192.png', 192, {}],
  ['web/public/icon-512.png', 512, {}],
  ['web/public/icon-maskable-512.png', 512, { scale: 0.68, background: DARK }],
  ['web/public/apple-touch-icon.png', 180, { scale: 0.86, background: DARK }],
  ['ios/MyBot/Assets.xcassets/AppIcon.appiconset/icon-1024.png', 1024, { scale: 0.86, background: DARK, opaque: true }],
]
for (const [file, size, options] of icons) {
  const target = join(root, file)
  mkdirSync(dirname(target), { recursive: true })
  const png = encodePng(size, draw(size, options), { opaque: !!options.opaque })
  writeFileSync(target, png)
  console.log(file, png.length, 'Bytes')
}
