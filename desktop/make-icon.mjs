// Erzeugt das App-Symbol (assets/icon.png): ein blauer „Blob“ mit zwei Augen, wie die Avatare der Teammates.
// Eigene Zeichnung ohne Fremdgrafiken; wird nur bei Bedarf neu erzeugt (node make-icon.mjs).
import { deflateSync } from 'node:zlib'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const SIZE = 512
const SS = 4 // 4x4 Unterabtastung für glatte Kanten
const pixels = Buffer.alloc(SIZE * SIZE * 4)

// Superellipse als weicher Blob; Augen als geneigte Ellipsen
const inBlob = (x, y) => {
  const nx = (x - SIZE / 2) / (SIZE * 0.44)
  const ny = (y - SIZE / 2) / (SIZE * 0.44)
  return Math.abs(nx) ** 3 + Math.abs(ny) ** 3 <= 1
}
const inEye = (x, y, cx, cy) => {
  const a = (-12 * Math.PI) / 180
  const dx = x - cx
  const dy = y - cy
  const u = dx * Math.cos(a) + dy * Math.sin(a)
  const v = -dx * Math.sin(a) + dy * Math.cos(a)
  return (u / (SIZE * 0.045)) ** 2 + (v / (SIZE * 0.1)) ** 2 <= 1
}

for (let py = 0; py < SIZE; py++) {
  for (let px = 0; px < SIZE; px++) {
    let blob = 0
    let eye = 0
    for (let sy = 0; sy < SS; sy++) {
      for (let sx = 0; sx < SS; sx++) {
        const x = px + (sx + 0.5) / SS
        const y = py + (sy + 0.5) / SS
        if (inBlob(x, y)) {
          blob++
          if (inEye(x, y, SIZE * 0.38, SIZE * 0.42) || inEye(x, y, SIZE * 0.62, SIZE * 0.4)) eye++
        }
      }
    }
    const total = SS * SS
    const alpha = blob / total
    const o = (py * SIZE + px) * 4
    if (alpha === 0) continue
    // Mischung aus Blobfarbe (#1a73e8) und Augenfarbe (#0b1220)
    const e = blob ? eye / blob : 0
    pixels[o] = Math.round(0x1a * (1 - e) + 0x0b * e)
    pixels[o + 1] = Math.round(0x73 * (1 - e) + 0x12 * e)
    pixels[o + 2] = Math.round(0xe8 * (1 - e) + 0x20 * e)
    pixels[o + 3] = Math.round(alpha * 255)
  }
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
const header = Buffer.alloc(13)
header.writeUInt32BE(SIZE, 0)
header.writeUInt32BE(SIZE, 4)
header[8] = 8 // Bit-Tiefe
header[9] = 6 // RGBA
const raw = Buffer.alloc((SIZE * 4 + 1) * SIZE)
for (let y = 0; y < SIZE; y++) pixels.copy(raw, y * (SIZE * 4 + 1) + 1, y * SIZE * 4, (y + 1) * SIZE * 4)

const png = Buffer.concat([
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
  chunk('IHDR', header),
  chunk('IDAT', deflateSync(raw, { level: 9 })),
  chunk('IEND', Buffer.alloc(0)),
])
const out = join(import.meta.dirname, 'assets')
mkdirSync(out, { recursive: true })
writeFileSync(join(out, 'icon.png'), png)
console.log('icon.png geschrieben:', png.length, 'Bytes')
