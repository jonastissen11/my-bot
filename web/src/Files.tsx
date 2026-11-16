import { useEffect, useState } from 'react'
import { Icon } from './icons'
import { createPortal } from 'react-dom'
import Markdown from 'react-markdown'
import { formatBytes, previewKind } from './api'

/** Eine Datei für Karte und Vorschau: egal ob aus dem Chat (Upload) oder aus dem Ordner eines Bots. */
export interface FileRef {
  name: string
  url: string
  size: number
  mime?: string
}

/** Textdateien darüber zeigt die Vorschau nicht mehr an (der Browser würde zäh). */
const MAX_TEXT_BYTES = 2 * 1024 * 1024

/** Farbe und Kürzel des Dateisymbols nach Endung. */
function iconOf(name: string): { label: string; color: string } {
  const ext = /\.([^./]+)$/.exec(name)?.[1]?.toLowerCase() ?? ''
  if (ext === 'pdf') return { label: 'PDF', color: '#e5484d' }
  if (['png', 'jpg', 'jpeg', 'gif', 'webp', 'svg'].includes(ext)) return { label: 'BILD', color: '#a855f7' }
  if (['csv', 'tsv', 'xls', 'xlsx', 'ods'].includes(ext)) return { label: ext === 'csv' ? 'CSV' : 'XLS', color: '#30a46c' }
  if (['doc', 'docx', 'odt', 'rtf'].includes(ext)) return { label: 'DOC', color: '#3b82f6' }
  if (['ppt', 'pptx', 'key', 'odp'].includes(ext)) return { label: 'PPT', color: '#f76b15' }
  if (['zip', 'tar', 'gz', '7z', 'rar'].includes(ext)) return { label: 'ZIP', color: '#8d8d93' }
  if (['mp3', 'wav', 'm4a', 'ogg', 'mp4', 'mov', 'webm'].includes(ext)) return { label: 'MEDIA', color: '#d6409f' }
  if (['md', 'markdown'].includes(ext)) return { label: 'MD', color: '#3b82f6' }
  if (['js', 'ts', 'tsx', 'py', 'sh', 'json', 'html', 'css', 'xml', 'yaml', 'yml', 'sql'].includes(ext)) return { label: ext.toUpperCase().slice(0, 4), color: '#6e6e76' }
  return { label: ext ? ext.toUpperCase().slice(0, 4) : 'TXT', color: '#3b82f6' }
}

export function FileIcon({ name, size = 38 }: { name: string; size?: number }) {
  const { label, color } = iconOf(name)
  return (
    <span className="file-icon" style={{ width: size, height: size, background: color, fontSize: size < 32 ? 8 : 10 }} aria-hidden>
      <svg viewBox="0 0 24 24" width={size * 0.42} height={size * 0.42}>
        <path d="M6 2h8l5 5v13a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2z" fill="rgba(255,255,255,.92)" />
        <path d="M14 2v5h5" fill="rgba(0,0,0,.18)" />
      </svg>
      <span>{label}</span>
    </span>
  )
}

/** Karte einer Datei im Chat: Symbol, Name, Größe, Herunterladen. Antippen öffnet die Vorschau. */
export function FileCard({ file, onOpen }: { file: FileRef; onOpen: () => void }) {
  return (
    <div className="file-card" role="button" tabIndex={0} onClick={onOpen} onKeyDown={(e) => e.key === 'Enter' && onOpen()} title="Vorschau öffnen">
      <FileIcon name={file.name} />
      <span className="file-card-text">
        <strong>{file.name}</strong>
        <span className="muted">{formatBytes(file.size)}</span>
      </span>
      <a className="file-card-dl" href={file.url} download={file.name} title="Herunterladen" onClick={(e) => e.stopPropagation()}>
        <DownloadIcon />
      </a>
    </div>
  )
}

const DownloadIcon = () => (
  <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
    <path d="M12 4v11M7 10l5 5 5-5M5 20h14" />
  </svg>
)

