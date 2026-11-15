import { randomUUID } from 'node:crypto'

// Dein Rechner als Arbeitsrechner (über die Windows- oder Mac-App, siehe desktop/device.cjs).
// Die App verbindet sich nur, wenn du es in ihren Einstellungen erlaubt und Ordner freigegeben hast. Sie hält dann einen
// Ereignisstrom offen; My Bot schickt darüber Aufträge und bekommt die Ergebnisse per POST zurück.
// Lesen, Ordner ansehen und Suchen gehen ohne Nachfrage (nur in den freigegebenen Ordnern),
// Schreiben und Öffnen erst nach „Genehmigen“ auf einer Karte im Chat.

export type DeviceAction = 'ordner' | 'lesen' | 'suchen' | 'schreiben' | 'oeffnen'
export const DEVICE_ACTIONS: DeviceAction[] = ['ordner', 'lesen', 'suchen', 'schreiben', 'oeffnen']
/** Diese Aktionen brauchen deine Freigabe. */
export const NEEDS_APPROVAL: DeviceAction[] = ['schreiben', 'oeffnen']

export interface DeviceJob {
  aktion: DeviceAction
  pfad: string
  inhalt?: string
}

export interface DeviceInfo {
  id: string
  name: string
  platform: string
  folders: string[]
  connectedAt: number
}

const JOB_TIMEOUT_MS = 30_000

const devices = new Map<string, DeviceInfo & { send: (job: DeviceJob & { id: string }) => void }>()
const waiting = new Map<string, { resolve: (r: { ok: boolean; text: string }) => void; timer: ReturnType<typeof setTimeout> }>()

const platformName = (p: string) => (p === 'win32' ? 'Windows' : p === 'darwin' ? 'Mac' : 'Linux')

/** Die App hat sich verbunden; die Rückgabe trennt wieder. */
export function connectDevice(info: Omit<DeviceInfo, 'connectedAt'>, send: (job: DeviceJob & { id: string }) => void): () => void {
  const entry = { ...info, connectedAt: Date.now(), send }
  devices.set(info.id, entry)
  return () => {
    if (devices.get(info.id) === entry) devices.delete(info.id)
  }
}

export const connectedDevices = (): DeviceInfo[] => [...devices.values()].map(({ send: _send, ...d }) => d)

/** Für den Bot: welche Rechner da sind und was freigegeben ist. */
export function deviceSummary(): string {
  return connectedDevices()
    .map((d) => `${d.name} (${platformName(d.platform)}), freigegebene Ordner: ${d.folders.join(', ')}`)
    .join('; ')
}

/** Wählt den Rechner: nach Name, sonst den zuletzt verbundenen. */
function pick(name?: string) {
  const all = [...devices.values()].sort((a, b) => b.connectedAt - a.connectedAt)
  const wanted = name?.trim().toLowerCase()
  return (wanted && all.find((d) => d.name.toLowerCase() === wanted || d.name.toLowerCase().includes(wanted))) || all[0]
}

/** Schickt einen Auftrag an den Rechner und wartet auf das Ergebnis (höchstens 30 Sekunden). */
export function runOnDevice(job: DeviceJob, deviceName?: string): Promise<{ ok: boolean; text: string }> {
  const device = pick(deviceName)
  if (!device) return Promise.resolve({ ok: false, text: 'Kein Rechner verbunden. Die Windows- oder Mac-App muss laufen und „Bots dürfen diesen Rechner benutzen“ muss an sein.' })
  const id = randomUUID()
  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      waiting.delete(id)
      resolve({ ok: false, text: `${device.name} hat nicht geantwortet (ausgeschaltet oder im Ruhezustand?).` })
    }, JOB_TIMEOUT_MS)
    waiting.set(id, { resolve, timer })
    try {
      device.send({ ...job, id })
    } catch {
      clearTimeout(timer)
      waiting.delete(id)
      resolve({ ok: false, text: `${device.name} ist nicht mehr verbunden.` })
    }
  })
}

/** Ergebnis von der App. false, wenn niemand (mehr) darauf wartet. */
export function finishJob(id: string, result: { ok?: unknown; text?: unknown }): boolean {
  const w = waiting.get(id)
  if (!w) return false
  clearTimeout(w.timer)
  waiting.delete(id)
  w.resolve({ ok: result.ok === true, text: String(result.text ?? '').slice(0, 220_000) })
  return true
}

/** So steht ein Auftrag auf der Freigabe-Karte. */
export function describeDeviceJob(job: DeviceJob, deviceName?: string): string {
  const where = deviceName ? ` (${deviceName})` : ''
  if (job.aktion === 'schreiben') {
    const preview = (job.inhalt ?? '').length > 600 ? `${job.inhalt!.slice(0, 600)} …` : job.inhalt ?? ''
    return [`Datei auf deinem Rechner speichern${where}`, `Pfad: ${job.pfad}`, '', preview].join('\n')
  }
  if (/^https?:\/\//i.test(job.pfad)) return `Link auf deinem Rechner öffnen${where}: ${job.pfad}`
  if (/^app:/i.test(job.pfad)) return `Programm auf deinem Rechner starten${where}: ${job.pfad.slice(4).trim()}`
  return `Datei auf deinem Rechner öffnen${where}: ${job.pfad}`
}

/** Bericht für den Bot nach Lesen, Suchen oder Ordner ansehen. */
export function deviceReport(job: DeviceJob, result: { ok: boolean; text: string }): string {
  const label = job.aktion === 'suchen' ? `Suche „${job.pfad}“` : `${job.aktion === 'ordner' ? 'Ordner' : 'Lesen'} ${job.pfad || '(erster freigegebener Ordner)'}`
  return `${label} auf Jonas' Rechner${result.ok ? '' : ' fehlgeschlagen'}:\n${result.text}`
}

/** Nur für Tests */
export const resetDevices = () => {
  devices.clear()
  for (const w of waiting.values()) clearTimeout(w.timer)
  waiting.clear()
}
