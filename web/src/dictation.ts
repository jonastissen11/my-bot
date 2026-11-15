/**
 * Aufnahme fürs Diktieren: nimmt das Mikrofon roh auf (PCM) und schickt die Sprache als WAV (16 kHz, mono) an die
 * Spracherkennung im Arbeitsrechner. So braucht der Server keine Umwandlung (ffmpeg).
 *
 * Schneller: Längere Aufnahmen gehen schon während des Sprechens in Stücken an den Server, jeweils an einer Sprechpause.
 * Nach dem Beenden muss nur noch das letzte Stück erkannt werden. Stille am Anfang und Ende wird abgeschnitten.
 * Genauer: Jedes Stück bekommt ein Vorwort mit (Namen im Chat und der Text davor), damit whisper Namen kennt und den
 * Zusammenhang behält.
 */
import { api } from './api'

export const MAX_SECONDS = 5 * 60
const RATE = 16_000
/** Ab dieser Länge wird an der nächsten Sprechpause ein Stück abgeschickt. */
const SEGMENT_SECONDS = 8
/** Spätestens hier wird geschnitten, auch ohne Pause (whisper hört ohnehin in 30-Sekunden-Fenstern). */
const MAX_SEGMENT_SECONDS = 25
/** So lange Stille gilt als Sprechpause. */
const PAUSE_SECONDS = 0.6
/** So viel Stille bleibt vor und nach der Sprache stehen, damit kein Wortanfang fehlt. */
const PAD_SECONDS = 0.3
/**
 * Am Handy bleibt das Mikrofon nach einer Aufnahme noch so lange offen, damit nicht jede Aufnahme neu um Erlaubnis
 * fragt. Am iPhone bleibt es offen, bis die App in den Hintergrund geht: Die installierte Web-App merkt sich dort ein
 * „Erlauben“ oft nur bis zum Schließen, so kommt die Frage nur einmal pro Öffnen der App.
 * Geht die App in den Hintergrund, wird das Mikrofon immer sofort freigegeben.
 */
const KEEP_MIC_MS = 3 * 60_000
const isIos = () => /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)

/** Mikrofon-Aufnahme geht nur über HTTPS (oder localhost). */
export const canDictate = () => typeof window !== 'undefined' && !!navigator.mediaDevices?.getUserMedia && typeof AudioContext !== 'undefined'

export interface Recording {
  /** Beendet die Aufnahme und liefert den erkannten Text (alle Stücke zusammen). */
  stop: () => Promise<string>
  /** Bricht ab, ohne etwas zu liefern. */
  cancel: () => void
  /** Aktuelle Lautstärke 0…1, für die Anzeige. */
  level: () => number
  /** Sekunden Stille seit dem letzten Wort; 0, solange noch niemand gesprochen hat (für den Sprachanruf). */
  pause: () => number
}

export interface DictationOptions {
  /** Vorwort für die Erkennung: Namen im Chat und der Text, der schon im Eingabefeld steht. Wird pro Stück neu gelesen. */
  context?: () => { names: string[]; text: string }
}

// ---------- Mikrofon ----------

let mic: { stream: MediaStream; ctx: AudioContext } | null = null
let releaseTimer: ReturnType<typeof setTimeout> | undefined
let recordingNow = false

// In der iPhone-App erlaubt die App das Mikrofon selbst, ohne Nachfrage; dort wird es nach jeder Aufnahme gleich freigegeben.
const keepMic = () => typeof matchMedia !== 'undefined' && matchMedia('(pointer: coarse)').matches && !window.mybotDesktop && !window.mybotIos

function releaseMic() {
  clearTimeout(releaseTimer)
  if (!mic) return
  mic.stream.getTracks().forEach((t) => t.stop())
  mic.ctx.close().catch(() => {})
  mic = null
}

if (typeof document !== 'undefined')
  document.addEventListener('visibilitychange', () => {
    if (document.hidden && !recordingNow) releaseMic()
  })

async function openMic(): Promise<{ stream: MediaStream; ctx: AudioContext }> {
  clearTimeout(releaseTimer)
  if (mic && mic.ctx.state !== 'closed' && mic.stream.getAudioTracks().some((t) => t.readyState === 'live')) {
    await mic.ctx.resume().catch(() => {})
    return mic
  }
  releaseMic()
  let stream: MediaStream
  try {
    stream = await navigator.mediaDevices.getUserMedia({
      audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: true },
    })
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
  const ctx = new AudioContext()
  await ctx.resume().catch(() => {})
  mic = { stream, ctx }
  return mic
}

