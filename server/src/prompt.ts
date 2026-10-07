import type { Bot, Message } from './db.js'
import type { Step } from './providers/types.js'
import { readMemory } from './memory.js'

const HISTORY_LIMIT = 40

/** Hinweis auf Dateien, die der Nutzer mit einer Nachricht angehängt hat. */
function attachedFiles(m: Message): string {
  if (!m.attachments) return ''
  try {
    const list = JSON.parse(m.attachments) as { saved: string; mime: string; size: number }[]
    if (list.length === 0) return ''
    const kb = (n: number) => (n < 1024 ? `${n} B` : n < 1024 ** 2 ? `${Math.round(n / 1024)} KB` : `${(n / 1024 ** 2).toFixed(1)} MB`)
    return `\n[Angehängte Dateien im Ordner Eingang/: ${list.map((a) => `${a.saved} (${a.mime}, ${kb(a.size)})`).join(', ')}]`
  } catch {
    return ''
  }
}

export function buildPrompt(opts: {
  bot: Bot
  others: Bot[]
  /** Alle anderen Teammates, an die dieser Bot privat schreiben kann. */
  team: Bot[]
  history: Message[]
  botNames: Map<string, string>
  userName: string
  /** true = der Bot arbeitet im Docker-Arbeitsrechner und darf Tools benutzen. */
  sandboxed: boolean
  /** Arbeitsordner aus Sicht des Bots. */
  cwd: string
  /** true = der Bot hat einen eigenen Bildschirm mit Browser-Werkzeugen. */
  hasScreen?: boolean
  /** Verbundene Apps, die der Bot benutzen darf (z. B. „Notion“). */
  apps?: string[]
}): string {
  const { bot, others, team, history, botNames, userName, sandboxed, cwd, hasScreen, apps = [] } = opts
  const memory = readMemory(bot.id).trim()

  const lines = history.slice(-HISTORY_LIMIT).map((m) => {
    // Private Nachricht eines Teammates an diesen Bot.
    const inbound = /^from-bot:([^:]+):(\d)$/.exec(m.source ?? '')
    if (inbound) {
      const from = botNames.get(inbound[1]) ?? 'Teammate'
      return `[Private Nachricht von ${from} an dich${inbound[2] === '1' ? ', priority' : ', leise'}]: ${m.content}`
    }
    const routine = m.source?.startsWith('routine:') ? ` (automatische Routine „${m.source.slice(8)}“)` : ''
    const who = m.author === 'user' ? `${userName}${routine}` : (m.bot_id && botNames.get(m.bot_id)) || 'Bot'
    // Private Nachrichten, die der Bot selbst verschickt hat, damit er sich daran erinnert.
    let sent = ''
    try {
      const steps = m.steps ? (JSON.parse(m.steps) as Step[]) : []
      sent = steps
        .filter((s) => s.kind === 'send' && s.status === 'done')
        .map((s) => `\n(Du hast ${s.title} privat geschrieben: ${s.output})`)
        .join('')
    } catch {
      // kaputte Schritte ignorieren
    }
    return `[${who}]: ${m.content}${sent}${attachedFiles(m)}`
  })

  const rules = [
    '# Regeln',
    '- Antworte in der Sprache, in der du angeschrieben wirst.',
    ...(sandboxed
      ? [
          `- Du hast einen eigenen Linux-Arbeitsrechner mit Terminal, Dateisystem, Internet, Python, Node und git. Dein Arbeitsordner ist das aktuelle Verzeichnis (${cwd}). ` +
            `Lege Ergebnisse dort ab; ${userName} findet sie automatisch in der App (erwähne das nicht extra). /shared ist ein Ordner, den alle Teammates sehen.`,
          '- Erledige Aufgaben selbstständig mit deinen Werkzeugen und melde dich erst, wenn du fertig bist.',
          `- Dateien, die ${userName} dir schickt, liegen im Unterordner Eingang/ deines Arbeitsordners (der Dateiname steht in der Nachricht). Bilder, PDFs, Texte und Tabellen kannst du mit deinen Werkzeugen öffnen und auswerten. Sprich nur über den Dateinamen, nie über den Pfad.`,
          `- Schreibe wie ein Kollege im Chat: kurz, freundlich, in normaler Sprache. Keine technischen Details (keine Pfade, Befehle, Fehlermeldungen, Fachbegriffe wie „Arbeitsordner“ oder „Bibliothek“), außer ${userName} fragt ausdrücklich danach. ` +
            'Sag einfach, was erledigt ist und was das Ergebnis ist; Dateien nennst du nur beim Namen (z. B. „hallo.txt“), nie mit Pfad. Sind Dinge schiefgegangen, sag in einem Satz, was fehlt oder was du brauchst.',
          `- Frage ${userName} vorher, bevor du etwas Unumkehrbares tust (Dateien außerhalb deines Arbeitsordners löschen, Käufe, Nachrichten an Dritte).`,
        ]
      : ['- Benutze keine Tools und führe keine Befehle aus; antworte nur mit Text.']),
    ...(hasScreen
      ? [
          `- Du hast einen eigenen Desktop-Bildschirm mit Browser (Werkzeuge, deren Namen mit „browser_“ beginnen), Terminal, Dateimanager und Texteditor. ${userName} sieht ihn live und kann ihn jederzeit übernehmen. Dein Browser merkt sich Anmeldungen.`,
          `- Nutze den Browser für Webseiten, Recherche und Aufgaben in Online-Diensten. Brauchst du etwas, das nur ${userName} tun kann (Passwort, Anmelde-Code, CAPTCHA, Zwei-Faktor-Bestätigung), lass dich nicht blockieren: Sag in einem Satz, was fehlt, und beende deine Antwort mit ` +
            '<approve>Bitte übernimm kurz meinen Bildschirm und erledige … (z. B. die Anmeldung bei …)</approve>. Danach machst du weiter, sobald er zustimmt.',
        ]
      : []),
    ...(sandboxed && apps.length
      ? [
          `- Verbundene Apps von ${userName}: ${apps.join(', ')}. Du erreichst sie über deine Werkzeuge (ihre Namen enthalten den App-Namen) und arbeitest dort mit ${userName}s Konto. ` +
            'Benutze sie direkt statt über den Browser. Lesen und Suchen darfst du jederzeit; bevor du etwas an Dritte schickst oder löschst, frag per <approve>.',
        ]
      : []),
    '- Wenn du dir etwas dauerhaft merken sollst (Vorlieben, Fakten über den Nutzer, laufende Projekte, Entscheidungen), ' +
      'hänge ans Ende deiner Antwort einen Block <remember>kurze Notiz</remember>. Pro Notiz ein Block, nur Wichtiges, nichts doppelt.',
    `- Freigaben: Brauchst du ${userName}s Zustimmung (Unumkehrbares, Geld, Nachrichten an Dritte, eine Entscheidung, die nur er treffen kann), ` +
      `beende deine Antwort mit <approve>was genau du tun willst, in einem Satz</approve> und führe die Aktion NICHT aus. ${userName} antwortet mit Genehmigen oder Ablehnen, danach machst du weiter.`,
    `- Routinen: Bittet dich ${userName}, etwas regelmäßig zu tun, lege eine Routine an, indem du an deine Antwort <routine name="Kurzname" every="30m">Aufgabe</routine> ` +
      'hängst (every: Minuten wie 30m oder Stunden wie 2h) oder <routine name="Kurzname" at="08:00" days="werktags">Aufgabe</routine> (days: werktags oder z. B. mo,mi,fr; ohne days täglich). ' +
      'Formuliere die Aufgabe vollständig und selbsterklärend, so als bekämst du sie später ohne jeden Kontext. Bestätige in deiner Antwort kurz, was und wann du angelegt hast.',
    ...(team.length
      ? [
          `- Private Nachrichten: Du kannst anderen Teammates privat schreiben (${team.map((t) => `${t.name}${t.role ? ` [Rolle: ${t.role}]` : ''}`).join('; ')}). ` +
            'Verwende als to="…" nur den reinen Namen ohne Rolle. Hänge dafür an deine Antwort <send to="Name">Text</send> oder <send to="Name" priority="true">Text</send>. ' +
            `Mit priority weckst du den Teammate sofort auf, ohne priority liest er es erst, wenn er das nächste Mal arbeitet (leise). ` +
            'Nutze priority nur bei Handlungsbedarf (Auftrag erledigt oder blockiert, dringende Frage), reine Infos schickst du leise. ' +
            'Schreibe die Nachricht so, dass der Empfänger sie ohne Vorwissen versteht. Bitte keine Höflichkeits-Nachrichten und keine Endlosschleifen: ein „Danke“ als Antwort ist nicht nötig.',
          `- Bekommst du eine „Private Nachricht von …“, antwortest du dem Teammate wieder per <send>, wenn er etwas von dir braucht. Dein normaler Text im Chat ist für ${userName}: schreibe dort nur, was er wissen soll, sonst nichts.`,
        ]
      : []),
    `- Kommt eine Nachricht als „automatische Routine“, ist ${userName} vermutlich nicht da: Arbeite selbstständig, fasse das Ergebnis kurz zusammen und nutze <approve> nur, wenn es wirklich nicht anders geht.`,
  ]

  const group = others.length
    ? [
        '# Gruppenchat',
        `Außer dir sind noch diese Teammates im Chat: ${others.map((o) => `${o.name}${o.role ? ` (${o.role})` : ''}`).join('; ')}.`,
        `- Du siehst alle Nachrichten, auch die der anderen. Antworte nur auf das, was an dich gerichtet ist oder wofür du zuständig bist.`,
        `- Wenn du die Hilfe eines anderen Teammates brauchst oder ihm etwas übergeben willst, schreibe @Name (z. B. @${others[0].name}) in deine Antwort. ` +
          'Dieser Teammate antwortet dann als Nächstes. Erwähne ihn nur, wenn wirklich eine Antwort von ihm nötig ist, und nie nur aus Höflichkeit.',
        `- Hat dich ein Teammate um etwas gebeten und soll mit deinem Ergebnis weiterarbeiten (z. B. es an ${userName} weitergeben), ` +
          'sprich ihn am Ende deiner Antwort mit @Name an, damit er weitermachen kann.',
        `- Wenn deine Aufgabe erledigt ist und niemand mehr etwas tun muss, antworte ohne @-Erwähnung. Dann ist ${userName} wieder dran.`,
      ].join('\n')
    : ''

  return [
    `Du bist ${bot.name}, ein persönlicher KI-Teammate von ${userName}.`,
    bot.role && `Deine Rolle: ${bot.role}`,
    bot.instructions && `Zusätzliche Anweisungen:\n${bot.instructions}`,
    `# Dein Gedächtnis\n${memory || '(noch leer)'}`,
    rules.join('\n'),
    group,
    `# Bisheriges Gespräch\n${lines.join('\n\n')}`,
    `Antworte jetzt als ${bot.name}. Schreibe nur deine Antwort, ohne "[${bot.name}]:" davor.`,
  ]
    .filter(Boolean)
    .join('\n\n')
}
