import { useEffect, useState } from 'react'
import type { Bot, Notice } from './api'
import { Avatar } from './Avatar'

export interface Toast extends Notice {
  id: number
}

/**
 * Hinweise unten rechts, z. B. „Peter ist fertig“, immer mit dem Avatar des Bots. Ein Klick öffnet den Chat.
 * Bei einer Freigabe kann man direkt hier genehmigen oder ablehnen; solche Hinweise bleiben stehen, bis man entscheidet.
 */
export function Toasts(props: {
  toasts: Toast[]
  bots: Bot[]
  onOpen: (t: Toast) => void
  onDismiss: (id: number) => void
  onDecide: (t: Toast, decision: 'approve' | 'reject') => Promise<unknown>
}) {
  const [busy, setBusy] = useState<number | null>(null)

  useEffect(() => {
    const timers = props.toasts.filter((t) => !t.approvalMessageId).map((t) => setTimeout(() => props.onDismiss(t.id), 9000))
    return () => timers.forEach(clearTimeout)
  }, [props.toasts.map((t) => t.id).join()])

  if (props.toasts.length === 0) return null

  const decide = async (t: Toast, decision: 'approve' | 'reject') => {
    setBusy(t.id)
    try {
      await props.onDecide(t, decision)
    } finally {
      setBusy(null)
    }
  }

  return (
    <div className="toasts">
      {props.toasts.map((t) => {
        const bot = props.bots.find((b) => b.id === t.botId)
        return (
          <div key={t.id} className="toast" onClick={() => props.onOpen(t)}>
            {bot && <Avatar bot={bot} size={38} />}
            <div className="toast-text">
              <strong>{t.title}</strong>
              <span>{t.body}</span>
              {t.approvalMessageId && (
                <div className="toast-actions" onClick={(e) => e.stopPropagation()}>
                  <button className="pill-btn on" disabled={busy === t.id} onClick={() => decide(t, 'approve')}>Genehmigen</button>
                  <button className="pill-btn" disabled={busy === t.id} onClick={() => decide(t, 'reject')}>Ablehnen</button>
                </div>
              )}
            </div>
            <button className="icon" onClick={(e) => { e.stopPropagation(); props.onDismiss(t.id) }} title="Schließen">✕</button>
          </div>
        )
      })}
    </div>
  )
}