function doneWithMic() {
  recordingNow = false
  if (keepMic() && !document.hidden && mic) {
    mic.ctx.suspend().catch(() => {}) // spart Akku, bis zur nächsten Aufnahme
    if (!isIos()) releaseTimer = setTimeout(releaseMic, KEEP_MIC_MS)
  } else releaseMic()
}

// ---------- Aufnahme ----------

export async function startRecording(options: DictationOptions = {}): Promise<Recording> {
  const { stream, ctx } = await openMic()
  recordingNow = true
  const rate = ctx.sampleRate
  const source = ctx.createMediaStreamSource(stream)
  // ScriptProcessor ist alt, läuft aber überall (auch Safari am iPhone) und braucht keine Zusatzdatei
  const processor = ctx.createScriptProcessor(4096, 1, 1)
  const mute = ctx.createGain()
  mute.gain.value = 0
  source.connect(processor)
  processor.connect(mute)
  mute.connect(ctx.destination) // ohne Ausgang ruft Chrome den Processor nicht auf

  const segmenter = new Segmenter(rate)
  let lastLevel = 0
  let total = 0
  const texts: string[] = []
  let failure: Error | null = null
  let queue: Promise<void> = Promise.resolve()
  let anySent = false

  // Stücke nacheinander erkennen, damit jedes den Text des vorigen als Vorwort bekommt
  const send = (samples: Samples) => {
    anySent = true
    queue = queue.then(async () => {
      if (failure) return
      try {
        const wav = await toWav(samples, rate)
        const text = await api.dictate(wav, prompt(options, texts))
        if (text) texts.push(text)
      } catch (e) {
        failure = e as Error
      }
    })
  }

  processor.onaudioprocess = (e) => {
    const input = e.inputBuffer.getChannelData(0)
    if (total >= MAX_SECONDS * rate) return
    total += input.length
    lastLevel = rms(input)
    const piece = segmenter.push(input)
    if (piece) send(piece)
  }

  const disconnect = () => {
    processor.onaudioprocess = null
    source.disconnect()
    processor.disconnect()
    mute.disconnect()
    doneWithMic()
  }

  return {
    level: () => Math.min(1, lastLevel * 4),
    pause: () => segmenter.pauseSeconds(),
    cancel: () => {
      failure = new Error('abgebrochen')
      disconnect()
    },
    stop: async () => {
      disconnect()
      if (total < rate / 4) throw new Error('Die Aufnahme war zu kurz.')
      const rest = segmenter.finish(!anySent)
      if (rest) send(rest)
      await queue
      if (failure) throw failure
      return texts.join(' ')
    },
  }
}

/** Vorwort: Namen im Chat, dann der Text davor (schon im Eingabefeld und bisher erkannt), höchstens die letzten 200 Zeichen. */
function prompt(options: DictationOptions, texts: string[]): string {
  const ctx = options.context?.() ?? { names: [], text: '' }
  const before = [ctx.text.trim(), ...texts].filter(Boolean).join(' ')
  const tail = before.length > 200 ? before.slice(-200).replace(/^\S*\s/, '') : before
  const names = ctx.names.filter(Boolean)
  return [names.length ? `${names.join(', ')}.` : '', tail].filter(Boolean).join(' ')
}

/** Rohe Aufnahme-Werte (-1…1) in einem eigenen Puffer. */
type Samples = Float32Array<ArrayBuffer>

const rms = (samples: Float32Array) => {
  let sum = 0
  for (const s of samples) sum += s * s
  return Math.sqrt(sum / samples.length)
}

/**
 * Teilt die Aufnahme an Sprechpausen in Stücke und schneidet Stille am Rand ab. Arbeitet auf Blöcken von wenigen
 * Hundertstelsekunden; ob ein Block Sprache ist, entscheidet die Lautstärke gegenüber dem Grundrauschen.
 */
