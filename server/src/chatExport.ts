import { db, type Chat, type Message } from './db.js'
import type { Attachment } from './uploads.js'

// Chat exportieren: der ganze Verlauf als Markdown-Text (lesbar in jedem Editor, auch als .txt).
// Als PDF druckt die Oberfläche denselben Verlauf (Drucken → „Als PDF sichern“).

/** Nachrichten, die nur für die Bots da sind (Treffer einer Suche, ausgeführte Regeln, Anmeldedaten), nicht exportieren. */
const HIDDEN = /^(auto|lookup|login):/

const stamp = (ms: number) =>
  new Date(ms).toLocaleString('de-DE', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' })

export function exportChat(chatId: string, userName: string): { title: string; markdown: string } | null {
  const chat = db.prepare('SELECT * FROM chats WHERE id = ?').get(chatId) as Chat | undefined
  if (!chat) return null
  const names = new Map((db.prepare('SELECT id, name FROM bots').all() as { id: string; name: string }[]).map((b) => [b.id, b.name]))
  const nameOf = (id: string | null | undefined) => (id && names.get(id)) || 'Bot'
  const rows = db.prepare('SELECT * FROM messages WHERE chat_id = ? ORDER BY created_at, rowid').all(chatId) as unknown as Message[]
  const out = [`# ${chat.title}`, '', `Exportiert am ${stamp(Date.now())} aus My Bot`, '']
  for (const m of rows) {
    if (HIDDEN.test(m.source ?? '') || m.source === 'error') continue
    let who = m.author === 'user' ? userName : nameOf(m.bot_id)
    const task = /^task:(.+)$/.exec(m.source ?? '')
    const reply = /^reply:(.+)$/.exec(m.source ?? '')
    const result = /^result:(.+)$/.exec(m.source ?? '')
    const inbound = /^from-bot:([^:]+):/.exec(m.source ?? '')
    if (task) who = `Auftrag von ${nameOf(task[1])}`
    else if (reply) who = `${nameOf(m.bot_id)} an ${nameOf(reply[1])}`
    else if (result) who = `${nameOf(m.bot_id)} (Ergebnis)`
    else if (inbound) who = `${nameOf(inbound[1])} an ${nameOf(m.bot_id)}`
    else if (m.source?.startsWith('routine:')) who = `Routine „${m.source.slice(8)}“`
    let files: Attachment[] = []
    try {
      files = JSON.parse(m.attachments ?? '[]') as Attachment[]
    } catch {
      // kaputte Angabe: ohne Dateien
    }
    let approval = ''
    try {
      const a = m.approval ? (JSON.parse(m.approval) as { text?: string; status?: string }) : null
      if (a?.text) approval = `> Freigabe (${a.status === 'approved' ? 'genehmigt' : a.status === 'rejected' ? 'abgelehnt' : 'offen'}): ${a.text.replace(/\n/g, '\n> ')}`
    } catch {
      // ohne Freigabe
    }
    const text = m.source?.startsWith('routine:') ? '' : m.content.trim()
    if (!text && !files.length && !approval && !m.source?.startsWith('routine:')) continue
    out.push(`**${who}** · ${stamp(m.created_at)}`, '')
    if (text) out.push(text, '')
    if (approval) out.push(approval, '')
    if (files.length) out.push(`Dateien: ${files.map((f) => f.name).join(', ')}`, '')
    out.push('---', '')
  }
  return { title: chat.title, markdown: out.join('\n').trimEnd() + '\n' }
}

/** Dateiname ohne Zeichen, die Windows oder der Mac nicht mögen. */
export const exportFileName = (title: string) => `${title.replace(/[\\/:*?"<>|\n\r\t]+/g, ' ').replace(/ {2,}/g, ' ').trim().slice(0, 80) || 'Chat'}.md`
