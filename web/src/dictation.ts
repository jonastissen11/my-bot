/**
 * Aufnahme fürs Diktieren: nimmt über das Mikrofon auf und wandelt die Aufnahme in eine WAV-Datei (16 kHz, mono),
 * die die Spracherkennung im Arbeitsrechner direkt versteht. So braucht der Server keine Umwandlung (ffmpeg).
 */
export const MAX_SECONDS = 5 * 60
const RATE = 16_000

/** Mikrofon-Aufnahme geht nur über HTTPS (oder localhost) und nur in Browsern mit MediaRecorder. */
export const canDictate = () => typeof window !== 'undefined' && !!navigator.mediaDevices?.getUserMedia && typeof MediaRecorder !== 'undefined'

export interface Recording {
  /** Beendet die Aufnahme und liefert sie als WAV. */
  stop: () => Promise<Blob>
  /** Bricht ab, ohne etwas zu liefern. */
  cancel: () => void
  /** Aktuelle Lautstärke 0…1, für die Anzeige. */
  level: () => number
}

export async function startRecording(): Promise<Recording> {
  let stream: MediaStream
  try {
    stream = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true } })
  } catch (e) {
    const name = (e as DOMException).name
    if (name === 'NotAllowedError' || name === 'SecurityError')
      throw new Error(
        window.mybotDesktop
          ? 'Kein Zugriff aufs Mikrofon. Klick noch einmal aufs Mikrofon und wähle „Erlauben“. Hilft das nicht: in den Windows-Einstellungen unter Datenschutz → Mikrofon den Zugriff für Desktop-Apps erlauben.'
          : 'Kein Zugriff aufs Mikrofon. Erlaube es in den Einstellungen des Browsers (Schloss-Symbol neben der Adresse).',
      )
    if (name === 'NotFoundError') throw new Error('Kein Mikrofon gefunden.')
    throw new Error(`Mikrofon nicht verfügbar: ${(e as Error).message}`)
  }

  const recorder = new MediaRecorder(stream)
  const chunks: Blob[] = []
  recorder.ondataavailable = (e) => e.data.size > 0 && chunks.push(e.data)
  recorder.start()

  // Lautstärke für die Anzeige
  const ctx = new AudioContext()
  const analyser = ctx.createAnalyser()
  analyser.fftSize = 512
  ctx.createMediaStreamSource(stream).connect(analyser)
  const samples = new Float32Array(analyser.fftSize)

  const release = () => {
    stream.getTracks().forEach((t) => t.stop())
    ctx.close().catch(() => {})
  }

  return {
    level: () => {
      analyser.getFloatTimeDomainData(samples)
      let sum = 0
      for (const s of samples) sum += s * s
      return Math.min(1, Math.sqrt(sum / samples.length) * 4)
    },
    cancel: () => {
      recorder.onstop = null
      if (recorder.state !== 'inactive') recorder.stop()
      release()
    },
    stop: () =>
      new Promise<Blob>((resolve, reject) => {
        recorder.onstop = () => {
          release()
          toWav(new Blob(chunks, { type: recorder.mimeType })).then(resolve, reject)
        }
        recorder.stop()
      }),
  }
}

/** Dekodiert die Aufnahme (webm/opus oder mp4, je nach Browser), rechnet sie auf 16 kHz mono um und verpackt sie als WAV. */
async function toWav(blob: Blob): Promise<Blob> {
  const decodeCtx = new AudioContext()
  let decoded: AudioBuffer
  try {
    decoded = await decodeCtx.decodeAudioData(await blob.arrayBuffer())
  } catch {
    throw new Error('Die Aufnahme ließ sich nicht lesen. Versuch es bitte nochmal.')
  } finally {
    decodeCtx.close().catch(() => {})
  }
  const length = Math.ceil(Math.min(decoded.duration, MAX_SECONDS) * RATE)
  if (length < RATE / 4) throw new Error('Die Aufnahme war zu kurz.')
  const offline = new OfflineAudioContext(1, length, RATE)
  const source = offline.createBufferSource()
  source.buffer = decoded
  source.connect(offline.destination)
  source.start()
  const pcm = (await offline.startRendering()).getChannelData(0)

  const out = new DataView(new ArrayBuffer(44 + pcm.length * 2))
  const text = (at: number, s: string) => [...s].forEach((c, i) => out.setUint8(at + i, c.charCodeAt(0)))
  text(0, 'RIFF')
  out.setUint32(4, 36 + pcm.length * 2, true)
  text(8, 'WAVE')
  text(12, 'fmt ')
  out.setUint32(16, 16, true) // Größe des fmt-Blocks
  out.setUint16(20, 1, true) // PCM
  out.setUint16(22, 1, true) // mono
  out.setUint32(24, RATE, true)
  out.setUint32(28, RATE * 2, true) // Bytes pro Sekunde
  out.setUint16(32, 2, true) // Bytes pro Wert
  out.setUint16(34, 16, true) // Bits pro Wert
  text(36, 'data')
  out.setUint32(40, pcm.length * 2, true)
  pcm.forEach((v, i) => out.setInt16(44 + i * 2, Math.max(-1, Math.min(1, v)) * 0x7fff, true))
  return new Blob([out], { type: 'audio/wav' })
}