export class Segmenter {
  private blocks: Samples[] = []
  private speech: boolean[] = []
  private length = 0
  private silentRun = 0
  /** Startet niedrig: Wer sofort losredet, soll nicht als Rauschen gelten. */
  private noise = 0.002
  /** Schon einmal Sprache gehört (bleibt auch nach dem Abschicken eines Stücks). */
  private spoke = false

  constructor(private readonly rate: number) {}

  /** Nimmt einen Block auf; liefert ein fertiges Stück, wenn gerade eine Pause nach genug Sprache kam. */
  push(input: Float32Array): Samples | null {
    const block = new Float32Array(input) // der Browser verwendet den Puffer wieder
    const level = rms(block)
    const isSpeech = level > Math.max(0.005, this.noise * 2.5)
    // Grundrauschen: fällt sofort auf leisere Werte und steigt nur in Blöcken ohne Sprache, so hebt langes Reden es nicht an
    if (level < this.noise) this.noise = level
    else if (!isSpeech) this.noise = this.noise * 0.98 + level * 0.02
    this.blocks.push(block)
    this.speech.push(isSpeech)
    this.length += block.length
    this.silentRun = isSpeech ? 0 : this.silentRun + block.length
    if (isSpeech) this.spoke = true

    // Nur Stücke mit Sprache abschicken; reine Stille sammelt sich bis zum Ende (siehe finish)
    const seconds = this.length / this.rate
    if (seconds < SEGMENT_SECONDS || !this.speech.includes(true)) return null
    if (this.silentRun >= PAUSE_SECONDS * this.rate) {
      // in der Mitte der Pause schneiden
      return this.cut(this.blocks.length - Math.floor(this.blocksIn(this.silentRun) / 2))
    }
    if (seconds >= MAX_SEGMENT_SECONDS) return this.cut(this.quietestRecent())
    return null
  }

  /** Stille seit dem letzten Wort in Sekunden, 0 solange noch nichts gesagt wurde. */
  pauseSeconds(): number {
    return this.spoke ? this.silentRun / this.rate : 0
  }

  /**
   * Liefert den Rest. Ohne erkannte Sprache nichts, außer bei `everything`: Dann geht die ganze Aufnahme an whisper
   * (falls jemand so leise spricht, dass die Lautstärke-Schwelle nichts als Sprache erkennt).
   */
  finish(everything = false): Samples | null {
    if (everything && !this.speech.includes(true)) return this.blocks.length ? concat(this.blocks.splice(0)) : null
    return this.cut(this.blocks.length)
  }

  private blocksIn(samples: number) {
    let count = 0
    for (let i = this.blocks.length - 1, sum = 0; i >= 0 && sum < samples; i--, count++) sum += this.blocks[i].length
    return count
  }

  /** Leisester Block in den letzten 2 Sekunden, als Schnittstelle bei Dauerrede. */
  private quietestRecent() {
    let best = this.blocks.length
    let bestLevel = Infinity
    for (let i = this.blocks.length - 1, sum = 0; i > 0 && sum < 2 * this.rate; i--) {
      sum += this.blocks[i].length
      const level = rms(this.blocks[i])
      if (level < bestLevel) [best, bestLevel] = [i, level]
    }
    return best
  }

  /** Nimmt die ersten `end` Blöcke heraus und gibt ihren Sprachteil (mit etwas Rand) zurück, oder null bei reiner Stille. */
  private cut(end: number): Samples | null {
    const blocks = this.blocks.splice(0, end)
    const speech = this.speech.splice(0, end)
    this.length = this.blocks.reduce((sum, b) => sum + b.length, 0)
    this.silentRun = Math.min(this.silentRun, this.length)
    const first = speech.indexOf(true)
    if (first < 0) return null
    const last = speech.lastIndexOf(true)
    const pad = Math.ceil((PAD_SECONDS * this.rate) / (blocks[0]?.length || 1))
    return concat(blocks.slice(Math.max(0, first - pad), last + pad + 1))
  }
}

function concat(blocks: Samples[]): Samples {
  const out = new Float32Array(blocks.reduce((sum, b) => sum + b.length, 0))
  let at = 0
  for (const b of blocks) {
    out.set(b, at)
    at += b.length
  }
  return out
}

