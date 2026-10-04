/** Zeitpläne für Routinen: entweder ein fester Abstand oder täglich zu einer Uhrzeit (optional nur an bestimmten Wochentagen). */
export type Schedule =
  | { type: 'interval'; minutes: number }
  | { type: 'daily'; time: string; days: number[] } // days: 0 = Sonntag … 6 = Samstag, leer = jeden Tag

const DAY_NAMES = ['So', 'Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa']
const DAY_ALIASES: Record<string, number> = {
  so: 0, sun: 0, sonntag: 0, mo: 1, mon: 1, montag: 1, di: 2, tue: 2, dienstag: 2, mi: 3, wed: 3, mittwoch: 3,
  do: 4, thu: 4, donnerstag: 4, fr: 5, fri: 5, freitag: 5, sa: 6, sat: 6, samstag: 6,
}

export function validateSchedule(s: unknown): Schedule {
  const x = s as Partial<Schedule> | null
  if (x?.type === 'interval') {
    const minutes = Math.floor(Number(x.minutes))
    if (!Number.isFinite(minutes) || minutes < 1 || minutes > 60 * 24 * 7) throw new Error('Intervall: 1 Minute bis 7 Tage')
    return { type: 'interval', minutes }
  }
  if (x?.type === 'daily') {
    if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(String(x.time))) throw new Error('Uhrzeit im Format HH:MM angeben')
    const days = [...new Set((x.days ?? []).map(Number))].filter((d) => Number.isInteger(d) && d >= 0 && d <= 6).sort()
    return { type: 'daily', time: String(x.time), days }
  }
  throw new Error('Unbekannter Zeitplan')
}

/** Nächster Ausführungszeitpunkt nach `from` (lokale Zeit des PCs). */
export function nextRun(schedule: Schedule, from = new Date()): number {
  if (schedule.type === 'interval') return from.getTime() + schedule.minutes * 60_000
  const [h, m] = schedule.time.split(':').map(Number)
  for (let add = 0; add <= 7; add++) {
    const d = new Date(from.getFullYear(), from.getMonth(), from.getDate() + add, h, m, 0, 0)
    if (d.getTime() > from.getTime() && (schedule.days.length === 0 || schedule.days.includes(d.getDay()))) return d.getTime()
  }
  return from.getTime() + 24 * 3_600_000
}

export function describeSchedule(s: Schedule): string {
  if (s.type === 'interval') {
    if (s.minutes % 60 === 0) return s.minutes === 60 ? 'Jede Stunde' : `Alle ${s.minutes / 60} Stunden`
    return s.minutes === 1 ? 'Jede Minute' : `Alle ${s.minutes} Minuten`
  }
  if (s.days.length === 0 || s.days.length === 7) return `Täglich um ${s.time}`
  if (s.days.join() === '1,2,3,4,5') return `Werktags um ${s.time}`
  return `${s.days.map((d) => DAY_NAMES[d]).join(', ')} um ${s.time}`
}

/** Liest die Angaben aus einem <routine>-Tag eines Bots: every="30m" | every="2h" | at="08:00" [days="mo,di" | "werktags"]. */
export function scheduleFromAttrs(attrs: Record<string, string>): Schedule {
  if (attrs.every) {
    const m = /^(\d+)\s*(m|min|h|std)?$/i.exec(attrs.every.trim())
    if (!m) throw new Error(`Ungültiger Abstand: ${attrs.every}`)
    const n = Number(m[1])
    return validateSchedule({ type: 'interval', minutes: /^(h|std)$/i.test(m[2] ?? '') ? n * 60 : n })
  }
  if (attrs.at) {
    const dayText = (attrs.days ?? '').toLowerCase()
    let days: number[] = []
    if (/werktag|mo-fr/.test(dayText)) days = [1, 2, 3, 4, 5]
    else if (dayText && !/täglich|jeden|daily/.test(dayText)) {
      days = dayText.split(/[\s,;]+/).map((d) => DAY_ALIASES[d]).filter((d): d is number => d !== undefined)
    }
    return validateSchedule({ type: 'daily', time: attrs.at.trim(), days })
  }
  throw new Error('Zeitplan fehlt (every= oder at=)')
}
