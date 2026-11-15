import { useEffect, useState } from 'react'
import { createPortal } from 'react-dom'
import Markdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import { api, type Bot, type Page } from './api'
import { CodeBlock } from './CodeBlock'
import { Avatar } from './Avatar'
import { Icon } from './icons'

// Eine Seite (Bericht, Memo, Dashboard), die ein Bot gebaut hat: groß lesen, selbst bearbeiten, löschen.
// Aktualisiert der Bot sie (z. B. per Routine), steht hier immer der neueste Stand.

const REMARK = [remarkGfm]

/** Markdown wie im Chat, aber ohne @-Erwähnungen: Tabellen, Code, Häkchen-Listen, Links in neuem Fenster. */
export function MarkdownView({ text }: { text: string }) {
  return (
    <Markdown
      remarkPlugins={REMARK}
      urlTransform={(url) => (/^(https?:|mailto:|#)/i.test(url) ? url : '')}
      components={{
        table: ({ children }) => (
          <div className="table-wrap">
            <table>{children}</table>
          </div>
        ),
        pre: ({ children }) => {
          const child = (Array.isArray(children) ? children[0] : children) as { props?: { className?: string; children?: unknown } } | undefined
          const code = String(child?.props?.children ?? '').replace(/\n$/, '')
          const lang = /language-([\w+-]+)/.exec(child?.props?.className ?? '')?.[1] ?? ''
          return <CodeBlock code={code} lang={lang} />
        },
        a: ({ href, children }) => <a href={href} target="_blank" rel="noreferrer">{children}</a>,
      }}
    >
      {text}
    </Markdown>
  )
}

const when = (t: number) => new Date(t).toLocaleString('de-DE', { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })

export function PageView({ pageId, bots, onClose }: { pageId: string; bots: Bot[]; onClose: () => void }) {
  const [page, setPage] = useState<Page | null>(null)
  const [edit, setEdit] = useState<{ title: string; content: string } | null>(null)
  const [error, setError] = useState('')
  const [copied, setCopied] = useState(false)

  useEffect(() => {
    api.page(pageId).then(setPage).catch((e: Error) => setError(e.message))
  }, [pageId])
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && !edit && onClose()
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [edit, onClose])

  const bot = page?.bot_id ? bots.find((b) => b.id === page.bot_id) : undefined
  const save = async () => {
    if (!edit || !page) return
    setError('')
    try {
      setPage(await api.savePage(page.id, edit))
      setEdit(null)
    } catch (e) {
      setError((e as Error).message)
    }
  }
  const remove = async () => {
    if (!page || !confirm(`Seite „${page.title}“ löschen?`)) return
    await api.deletePage(page.id).catch(() => {})
    onClose()
  }
  const copy = () => {
    if (!page) return
    navigator.clipboard?.writeText(`# ${page.title}\n\n${page.content}`)
    setCopied(true)
    setTimeout(() => setCopied(false), 1200)
  }

  return createPortal(
    <div className="overlay page-layer" onMouseDown={(e) => e.target === e.currentTarget && !edit && onClose()}>
      <div className="page-view" role="dialog" aria-label={page?.title ?? 'Seite'}>
        <header className="page-head">
          {bot && <Avatar bot={bot} size={28} />}
          <span className="page-meta grow">
            {edit ? (
              <input className="page-title-input" value={edit.title} onChange={(e) => setEdit({ ...edit, title: e.target.value })} maxLength={80} />
            ) : (
              <strong>{page?.title ?? 'Seite'}</strong>
            )}
            {page && (
              <span className="muted">
                {page.updated_by === 'user' ? 'Von dir bearbeitet' : `Von ${bot?.name ?? 'einem Bot'}`} · {when(page.updated_at)}
              </span>
            )}
          </span>
          {page && !edit && (
            <>
              <button className="icon" title="Bearbeiten" aria-label="Bearbeiten" onClick={() => setEdit({ title: page.title, content: page.content })}><Icon name="pen" /></button>
              <button className="icon" title="Als Text kopieren" aria-label="Als Text kopieren" onClick={copy}><Icon name={copied ? 'check' : 'copy'} /></button>
              <button className="icon" title="Drucken oder als PDF sichern" aria-label="Drucken" onClick={() => window.print()}><Icon name="file" /></button>
              <button className="icon" title="Löschen" aria-label="Löschen" onClick={remove}><Icon name="trash" /></button>
            </>
          )}
          <button className="icon" title="Schließen" aria-label="Schließen" onClick={() => (edit ? setEdit(null) : onClose())}><Icon name="close" /></button>
        </header>
        <div className="page-body">
          {!page && !error && <p className="muted">Lade …</p>}
          {edit ? (
            <textarea className="page-editor" value={edit.content} onChange={(e) => setEdit({ ...edit, content: e.target.value })} />
          ) : (
            page && <article className="page-content"><MarkdownView text={page.content} /></article>
          )}
          {error && <div className="banner">{error}</div>}
        </div>
        {edit && (
          <div className="page-actions">
            <span className="muted grow">Markdown: # Überschrift, **fett**, - Liste, | Tabelle |</span>
            <button className="pill-btn" onClick={() => setEdit(null)}>Abbrechen</button>
            <button className="pill-btn on" onClick={save}>Speichern</button>
          </div>
        )}
      </div>
    </div>,
    document.body,
  )
}
