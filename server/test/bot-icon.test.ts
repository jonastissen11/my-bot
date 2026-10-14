import { test } from 'node:test'
import assert from 'node:assert/strict'
import { inflateSync } from 'node:zlib'
import { botIconPng } from '../src/botIcon.ts'
import { SHAPES } from '../src/botLook.ts'

test('Bot-Symbol ist ein PNG mit Figur in der Bot-Farbe und durchsichtigem Rand', () => {
  for (const shape of SHAPES) {
    const png = botIconPng({ id: 'b1', color: '#e5334b', shape: shape.id }, 64)
    assert.deepEqual([...png.subarray(1, 4)], [0x50, 0x4e, 0x47])
    const idat = png.indexOf('IDAT')
    const raw = inflateSync(png.subarray(idat + 4, idat + 4 + png.readUInt32BE(idat - 4)))
    const px = (x: number, y: number) => [...raw.subarray(y * (64 * 4 + 1) + 1 + x * 4, y * (64 * 4 + 1) + 5 + x * 4)]
    assert.equal(px(0, 0)[3], 0, `${shape.id}: Ecke durchsichtig`)
    // Mitte unten zwischen den Augen liegt in jeder Form und hat die Bot-Farbe
    assert.deepEqual(px(32, 45), [0xe5, 0x33, 0x4b, 255], `${shape.id}: Bot-Farbe`)
  }
})
