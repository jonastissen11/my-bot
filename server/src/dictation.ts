import { CONTAINER, computerReady, computerStatus } from './computer.js'
import { runCli } from './providers/cli.js'

/**
 * Diktierfunktion: Die Oberfläche nimmt Sprache auf und schickt sie als WAV (16 kHz, mono). Die Spracherkennung
 * (whisper.cpp) läuft offline im Arbeitsrechner, es geht also nichts an fremde Dienste und kein Abo-Kontingent verloren.
 */
export const MAX_DICTATION_SECONDS = 5 * 60
/** 16 000 Werte pro Sekunde à 2 Byte, dazu etwas Luft für den Kopf der Datei. */
export const MAX_DICTATION_BYTES = MAX_DICTATION_SECONDS * 16_000 * 2 + 4096
/** Sprache der Aufnahmen („de“, „en“ … oder „auto“ zum Erkennen). */
const LANGUAGE = /^([a-z]{2,3}|auto)$/.test(process.env.DICTATION_LANGUAGE ?? '') ? (process.env.DICTATION_LANGUAGE as string) : 'de'

export class DictationError extends Error {
  constructor(
    message: string,
    readonly status = 503,
  ) {
    super(message)
  }
}

/** Prüft grob, ob die Daten eine WAV-Datei sind (RIFF-Kopf). */
export const isWav = (data: Buffer) => data.length > 44 && data.toString('ascii', 0, 4) === 'RIFF' && data.toString('ascii', 8, 12) === 'WAVE'

/**
 * Räumt die Ausgabe von whisper auf: Zeilen zusammenfügen und Markierungen wie „[BLANK_AUDIO]“ oder „(Musik)“ entfernen,
 * die whisper bei Stille oder Geräuschen statt Text liefert.
 */
export function cleanTranscript(raw: string): string {
  return raw
    .replace(/\[[^\]]*\]|\([^)]*\)|\*[^*]*\*/g, ' ')
    // Typischer Satz, den whisper bei Stille „erfindet“ (aus den Untertiteln, mit denen es trainiert wurde)
    .replace(/Untertitel(ung)? (im Auftrag )?(des|der|von|durch) [^.]*\.?/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

// Immer nur eine Erkennung gleichzeitig, damit der Arbeitsrechner für die Bots nicht ausgebremst wird.
let queue: Promise<unknown> = Promise.resolve()

export function transcribe(wav: Buffer): Promise<string> {
  const job = queue.then(() => run(wav))
  queue = job.catch(() => {})
  return job
}

async function run(wav: Buffer): Promise<string> {
  if (!(await computerReady())) throw new DictationError('Der Arbeitsrechner läuft nicht. Starte ihn im Reiter „Computer“, dann klappt das Diktieren.')
  // Die Aufnahme geht über stdin in eine temporäre Datei im Container und wird danach gleich wieder gelöscht.
  // OMP_WAIT_POLICY=passive: Ohne das warten die Rechen-Threads aktiv aufeinander, was bei ausgelasteter CPU dreimal so lange dauert.
  const script =
    'f=$(mktemp /tmp/diktat-XXXXXX.wav) && cat > "$f" && ' +
    `OMP_WAIT_POLICY=passive whisper-cli -m /opt/whisper/model.bin -l ${LANGUAGE} -t 4 -bs 1 -bo 1 -sns -nt -np -f "$f"; c=$?; rm -f "$f"; exit $c`
  const r = await runCli({ command: 'docker', args: ['exec', '-i', CONTAINER, 'sh', '-c', script], cwd: process.cwd(), stdin: wav })
  if (r.code === 127) {
    throw new DictationError('Im Arbeitsrechner fehlt noch die Spracherkennung. Aktualisiere ihn im Reiter „Computer“ (Knopf „Aktualisieren“).')
  }
  if (r.code !== 0) {
    const status = await computerStatus().catch(() => null)
    if (status?.container !== 'running') throw new DictationError('Der Arbeitsrechner wurde während der Erkennung beendet.')
    throw new DictationError(`Die Spracherkennung ist fehlgeschlagen: ${r.stderr.trim().split('\n').pop() || `Code ${r.code}`}`, 500)
  }
  return cleanTranscript(r.stdout)
}
