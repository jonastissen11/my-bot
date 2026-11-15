import { useState, type ReactNode } from 'react'

// Code in Bot-Antworten: farbig (kleiner eigener Färber statt einer großen Bibliothek) und mit Kopier-Knopf.

const KEYWORDS = new Set(
  (
    'const let var function return if else for while do switch case break continue new class extends import export from default async await try catch finally throw ' +
    'typeof instanceof in of this super null undefined true false void yield static public private protected interface type enum implements ' +
    'def lambda pass elif with as is not and or None True False print self raise global nonlocal ' +
    'echo then fi done esac local func package go fn mut pub use struct impl match where SELECT FROM WHERE INSERT INTO UPDATE DELETE JOIN ORDER BY GROUP LIMIT'
  ).split(' '),
)

/** Sprachen, in denen „#“ einen Kommentar beginnt. */
const HASH_COMMENT = /^(py|python|sh|bash|shell|zsh|yaml|yml|toml|rb|ruby|r|dockerfile|conf|ini)$/i

const TOKEN = /(\/\*[\s\S]*?\*\/|\/\/[^\n]*|#[^\n]*|"(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*'|`(?:\\.|[^`\\])*`|\b\d+(?:\.\d+)?\b|\b[A-Za-z_]\w*\b)/g

/** Zerlegt Code in farbige Stücke (Kommentare, Texte, Zahlen, Schlüsselwörter). */
export function highlight(code: string, lang = ''): ReactNode[] {
  const out: ReactNode[] = []
  const hash = HASH_COMMENT.test(lang)
  let last = 0
  let i = 0
  for (const m of code.matchAll(TOKEN)) {
    const t = m[0]
    const at = m.index ?? 0
    let cls = ''
    if (t.startsWith('/*') || t.startsWith('//')) cls = lang && hash ? '' : 'tok-c'
    else if (t.startsWith('#')) cls = hash ? 'tok-c' : ''
    else if (/^["'`]/.test(t)) cls = 'tok-s'
    else if (/^\d/.test(t)) cls = 'tok-n'
    else if (KEYWORDS.has(t)) cls = 'tok-k'
    if (!cls) continue
    if (at > last) out.push(code.slice(last, at))
    out.push(<span key={i++} className={cls}>{t}</span>)
    last = at + t.length
  }
  if (last < code.length) out.push(code.slice(last))
  return out
}

/** Ein Code-Block mit Sprache, Farben und „Kopieren“. */
export function CodeBlock({ code, lang }: { code: string; lang: string }) {
  const [copied, setCopied] = useState(false)
  const copy = () => {
    navigator.clipboard?.writeText(code)
    setCopied(true)
    setTimeout(() => setCopied(false), 1200)
  }
  return (
    <div className="code-block">
      <div className="code-head">
        <span>{lang || 'Code'}</span>
        <button type="button" onClick={copy} title="Code kopieren">{copied ? 'Kopiert' : 'Kopieren'}</button>
      </div>
      <pre><code>{highlight(code, lang)}</code></pre>
    </div>
  )
}
