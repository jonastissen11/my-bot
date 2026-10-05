import { randomInt, timingSafeEqual } from 'node:crypto'

// Kopplungs-Code: Auf dem Handy den langen Schlüssel abzutippen ist unpraktisch. Stattdessen zeigt ein bereits angemeldetes Gerät
// einen 6-stelligen Code, der 5 Minuten gilt und genau einmal funktioniert. Es gibt immer nur einen gültigen Code, und nach
// zu vielen Fehlversuchen wird die Eingabe kurz gesperrt (6 Ziffern lassen sich sonst durchprobieren).

export const PAIR_TTL_MS = 5 * 60_000
const MAX_FAILURES = 5
const LOCK_MS = 60_000

let current: { code: string; expires: number } | null = null
let failures = 0
let lockedUntil = 0

export function createPairCode(now = Date.now()): { code: string; expiresAt: number } {
  const code = String(randomInt(0, 1_000_000)).padStart(6, '0')
  current = { code, expires: now + PAIR_TTL_MS }
  return { code, expiresAt: current.expires }
}

export type PairResult = 'ok' | 'wrong' | 'locked'

/** Prüft einen eingegebenen Code; ein richtiger Code wird dabei verbraucht. */
export function redeemPairCode(input: string | undefined, now = Date.now()): PairResult {
  if (now < lockedUntil) return 'locked'
  const value = (input ?? '').replace(/\s+/g, '')
  const valid = !!current && now < current.expires
  const a = Buffer.from(value.padEnd(6, '-').slice(0, 6))
  const b = Buffer.from(valid ? current!.code : '------')
  if (valid && value.length === 6 && timingSafeEqual(a, b)) {
    current = null
    failures = 0
    return 'ok'
  }
  if (++failures >= MAX_FAILURES) {
    failures = 0
    lockedUntil = now + LOCK_MS
    current = null // nach einer Serie von Fehlversuchen ist der Code verbrannt
  }
  return 'wrong'
}

/** Nur für Tests. */
export function resetPairing() {
  current = null
  failures = 0
  lockedUntil = 0
}