/** Rechnet die Aufnahme auf 16 kHz mono um und verpackt sie als WAV. */
async function toWav(samples: Samples, rate: number): Promise<Blob> {
  let pcm = samples
  if (rate !== RATE) {
    const buffer = new AudioBuffer({ length: samples.length, numberOfChannels: 1, sampleRate: rate })
    buffer.copyToChannel(samples, 0)
    const offline = new OfflineAudioContext(1, Math.ceil((samples.length * RATE) / rate), RATE)
    const source = offline.createBufferSource()
    source.buffer = buffer
    source.connect(offline.destination)
    source.start()
    pcm = (await offline.startRendering()).getChannelData(0)
  }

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

// ---------- Aufnahme zu Mitschrift ----------

/** Sprachmemos und Meeting-Aufnahmen, die der Browser selbst lesen kann. */
export const isAudioFile = (f: { name: string; type: string }) => f.type.startsWith('audio/') || /\.(m4a|mp3|wav|aac|ogg|oga|opus|flac|caf|webm)$/i.test(f.name)
/** Längere Aufnahmen passen am Handy oft nicht in den Speicher. */
export const MAX_FILE_MINUTES = 90
/** So lang wird ein Stück, das am Stück an die Spracherkennung geht (der Server nimmt höchstens 5 Minuten). */
const FILE_CHUNK_SECONDS = 4.5 * 60

/**
 * Macht aus einer Audiodatei eine Mitschrift: Der Browser wandelt sie in 16 kHz mono um (kein ffmpeg nötig), teilt sie an
 * Sprechpausen in Stücke von gut 4 Minuten und schickt sie nacheinander an dieselbe Spracherkennung wie das Diktat.
 * Jedes Stück wird ein Absatz. `onProgress(fertig, gesamt)` meldet den Stand.
 */
export async function transcribeFile(file: File, onProgress: (done: number, total: number) => void, signal?: AbortSignal): Promise<string> {
  const data = await file.arrayBuffer()
  // decodeAudioData rechnet gleich auf die Abtastrate des Kontexts um (hier 16 kHz)
  const decoder = new OfflineAudioContext(1, 1, RATE)
  let audio: AudioBuffer
  try {
    audio = await decoder.decodeAudioData(data)
  } catch {
    throw new Error('Dieses Audioformat kann der Browser nicht lesen. Versuch es mit m4a, mp3 oder wav.')
  }
  if (audio.duration > MAX_FILE_MINUTES * 60) throw new Error(`Die Aufnahme ist länger als ${MAX_FILE_MINUTES} Minuten. Teile sie bitte auf.`)
  const mono = new Float32Array(audio.length)
  for (let c = 0; c < audio.numberOfChannels; c++) {
    const ch = audio.getChannelData(c)
    for (let i = 0; i < ch.length; i++) mono[i] += ch[i] / audio.numberOfChannels
  }

  // An Sprechpausen schneiden, dann zu Stücken von gut 4 Minuten zusammenfassen
  const segmenter = new Segmenter(RATE)
  const pieces: Samples[] = []
  for (let at = 0; at < mono.length; at += 4096) {
    const piece = segmenter.push(mono.subarray(at, Math.min(at + 4096, mono.length)))
    if (piece) pieces.push(piece)
  }
  const rest = segmenter.finish(pieces.length === 0)
  if (rest) pieces.push(rest)
  if (!pieces.length) throw new Error('In der Aufnahme ist keine Sprache zu hören.')
  const chunks: Samples[][] = [[]]
  let length = 0
  for (const p of pieces) {
    if (length + p.length > FILE_CHUNK_SECONDS * RATE && chunks[chunks.length - 1].length) {
      chunks.push([])
      length = 0
    }
    chunks[chunks.length - 1].push(p)
    length += p.length
  }

  const gap = new Float32Array(Math.round(0.4 * RATE))
  const texts: string[] = []
  onProgress(0, chunks.length)
  for (const [i, chunk] of chunks.entries()) {
    if (signal?.aborted) throw new Error('abgebrochen')
    const samples = concat(chunk.flatMap((p, j) => (j ? [gap, p] : [p])) as Samples[])
    const wav = await toWav(samples, RATE)
    const before = texts.join(' ')
    const text = await api.dictate(wav, before.length > 200 ? before.slice(-200).replace(/^\S*\s/, '') : before)
    if (text) texts.push(text)
    onProgress(i + 1, chunks.length)
  }
  return texts.join('\n\n')
}
