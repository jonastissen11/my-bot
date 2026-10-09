import { useEffect, useState } from 'react'
import { createPortal } from 'react-dom'
import { api, type Bot } from './api'
import { ScreenView } from './ComputerTab'
import { SkillIcon } from './Skills'

// „Eine Aufgabe beibringen“ wie bei Grok Bot: große Ansicht vom Bildschirm des Bots. Erst eine kurze Erklärung, dann „Aufnahme
// starten“: roter Rahmen, oben „… schaut zu und lernt“ mit Timer und Stopp. Nach dem Stopp lernt der Bot im Chat daraus.

const time = (ms: number) => `${Math.floor(ms / 60000)}:${String(Math.floor((ms % 60000) / 1000)).padStart(2, '0')}`

export function DemoRecorder({ bot, onClose }: { bot: Bot; onClose: () => void }) {
  const [startedAt, setStartedAt] = useState<number | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [now, setNow] = useState(Date.now())

  // Läuft schon eine Aufnahme (z. B. nach dem Neuladen), dort weitermachen
  useEffect(() => {
    api.demo(bot.id).then((r) => r.demo && setStartedAt(r.demo.startedAt)).catch(() => {})
  }, [bot.id])
  useEffect(() => {
    if (!startedAt) return
    const timer = setInterval(() => setNow(Date.now()), 500)
    return () => clearInterval(timer)
  }, [startedAt])

  const start = async () => {
    setBusy(true)
    setError('')
    try {
      setStartedAt((await api.startDemo(bot.id)).startedAt)
      setNow(Date.now())
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setBusy(false)
    }
  }

  const stop = async (cancel: boolean) => {
    if (!startedAt) return onClose()
    setBusy(true)
    setError('')
    try {
      await api.stopDemo(bot.id, cancel)
      onClose()
    } catch (e) {
      // z. B. leere Aufnahme: sie ist dann schon gelöscht, du kannst neu anfangen
      setError((e as Error).message)
      setStartedAt(null)
      setBusy(false)
    }
  }

  const bar = (
    <>
      <span className="demo-title">
        {startedAt ? <><span className="demo-dot" /> {bot.name} schaut zu und lernt</> : <>Bring {bot.name} eine Aufgabe bei</>}
      </span>
      {error && <span className="demo-error">{error}</span>}
      <span className="grow" />
      {startedAt ? (
        <button className="demo-stop" disabled={busy} onClick={() => stop(false)} title="Aufnahme beenden und daraus lernen">
          <span className="demo-square" /> {busy ? 'Wird ausgewertet …' : time(now - startedAt)}
        </button>
      ) : (
        <button className="demo-start" disabled={busy} onClick={start}>{busy ? 'Startet …' : 'Aufnahme starten'}</button>
      )}
      <button className="demo-close" disabled={busy} onClick={() => stop(true)} title={startedAt ? 'Aufnahme verwerfen' : 'Schließen'} aria-label="Schließen">✕</button>
    </>
  )

  return createPortal(
    <div className="demo-layer">
      <ScreenView bot={bot} demo={{ recording: !!startedAt, bar }} />
      {!startedAt && (
        <div className="demo-intro">
          <span className="skill-badge"><SkillIcon size={24} /></span>
          <strong>Mach die Aufgabe einmal vor</strong>
          <p>
            Starte die Aufnahme und erledige die Aufgabe im Browser von {bot.name}. Danach macht {bot.name} daraus einen Skill, den du mit /name
            jederzeit wieder startest.
          </p>
          <p className="muted">Mitgeschrieben werden Seiten, Klicks, Eingaben und ein Foto pro Schritt; Passwörter nicht. Was außerhalb des Browsers passiert, sieht {bot.name} nicht.</p>
        </div>
      )}
    </div>,
    document.body,
  )
}
