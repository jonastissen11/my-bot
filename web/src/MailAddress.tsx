import { useEffect, useState } from 'react'
import { api, type Bot } from './api'
import { Icon } from './icons'

// Eigene Mail-Adresse pro Bot, kostenlos: Gmail stellt „du+peter@gmail.com“ in dein Postfach zu. Mit einer Routine
// „Bei neuer Mail“ für genau diese Adresse landen solche Mails direkt beim richtigen Bot.

export function MailAddress({ bot }: { bot: Bot }) {
  const [info, setInfo] = useState<{ address: string | null; routineId?: string | null } | null>(null)
  const [copied, setCopied] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => {
    api.mailAddress(bot.id).then(setInfo).catch(() => setInfo({ address: null }))
  }, [bot.id, bot.name])

  // Ohne verbundenes Gmail gibt es keine Adresse: dann den Abschnitt gar nicht zeigen
  if (!info?.address) return null
  const address = info.address

  const create = async () => {
    setBusy(true)
    setError('')
    try {
      const r = await api.mailRoutine(bot.id)
      setInfo({ address, routineId: r.id })
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setBusy(false)
    }
  }

  return (
    <section>
      <h4>Eigene Mail-Adresse</h4>
      <button
        className="webhook-link"
        title="Adresse kopieren"
        onClick={() => navigator.clipboard?.writeText(address).then(() => {
          setCopied(true)
          setTimeout(() => setCopied(false), 1500)
        })}
      >
        {copied ? <><Icon name="check" size={14} /> Kopiert</> : <><Icon name="copy" size={14} /> {address}</>}
      </button>
      {info.routineId ? (
        <p className="muted">Mails an diese Adresse startet {bot.name} automatisch (Routine „Mails an meine Adresse“).</p>
      ) : (
        <>
          <p className="muted">Mails an diese Adresse landen in deinem Gmail. Mit einer Routine kümmert sich {bot.name} direkt darum.</p>
          <button className="pill-btn" disabled={busy} onClick={create}><Icon name="plus" size={14} /> Routine dafür anlegen</button>
        </>
      )}
      {error && <div className="banner">{error}</div>}
    </section>
  )
}
