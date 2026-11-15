// Antworten vorlesen: über die Sprachausgabe des Geräts (Browser, iPhone, Windows), kostenlos und ohne Server.

/** Kann dieses Gerät vorlesen? */
export const canSpeak = () => typeof window !== 'undefined' && 'speechSynthesis' in window

/** Markdown zu vorlesbarem Text: ohne Code, Links nur mit ihrem Text, Tabellen als Zeilen. */
export function speakableText(markdown: string): string {
  return markdown
    .replace(/```[\s\S]*?```/g, ' (Code) ')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, '')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/https?:\/\/\S+/g, 'Link')
    .replace(/^\s*\|?\s*:?-{3,}.*$/gm, '')
    .replace(/\s*\|\s*/g, ', ')
    .replace(/^#+\s*/gm, '')
    .replace(/^\s*[-*+]\s+(\[[ xX]\]\s*)?/gm, '')
    .replace(/[*_~>#]+/g, '')
    .replace(/\n{2,}/g, '. ')
    .replace(/\s+/g, ' ')
    .trim()
}

/** Bevorzugt eine deutsche Stimme (am iPhone und Mac klingen die „Premium“-/„Enhanced“-Stimmen am besten). */
function germanVoice(): SpeechSynthesisVoice | undefined {
  const voices = speechSynthesis.getVoices().filter((v) => v.lang.toLowerCase().startsWith('de'))
  return voices.find((v) => /premium|enhanced|natural|neural/i.test(v.name)) ?? voices.find((v) => v.localService) ?? voices[0]
}

let current: { id: string; onEnd: () => void } | null = null

/** Liest einen Text vor; ein zweiter Aufruf mit derselben id stoppt. onEnd meldet das Ende (auch beim Stoppen). */
export function toggleSpeak(id: string, markdown: string, onEnd: () => void): boolean {
  if (!canSpeak()) return false
  const wasSame = current?.id === id
  stopSpeaking()
  if (wasSame) return false
  const text = speakableText(markdown)
  if (!text) return false
  const u = new SpeechSynthesisUtterance(text)
  u.lang = 'de-DE'
  const voice = germanVoice()
  if (voice) u.voice = voice
  const done = () => {
    if (current?.id === id) {
      current = null
      onEnd()
    }
  }
  u.onend = done
  u.onerror = done
  current = { id, onEnd }
  speechSynthesis.speak(u)
  return true
}

export function stopSpeaking(): void {
  if (!canSpeak()) return
  const was = current
  current = null
  speechSynthesis.cancel()
  was?.onEnd()
}
