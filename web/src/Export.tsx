import { useState } from 'react'
import { createPortal } from 'react-dom'
import { exportUrl } from './api'
import { Icon } from './icons'
import { MarkdownView } from './PageView'

// Chat exportieren: als Textdatei (Markdown) speichern oder drucken bzw. als PDF sichern.
// Für das PDF wird derselbe Text schön gesetzt und der Druckdialog geöffnet („Als PDF sichern“ am Mac und iPhone,
// „Microsoft Print to PDF“ unter Windows).

export function ChatExport({ chatId }: { chatId: string }) {
  const [sheet, setSheet] = useState<string | null>(null)
  const [error, setError] = useState('')

  const printPdf = async () => {
    setError('')
    try {
      const res = await fetch(exportUrl(chatId))
      if (!res.ok) throw new Error(`Fehler ${res.status}`)
      setSheet(await res.text())
      document.body.classList.add('printing-chat')
      // Erst zeichnen lassen, dann drucken
      const done = () => {
        document.body.classList.remove('printing-chat')
        setSheet(null)
      }
      // Safari kehrt sofort aus print() zurück: aufräumen erst, wenn der Druckdialog zu ist
      window.addEventListener('afterprint', done, { once: true })
      setTimeout(() => window.print(), 150)
    } catch (e) {
      setError((e as Error).message)
    }
  }

  return (
    <div className="export-row">
      <a className="pill-btn" href={exportUrl(chatId)} download><Icon name="download" size={14} /> Als Text</a>
      <button className="pill-btn" onClick={printPdf}><Icon name="file" size={14} /> Als PDF</button>
      {error && <span className="quick-error">{error}</span>}
      {sheet !== null && createPortal(<div className="print-sheet"><MarkdownView text={sheet} /></div>, document.body)}
    </div>
  )
}