/** Große Vorschau über dem Chat: Kopfzeile mit Name, Herunterladen, Schließen; darunter der echte Inhalt. */
export function FilePreview({ file, onClose }: { file: FileRef; onClose: () => void }) {
  const kind = previewKind(file.name, file.mime)
  const [text, setText] = useState<string | null>(null)
  const [error, setError] = useState('')
  const [loaded, setLoaded] = useState(false)
  const textual = kind === 'text' || kind === 'markdown' || kind === 'table'
  const tooBig = textual && file.size > MAX_TEXT_BYTES

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose()
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])

  useEffect(() => {
    if (!textual || tooBig) return
    let alive = true
    fetch(file.url)
      .then(async (r) => {
        if (!r.ok) throw new Error(r.status === 404 ? 'Die Datei gibt es nicht mehr.' : `Fehler ${r.status}`)
        return r.text()
      })
      .then((t) => alive && setText(t))
      .catch((e: Error) => alive && setError(e.message))
    return () => {
      alive = false
    }
  }, [file.url, textual, tooBig])

  const loading = <div className="preview-state">Datei wird geladen…</div>
  let body: React.ReactNode
  if (error) body = <div className="preview-state">{error}</div>
  else if (kind === 'image') {
    body = (
      <div className="preview-media">
        {!loaded && loading}
        <img src={file.url} alt={file.name} onLoad={() => setLoaded(true)} onError={() => setError('Das Bild lässt sich nicht anzeigen.')} hidden={!loaded} />
      </div>
    )
  } else if (kind === 'pdf') body = <iframe className="preview-pdf" src={file.url} title={file.name} />
  else if (kind === 'none' || tooBig) {
    body = (
      <div className="preview-state">
        <FileIcon name={file.name} size={56} />
        <p>{tooBig ? 'Die Datei ist zu groß für die Vorschau.' : 'Für diese Datei gibt es keine Vorschau.'}</p>
        <a className="pill-btn on" href={file.url} download={file.name}>Herunterladen ({formatBytes(file.size)})</a>
      </div>
    )
  } else if (text === null) body = loading
  else if (kind === 'markdown') body = <div className="preview-markdown"><Markdown>{text}</Markdown></div>
  else if (kind === 'table' && text.trim()) {
    const [head, ...rows] = parseTable(text)
    body = (
      <div className="preview-table">
        <table>
          <thead>
            <tr>{head.map((c, i) => <th key={i}>{c}</th>)}</tr>
          </thead>
          <tbody>
            {rows.map((r, i) => (
              <tr key={i}>{r.map((c, j) => <td key={j}>{c}</td>)}</tr>
            ))}
          </tbody>
        </table>
      </div>
    )
  }
  else {
    const lines = text.replace(/\n$/, '').split('\n')
    body = (
      <div className="preview-code">
        {text === '' ? (
          <div className="preview-state">Die Datei ist leer.</div>
        ) : (
          <table>
            <tbody>
              {lines.map((l, i) => (
                <tr key={i}>
                  <td className="ln">{i + 1}</td>
                  <td>{l || ' '}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    )
  }

  // Als Portal an <body>, damit kein Elternteil (Masken, Transformationen) die Vorschau einsperrt
  return createPortal(
    <div className="preview-layer" onClick={onClose}>
      <div className="preview" role="dialog" aria-label={file.name} onClick={(e) => e.stopPropagation()}>
        <div className="preview-head">
          <FileIcon name={file.name} size={26} />
          <strong>{file.name}</strong>
          <span className="muted">{formatBytes(file.size)}</span>
          <span className="grow" />
          <a className="circle small" href={file.url} download={file.name} title="Herunterladen"><DownloadIcon /></a>
          <button className="circle small" onClick={onClose} title="Schließen" aria-label="Schließen"><Icon name="close" size={16} /></button>
        </div>
        <div className="preview-body">{body}</div>
      </div>
    </div>,
    document.body,
  )
}

/** Liest CSV/TSV (Komma, Semikolon oder Tab; Anführungszeichen erlaubt), höchstens 2000 Zeilen. */
export function parseTable(text: string): string[][] {
  const first = text.split('\n', 1)[0]
  const sep = first.includes('\t') ? '\t' : (first.match(/;/g)?.length ?? 0) > (first.match(/,/g)?.length ?? 0) ? ';' : ','
  const rows: string[][] = []
  let row: string[] = []
  let cell = ''
  let quoted = false
  for (let i = 0; i < text.length && rows.length < 2000; i++) {
    const c = text[i]
    if (quoted) {
      if (c === '"' && text[i + 1] === '"') {
        cell += '"'
        i++
      } else if (c === '"') quoted = false
      else cell += c
    } else if (c === '"' && cell === '') quoted = true
    else if (c === sep) {
      row.push(cell)
      cell = ''
    } else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++
      row.push(cell)
      rows.push(row)
      row = []
      cell = ''
    } else cell += c
  }
  if (cell || row.length) rows.push([...row, cell])
  return rows.filter((r) => r.some((c) => c.trim()))
}

/** Teilt nach Datum auf: Heute, Gestern, Letzte 7 Tage, danach nach Monat. */
export function groupByDate<T>(items: T[], time: (t: T) => number): [string, T[]][] {
  const start = new Date()
  start.setHours(0, 0, 0, 0)
  const today = start.getTime()
  const day = 86_400_000
  const groups = new Map<string, T[]>()
  for (const item of items) {
    const t = time(item)
    const label =
      t >= today
        ? 'Heute'
        : t >= today - day
          ? 'Gestern'
          : t >= today - 6 * day
            ? 'Letzte 7 Tage'
            : new Date(t).toLocaleDateString('de-DE', { month: 'long', year: 'numeric' })
    groups.set(label, [...(groups.get(label) ?? []), item])
  }
  return [...groups]
}
