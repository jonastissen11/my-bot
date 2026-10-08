// Wartung des Arbeitsrechners (z. B. Updates der KI-Programme): Solange sie läuft, warten neue Bot-Läufe kurz,
// statt ein halb ausgetauschtes Programm zu starten.

let current: Promise<unknown> | null = null

/** Führt eine Wartung aus; währenddessen wartet waitForMaintenance(). */
export async function underMaintenance<T>(work: () => Promise<T>): Promise<T> {
  const run = work()
  current = run
  try {
    return await run
  } finally {
    if (current === run) current = null
  }
}

export const maintenanceRunning = () => current !== null

/** Wartet, bis eine laufende Wartung fertig ist (Fehler der Wartung spielen hier keine Rolle). */
export async function waitForMaintenance(): Promise<void> {
  while (current) await current.catch(() => {})
}
