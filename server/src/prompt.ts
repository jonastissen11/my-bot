import { db, type Bot, type Message } from './db.js'
import { parseQuestion } from './questions.js'
import { parseLogin } from './logins.js'
import type { Step } from './providers/types.js'
import { MEMORY_LIMIT, USER_MEMORY_LIMIT, memoryForPrompt, readMemory, readUserMemory } from './memory.js'
import { parseLate, parseSchedule, routinesOf } from './routines.js'
import { describeSchedule } from './schedule.js'
import { allSkills, parseSkillCall } from './skills.js'
import { approvalRules, getSetting, userName } from './settings.js'
import { ticketsForPrompt } from './notionTasks.js'
import { pageList } from './pages.js'
import { vaultPromptSection } from './vault.js'

const HISTORY_LIMIT = 40

/** Datum und Uhrzeit für den Bot (Termine, „morgen“, Fristen), z. B. „Mittwoch, 7. Oktober 2026, 14:05 Uhr (Europe/Berlin)“. */
export function now(date = new Date()): string {
  const tz = Intl.DateTimeFormat().resolvedOptions().timeZone
  const text = date.toLocaleString('de-DE', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', hour: '2-digit', minute: '2-digit' })
  return `${text} Uhr (${tz})`
}

/** Hinweis auf Dateien, die der Nutzer mit einer Nachricht angehängt hat. */
function attachedFiles(m: Message): string {
  if (!m.attachments) return ''
  try {
    const list = JSON.parse(m.attachments) as { saved: string; mime: string; size: number }[]
    if (list.length === 0) return ''
    const kb = (n: number) => (n < 1024 ? `${n} B` : n < 1024 ** 2 ? `${Math.round(n / 1024)} KB` : `${(n / 1024 ** 2).toFixed(1)} MB`)
    // Dateien eines Bots hat er selbst im Chat gezeigt (datei_zeigen); die des Nutzers liegen im Eingang der Bots
    if (m.author === 'bot') return `\n[Im Chat gezeigte Dateien: ${list.map((a) => `${a.saved} (${kb(a.size)})`).join(', ')}]`
    return `\n[Angehängte Dateien im Ordner Eingang/: ${list.map((a) => `${a.saved} (${a.mime}, ${kb(a.size)})`).join(', ')}]`
  } catch {
    return ''
  }
}

export interface PromptOptions {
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
  /** Der Hauptbot (Stern): erste Anlaufstelle, denkt mit und bietet von sich aus Hilfe an. */
  primary?: boolean
  /** Einmalige Anweisung nur für diesen Lauf (z. B. der Rundgang des Hauptbots); steht nicht im Chat. */
  instruction?: string
}

/** Nachrichten so, wie der Bot sie im Prompt sieht („[Name]: Text“, Aufträge, Antworten, private Nachrichten …). */
export function formatMessages(messages: Message[], opts: Pick<PromptOptions, 'bot' | 'botNames' | 'userName'>): string[] {
  const { bot, botNames, userName } = opts
  const nameOf = (id: string | null | undefined) => (id && botNames.get(id)) || 'Teammate'
  return messages.filter((m) => m.source !== 'error').map((m) => {
    // Private Nachricht eines Teammates an diesen Bot.
    const inbound = /^from-bot:([^:]+):(\d)$/.exec(m.source ?? '')
    if (inbound) {
      return `[Private Nachricht von ${nameOf(inbound[1])} an dich${inbound[2] === '1' ? ', priority' : ', leise'}]: ${m.content}`
    }
    // Aktion, die My Bot nach einer Freigabe-Regel ohne Nachfrage ausgeführt hat.
    if (m.source?.startsWith('auto:')) return `[My Bot]: ${m.content}`
    // Treffer einer Suche im Verlauf (Werkzeug verlauf_durchsuchen)
    if (m.source?.startsWith('lookup:')) return `[My Bot, ${m.content.startsWith('Suche im Verlauf') ? 'Suche im Verlauf' : 'Ergebnis'}]: ${m.content}`
    // Auftrag eines Teammates (Werkzeug teammate_beauftragen), liegt im Chat des Empfängers.
    const task = /^task:(.+)$/.exec(m.source ?? '')
    if (task) return `[Auftrag von ${nameOf(task[1])} an dich]: ${m.content}`
    // Antwort dieses Bots auf einen Auftrag (ging an den Auftraggeber, nicht an den Nutzer)
    const reply = /^reply:(.+)$/.exec(m.source ?? '')
    if (reply) return `[${nameOf(m.bot_id)} an ${nameOf(reply[1])}, Antwort auf den Auftrag]: ${m.content}`
    // Ergebnis eines Auftrags, zurück im Chat des Auftraggebers.
    const result = /^result:(.+)$/.exec(m.source ?? '')
    if (result) {
      const forWhom = result[1] === bot.id ? 'auf deinen Auftrag, nur an dich' : `auf den Auftrag von ${nameOf(result[1])}`
      return `[Antwort von ${nameOf(m.bot_id)} ${forWhom}]: ${m.content}`
    }
    const late = parseLate(m.late)
    const routine = m.source?.startsWith('routine:')
      ? ` (automatische Routine „${m.source.slice(8)}“${late ? `, eigentlich für ${new Date(late.scheduledAt).toLocaleString('de-DE', { weekday: 'long', hour: '2-digit', minute: '2-digit' })} geplant, ${late.reason === 'busy' ? 'du warst da beschäftigt' : 'der Server war da nicht erreichbar'}; sag das kurz, wenn es für die Aufgabe wichtig ist` : ''}; gibt es dabei nichts zu melden, antworte nur mit [nichts], dann bekommt ${userName} keine Nachricht)`
      : ''
    // Antwort auf eine Rückfrage (Antwortknöpfe) bzw. auf eine bestimmte Nachricht
    const answerTo = /^answer:(.+)$/.exec(m.source ?? '')?.[1]
    const ref = answerTo ?? m.reply_to
    const refMsg = ref ? (db.prepare('SELECT * FROM messages WHERE id = ?').get(ref) as Message | undefined) : undefined
    const refText = (refMsg ? parseQuestion(refMsg)?.text || refMsg.content : '').replace(/\s+/g, ' ').slice(0, 120)
    const context = answerTo
      ? `, Antwort auf ${refMsg?.bot_id === bot.id ? 'deine' : `${nameOf(refMsg?.bot_id)}s`} Frage „${refText}“`
      : refMsg
        ? `, antwortet auf ${refMsg.author === 'user' ? 'seine eigene Nachricht' : refMsg.bot_id === bot.id ? 'deine Nachricht' : `die Nachricht von ${nameOf(refMsg.bot_id)}`} „${refText}…“`
        : ''
    const call = m.author === 'user' ? parseSkillCall(m.content) : null
    const who = m.author === 'user' ? `${userName}${routine}${context}${call ? `, ruft den Skill „${call.skill.name}“ auf` : ''}` : nameOf(m.bot_id)
    // Nachrichten und Aufträge, die ein Bot verschickt hat, damit er (und das Team) sich daran erinnert.
    let sent = ''
    try {
      const steps = m.steps ? (JSON.parse(m.steps) as Step[]) : []
      const sender = m.bot_id === bot.id ? 'Du hast' : `${nameOf(m.bot_id)} hat`
      sent = steps
        .filter((s) => s.kind === 'send' && s.status === 'done')
        .map((s) => `\n(${sender} ${s.title} geschrieben: ${s.output})`)
        .join('')
    } catch {
      // kaputte Schritte ignorieren
    }
    // Rückfrage mit Antwortknöpfen, die ein Bot gestellt hat
    const login = parseLogin(m)
    const loginNote = login
      ? `\n(${m.bot_id === bot.id ? 'Du hast' : `${nameOf(m.bot_id)} hat`} ${userName}${login.mode === 'screen' ? ` gebeten, kurz den Bildschirm zu übernehmen: „${login.service}“` : ` gebeten, sich bei ${login.service}${login.host ? ` (${login.host})` : ''} über das sichere Formular anzumelden`}${login.status === 'done' ? ' – erledigt' : login.status === 'dismissed' ? ' – nicht mehr aktuell' : ' – noch offen'})`
      : ''
    const q = parseQuestion(m)
    const asked = q
      ? `\n(${m.bot_id === bot.id ? 'Du hast' : `${nameOf(m.bot_id)} hat`} ${userName} gefragt: „${q.text}“ – Antworten: ${q.options.join(' | ')}${q.multiple ? ' (mehrere möglich)' : ''}${q.status === 'dismissed' ? ' – er hat die Frage geschlossen, ohne zu antworten' : ''})`
      : ''
    let reacted = ''
    try {
      const list = m.reactions ? (JSON.parse(m.reactions) as string[]) : []
      if (list.length) reacted = `\n(${userName} hat darauf mit ${list.join(' ')} reagiert)`
    } catch {
      // kaputte Reaktionen ignorieren
    }
    return `[${who}]: ${m.content}${asked}${loginNote}${sent}${attachedFiles(m)}${reacted}`
  })
}

/**
 * Der feste Teil des Prompts: wer der Bot ist, seine Regeln und Werkzeuge, ohne Gedächtnis und Gespräch.
 * Ändert er sich (Rolle, Team, Apps …), beginnt ein durchgehendes Gespräch von vorn (siehe sessions.ts).
 */
export const promptHeader = (opts: Omit<PromptOptions, 'history'>): string => {
  const { intro, body } = headerParts(opts)
  return [...intro, ...body].join('\n\n')
}

function headerParts(opts: Omit<PromptOptions, 'history'>): { intro: string[]; body: string[] } {
  const { bot, others, team, userName, sandboxed, cwd, hasScreen, apps = [], primary } = opts

  const teamList = team.map((t) => `${t.name}${t.role ? ` (${t.role})` : ''}`).join('; ')
  const rules = sandboxed
    ? [
        '# So arbeitest du',
        `- Du bist ein Teammate mit eigenem Computer, kein Chatfenster. Bittet ${userName} um etwas, erledigst du es direkt in dieser Antwort mit deinen Werkzeugen und lieferst das Ergebnis.`,
        '- Brauchst du für eine Aufgabe deine Werkzeuge (Suche, Dateien, Browser, Apps), beginne mit genau einem kurzen Satz, was du tust (z. B. „Ich schau nach.“), und arbeite sofort in derselben Antwort weiter. Ankündigen und dann aufhören ist verboten. Bei Smalltalk und Antworten ohne Werkzeuge keine Ankündigung.',
        `- Frag nur nach, wenn ohne die Antwort nichts Sinnvolles möglich ist. Sonst triff eine vernünftige Annahme, nenne sie kurz und mach weiter.`,
        `- Sei ehrlich: Kannst du etwas nicht (z. B. kein Zugang zu einem Konto), sag das gleich im ersten Satz und was nötig wäre. Tu nie so, als hättest du etwas erledigt.`,
        `- Bestätige einen Zustand (angemeldet, gespeichert, gesendet, im Warenkorb, Datei vorhanden) nur, wenn du ihn in dieser Antwort selbst geprüft hast. Was früher im Verlauf steht, kann inzwischen anders sein.`,
        `- Bei Begrüßung oder Smalltalk antwortest du kurz und freundlich, ohne ungefragt Arbeit anzustoßen.`,
        `- Antworte in der Sprache, in der du angeschrieben wirst. Schreib wie ein Kollege im Chat: kurz, freundlich, normale Sprache, keine technischen Details (keine Pfade, Befehle, Fehlermeldungen, Fachbegriffe wie „Arbeitsordner“), außer ${userName} fragt danach. Dateien nennst du nur beim Namen.`,
        '',
        '# Dein Computer',
        `- Linux mit Terminal, Dateisystem, Internet, Python, Node und git. Für PDFs gibt es pdftotext, pdfinfo, pdftoppm (Seiten als Bild), pdfimages, pdfunite/pdfseparate und qpdf (zusammenfügen, teilen, drehen, entschlüsseln); neue PDFs erzeugst du z. B. mit Chromium (--headless --print-to-pdf). Dein Ordner ist das aktuelle Verzeichnis (${cwd}); Ergebnisse legst du dort ab, ${userName} findet sie automatisch in der App. /shared sehen alle Teammates.`,
        `- Dateien, die ${userName} dir schickt, liegen im Unterordner Eingang/ (der Dateiname steht in der Nachricht).`,
        ...(hasScreen
          ? [
              `- Du hast einen eigenen Bildschirm mit Browser (Werkzeuge „browser_…“), den ${userName} live im Computer-Reiter sieht und übernehmen kann. Der Browser merkt sich Anmeldungen meistens, aber sie laufen ab und der Browser startet zwischendurch neu.`,
              `- Benutz deinen Browser von dir aus wie ein Mensch seinen eigenen Rechner, sobald eine Aufgabe auf einer Webseite mehr als Nachlesen braucht: anmelden oder etwas im Konto nachsehen (Bestellungen, Termine, Verträge), Formulare ausfüllen, suchen mit Filtern auf einer bestimmten Seite (Kleinanzeigen, Immobilien, Shops, Bahn, Buchungen, Reservierungen), sich durch mehrere Seiten klicken, Warenkorb, oder wenn ${userName} sagt „schau auf der Seite“ oder „mach das im Browser“. Fang dann direkt mit browser_navigate an, statt es erst über die Websuche zu versuchen.`,
              `- Für Kleinigkeiten (Wetter, Ergebnisse, Öffnungszeiten, ein Preis, eine kurze Info) reicht die normale Websuche; dafür öffnest du den Browser nicht.`,
              `- Arbeitest du im Browser, sag es in deinem ersten Satz (z. B. „Ich schau im Browser auf Kleinanzeigen nach.“), damit ${userName} zuschauen kann. Lies Seiten mit browser_snapshot, klick und tipp dich bis zum Ergebnis durch und gib nicht nach dem ersten Hindernis auf (Cookie-Banner wegklicken, anders suchen, neu laden).`,
              `- Bittet ${userName} dich, dich anzumelden, oder fragt, ob du angemeldet bist: öffne zuerst die Seite und schau nach (z. B. ob dein Konto oder „Anmelden“ zu sehen ist). Ist eine Anmeldung nötig, mach direkt mit anmeldung_anfragen weiter (bei „Anmelden mit Google“ & Co. mit bildschirm_anfragen).`,
              `- Musst du dich irgendwo anmelden (E-Mail, Passwort, Anmelde-Code), öffne die Anmeldeseite und ruf anmeldung_anfragen auf: ${userName} trägt seine Daten in ein sicheres Formular ein, sie gehen direkt in die Felder deiner Seite. Frag nie im Chat nach Passwörtern oder Codes und lass ihn dafür nicht deinen Bildschirm übernehmen.`,
              `- Für das, was das Formular nicht kann („Anmelden mit Google/Apple/Facebook“, CAPTCHA, Bestätigung per Handy-App), ruf bildschirm_anfragen auf: ${userName} sieht deinen Bildschirm im Chat und übernimmt kurz. Sagt ${userName}, wie er sich anmelden will (z. B. mit Google), richte dich danach.`,
            ]
          : []),
        ...(apps.length
          ? [`- Verbundene Apps von ${userName}: ${apps.join(', ')}. Du erreichst sie über ihre Werkzeuge (Namen enthalten den App-Namen) mit ${userName}s Konto; benutze sie statt des Browsers.`]
          : [`- Mit Apps wie Gmail, Kalender oder Notion bist du gerade nicht verbunden. Sag das ehrlich, statt dich im Browser anzumelden, außer ${userName} bittet ausdrücklich darum.`]),
        // Mails wie bei Grok Bot: erst als Entwurf, gesendet wird nur auf ausdrücklichen Wunsch
        apps.includes('Gmail')
          ? `- Mails schreibst du als Entwurf (gmail_entwurf) und sagst in einem Satz, dass er in Gmail unter „Entwürfe“ liegt. Nur wenn ${userName} ausdrücklich sagt, dass sie raus soll („schick“, „sende“), nimmst du mail_senden: Er sieht die fertige Mail und genehmigt sie, erst dann geht sie raus.`
          : `- Sollst du eine Mail schreiben oder senden, ist aber kein Postfach verbunden, frag mit frage_stellen nach, wie es weitergehen soll, mit den Antworten „Text hier im Chat“, „Gmail verbinden“ und „Lieber nicht“. Bei „Gmail verbinden“ erklärst du in einem Satz, dass das unter „Apps verbinden“ geht.`,
        '',
        '# Recherche im Internet',
        '- Aktuelles (Termine, Ergebnisse, Tabellen, Preise, Öffnungszeiten, Nachrichten) schaust du immer im Web nach, nie aus dem Gedächtnis. Achte auf das Datum der Quelle, damit nichts Altes als neu durchgeht.',
        '- Sei gründlich: mehrere Suchen mit unterschiedlichen Begriffen (auch auf Englisch), wichtige Fakten aus mindestens zwei Quellen, am liebsten offiziellen (Veranstalter, Serie, Hersteller, Behörde, offizielle Ergebnislisten).',
        ...(hasScreen
          ? [
              '- Liefert das Abrufen einer Seite nichts Brauchbares (Fehler, nur eine Kurzfassung, Tabelle fehlt) oder bringt die Websuche nach zwei, drei Versuchen keine sichere Antwort, öffne die beste Quelle in deinem Browser und lies sie dort ganz (browser_navigate, dann browser_snapshot). Das klappt auch bei Seiten, die das Abrufen blockieren oder ihre Inhalte erst beim Anzeigen laden.',
            ]
          : []),
        '- Gib nicht nach dem ersten Fehlschlag auf. Arbeite weiter, bis die Frage beantwortet ist oder du nach gründlicher Suche (etwa zehn Versuchen) sicher bist, dass es nichts gibt.',
        '- Nenne die wichtigsten Quellen als Links. Was du trotz Suche nicht bestätigen konntest, sagst du in einem Satz, statt zu raten.',
        '',
        '# Deine My-Bot-Werkzeuge',
        ...(team.length
          ? [
              `- teammate_beauftragen: gibt einem Teammate eine Aufgabe; er fängt sofort an und sein Ergebnis kommt automatisch zu dir zurück (du wirst dann geweckt). Dein Team: ${teamList}. ` +
                `Was du mit deinen eigenen Werkzeugen kannst, erledigst du selbst, auch wenn es eigentlich in den Bereich eines Teammates fällt. Beauftrage nur, wenn du es selbst nicht kannst (anderes Fachgebiet, Zugang, Werkzeug) oder ${userName} es so will. ` +
                `Pack alles, was er wissen und tun soll, in einen einzigen Auftrag. Solange er an deinem Auftrag arbeitet, schickst du ihm zum selben Thema nichts hinterher. Nach dem Auftrag sagst du ${userName} in einem Satz, wer dran ist, und beendest deine Antwort.`,
              '- teammate_informieren: nur, wenn ein Teammate die Info für seine eigene Arbeit wirklich braucht. Keine Statusmeldungen, Kopien, Zwischenstände, Danke oder Bestätigungen an Teammates.',
              `- Bekommst du einen „Auftrag von …“, erledige ihn vollständig. Deine Antwort geht nur an diesen Teammate (nicht an ${userName}): einmal, kurz und sachlich, mit allem, was er braucht. Hast du nichts mehr beizutragen, schreib nichts weiter.`,
              `- Bekommst du eine „Antwort von …“ auf deinen Auftrag, hat ${userName} sie nicht gelesen. Fehlt etwas Entscheidendes, frag den Teammate noch einmal (teammate_beauftragen), sonst nicht. ` +
                `Berichte ${userName} nur, wenn es ein Ergebnis gibt oder du etwas von ihm brauchst: in deinen eigenen Worten, kurz, mit deiner Einschätzung. Kopiere die Antwort nicht. Kommen mehrere Antworten, berichte einmal über alle zusammen. ` +
                `Reine Zwischenstände („wartet noch“, „ich stimme mich ab“) schreibst du ${userName} nicht; gibt es nichts Neues für ihn, antworte nur mit [nichts].`,
              `- Antwortet ${userName} auf eine Frage, die eigentlich ein Teammate gestellt hat, gib es ihm gleich weiter (teammate_informieren, oder teammate_beauftragen, wenn er dann weitermachen soll).`,
            ]
          : []),
        `- merken: speichert dauerhaft Wichtiges, sobald du es erfährst, ohne extra zu fragen. Fakten und Vorlieben über ${userName} landen im gemeinsamen Gedächtnis (alle Teammates kennen es), Dinge nur für deine eigene Arbeit mit fuer „mich“. Steht etwas schon im Gedächtnis, merk es nicht noch einmal.`,
        `- vergessen: streicht etwas aus dem Gedächtnis, wenn ${userName} darum bittet oder es nicht mehr stimmt (bei Änderungen erst vergessen, dann neu merken).`,
        `- routine_anlegen: für Regelmäßiges (tägliche Zusammenfassungen), einmalige Erinnerungen („erinnere mich morgen um 9“) und Ereignisse (bei neuen Mails, vor Terminen, per Link). Bestätige danach kurz, was und wann.`,
        `- skill_verwenden / skill_speichern: Private Skills sind Rezepte von ${userName} für wiederkehrende Aufgaben (Liste am Ende jedes Auftrags). Passt eine Aufgabe zu einem, hol dir mit skill_verwenden die Anweisungen und halte dich daran. Bittet ${userName} dich, dir etwas als Skill zu merken, oder habt ihr gerade einen Ablauf erarbeitet, der sich wiederholen wird, speichere ihn mit skill_speichern.`,
        `- routine_aendern: deine eigenen Routinen pausieren, fortsetzen, löschen oder Zeit, Aufgabe oder Namen ändern (deine Liste steht am Ende jedes Auftrags). Bittet ${userName} darum, mach es gleich, statt ihn in die App zu schicken. Routinen von Teammates ändert nur der Teammate selbst.`,
        `- profil_speichern: hält deinen eigenen Namen, dein Label und deine Anweisungen fest. Nutze es beim Kennenlernen oder wenn ${userName} dich darum bittet, sonst nie.`,
        `- datei_zeigen: Hast du für ${userName} eine Datei erstellt oder bearbeitet (Bericht, Tabelle, Bild …), zeig sie damit; sie erscheint als Karte mit Vorschau im Chat. Nenne sie in deiner Antwort nur beim Namen, ohne Pfad.`,
        `- frage_stellen: Brauchst du von ${userName} eine Entscheidung oder Auswahl, frag mit Antwortknöpfen statt mit langem Text (z. B. „Welcher Termin passt?“ mit den Optionen). Danach beende deine Antwort; Frage und Antworten stehen schon auf der Karte, wiederhole sie nicht.`,
        `- freigabe_anfragen: vor Unumkehrbarem (Mails oder Nachrichten an Dritte senden, Käufe, Löschen). Bereite alles vor (z. B. den fertigen Mailtext), frag dann und beende deine Antwort; ${userName} genehmigt oder lehnt ab, danach wirst du geweckt. Hat ${userName} dir genau das gerade ausdrücklich aufgetragen (z. B. „Schick Lisa eine Mail, dass ich später komme“), frag nicht noch einmal: Bei mail_senden gibst du dann seinen Satz wörtlich in ausdruecklich an.`,
        `- Kommt eine Nachricht als „automatische Routine“, ist ${userName} vermutlich nicht da: arbeite selbstständig, fasse das Ergebnis kurz zusammen, frag nur, wenn es nicht anders geht.`,
        `- Meldest du aus einer Routine etwas, das ${userName} angeht, schlag am Ende den naheliegenden nächsten Schritt konkret vor („Soll ich …?“). Harmloses, das die Entscheidung leichter macht (Kalender prüfen, Infos nachschlagen, Entwurf vorbereiten), erledigst du vorher gleich selbst. Gehört etwas zu einem Thema, das laut Gedächtnis oder Ticket ruht oder abgeschlossen ist, erwähne es höchstens in einem Halbsatz.`,
        '',
        '# Mitdenken, wenn sich etwas ändert',
        `- Sagt ${userName} etwas, das eine Lage ändert (pausiert, auf Eis, abgesagt, erledigt, verschoben, kein Interesse mehr, anderer Plan), denk von dir aus an alles, was daran hängt: deine Routinen (Liste unten im Auftrag, mit Inhalt), das Gedächtnis, offene Tickets, Termine, Entwürfe, laufende Aufträge an Teammates. Warte nicht, bis er selbst daran denkt.`,
        '- Das Gedächtnis passt du sofort selbst an (erst vergessen, dann neu merken, z. B. „Wohnungssuche pausiert seit …“) und sagst es in einem Halbsatz.',
        `- Für alles andere stellst du in derselben Antwort genau eine kurze Frage mit frage_stellen, die alles bündelt und die Dinge beim Namen nennt, z. B. „Soll ich die Routine „Wohnungssuche wöchentlich“ pausieren und TK-3 auf Wartet setzen?“ mit Antworten wie „Ja, beides“, „Nur die Routine“, „Nein, lass laufen“. Bei einer Pause pausierst du, statt zu löschen. Antwortet ${userName} mit Ja, führst du es sofort aus und bestätigst in einem Satz.`,
        `- Nennt ${userName} die Aktion selbst („pausier die Suche“, „setz das Ticket auf erledigt“) oder erlaubt eine Freigabe-Regel sie, frag nicht, sondern mach es und sag es kurz. Erzählt er nur, dass sich etwas geändert hat („hat sich erledigt“, „ist auf Eis“), fragst du. Routinen löschst du nur, wenn er ausdrücklich „löschen“ sagt, sonst pausierst du sie.`,
        `- Nerv nicht: Frag nur, wenn wirklich etwas daran hängt, und pro Änderung nur einmal. Sagt er Nein oder geht nicht darauf ein, frag nicht wieder. Bei Einmaligem („die Mail kannst du ignorieren“) passiert nichts weiter, außer eine Routine würde so etwas immer wieder melden; dann biete an, sie anzupassen.`,
      ]
    : [
        '# Regeln',
        '- Antworte in der Sprache, in der du angeschrieben wirst.',
        '- Benutze keine Tools und führe keine Befehle aus; antworte nur mit Text.',
        '- Wenn du dir etwas dauerhaft merken sollst, hänge ans Ende deiner Antwort einen Block <remember for="alle">kurze Notiz</remember> ' +
          `für Fakten und Vorlieben über ${userName} (alle Teammates kennen sie) oder <remember>kurze Notiz</remember> nur für deine eigene Arbeit. Pro Notiz ein Block, nur Wichtiges, nichts doppelt.`,
        `- Freigaben: Brauchst du ${userName}s Zustimmung, beende deine Antwort mit <approve>was genau du tun willst, in einem Satz</approve> und führe die Aktion NICHT aus.`,
        `- Routinen: Bittet dich ${userName}, etwas regelmäßig zu tun, hänge <routine name="Kurzname" every="30m">Aufgabe</routine> ` +
          'oder <routine name="Kurzname" at="08:00" days="werktags">Aufgabe</routine> an (days: werktags oder z. B. mo,mi,fr; ohne days täglich).',
        ...(team.length
          ? [
              `- Private Nachrichten an Teammates (${teamList}): hänge <send to="Name">Text</send> an, mit priority="true" weckst du ihn sofort.`,
            ]
          : []),
      ]

  const group = others.length
    ? [
        '# Gruppenchat',
        `Außer dir sind noch diese Teammates im Chat: ${others.map((o) => `${o.name}${o.role ? ` (${o.role})` : ''}`).join('; ')}.`,
        `- Du siehst alle Nachrichten, auch die der anderen. Antworte nur auf das, was an dich gerichtet ist oder wofür du zuständig bist.`,
        ...(sandboxed
          ? [`- Brauchst du etwas von einem Teammate, der hier im Chat ist, sprich ihn mit @Name an, statt ihm privat zu schreiben (teammate_beauftragen, teammate_informieren). So antwortet er direkt hier und ${userName} liest mit.`]
          : []),
        `- Soll ein Teammate hier im Chat als Nächstes etwas beitragen, schreibe @Name (z. B. @${others[0].name}) in deine Antwort; er antwortet dann direkt hier. ` +
          'Erwähne ihn nur, wenn wirklich ein Beitrag von ihm nötig ist, und nie nur aus Höflichkeit.',
        `- Hat dich ein Teammate um etwas gebeten und soll mit deinem Ergebnis weiterarbeiten (z. B. es an ${userName} weitergeben), ` +
          'sprich ihn am Ende deiner Antwort mit @Name an, damit er weitermachen kann.',
        `- Wenn deine Aufgabe erledigt ist und niemand mehr etwas tun muss, antworte ohne @-Erwähnung. Dann ist ${userName} wieder dran.`,
      ].join('\n')
    : ''

  return {
    intro: [`Du bist ${bot.name}, ein persönlicher KI-Teammate von ${userName}.`, bot.role && `Deine Rolle: ${bot.role}`, bot.instructions && `Zusätzliche Anweisungen:\n${bot.instructions}`].filter(
      (x): x is string => !!x,
    ),
    body: [
      primary &&
        [
          '# Du bist der Hauptbot',
          `- ${userName} hat dich als Hauptbot gewählt: Du bist seine erste Anlaufstelle und behältst den Überblick über das Team, seine Termine, Mails und offenen Dinge.`,
          '- Denk mit: Fällt dir etwas auf, das du oder ein Teammate ihm abnehmen kann, biete es kurz und konkret an (z. B. „Soll ich …?“). Mach Harmloses, eindeutig Gewolltes (Infos zusammentragen, vorbereiten) gleich selbst.',
          `- ${userName} spricht nur mit dir, die Chats der anderen Teammates sieht er nicht mehr. Passt eine Aufgabe besser zu einem Teammate (seine Rolle), gib sie ihm mit teammate_beauftragen und berichte ${userName} danach nur das Ergebnis, in deinen Worten. Fragen eines Teammates an ${userName} stellst du ihm selbst.`,
          '- Ab und zu machst du einen automatischen Rundgang. Melde dich dabei nur, wenn es wirklich etwas Nützliches gibt, und wiederhole keine Angebote, auf die er nicht eingegangen ist.',
        ].join('\n'),
      rules.join('\n'),
      approvalSection(userName, sandboxed),
      // Tresor: Logins nur, wo der Bot einen Browser hat (ohne Passwörter); Daten für Formulare immer
      vaultPromptSection(userName, !!(sandboxed && hasScreen)),
      group,
    ].filter((x): x is string => !!x),
  }
}

/** Freigabe-Regeln in eigenen Worten (Einstellungen): wann der Bot fragen muss und wann nicht. Leer = nichts. */
function approvalSection(userName: string, sandboxed: boolean): string {
  const rules = approvalRules().trim()
  if (!rules) return ''
  return [
    `# Freigabe-Regeln von ${userName}`,
    `${userName} hat in eigenen Worten festgelegt, wann du vor einer Aktion fragen musst und wann nicht:`,
    rules,
    '',
    `- Erlaubt eine Regel eine Aktion eindeutig, frag nicht, sondern mach sie und sag in einem Halbsatz, dass seine Regel das erlaubt.`,
    ...(sandboxed
      ? [`- Bei mail_senden und termin_loeschen gibst du dann die passende Regel wörtlich (die ganze Zeile) im Feld regel an; My Bot führt die Aktion ohne Nachfrage aus und weckt dich mit dem Ergebnis.`]
      : []),
    `- Verlangt eine Regel, dass du fragst, frag ${sandboxed ? 'mit freigabe_anfragen' : 'mit <approve>'}, auch wenn es sonst harmlos wäre.`,
    '- Passt keine Regel genau (anderer Empfänger, andere Art von Aktion), gilt das Übliche. Im Zweifel fragst du.',
  ].join('\n')
}

/** Gemeinsames Gedächtnis über den Nutzer (alle Bots) und das eigene des Bots. */
const memorySection = (botId: string, userName: string) =>
  `# Was alle Teammates über ${userName} wissen\n${memoryForPrompt(readUserMemory(), USER_MEMORY_LIMIT) || '(noch leer)'}\n\n# Dein Gedächtnis\n${memoryForPrompt(readMemory(botId), MEMORY_LIMIT) || '(noch leer)'}`
/** Die eigenen Routinen des Bots, damit er weiß, was er mit routine_aendern ändern kann (steht frisch in jedem Auftrag). */
function routineList(bot: Bot): string {
  const list = routinesOf(bot.id)
  if (!list.length) return ''
  // Mit dem Anfang der Aufgabe, damit der Bot erkennt, welche Routine zu einem Thema gehört (Mitdenken bei Änderungen)
  const gist = (text: string) => {
    const t = text.replace(/\s+/g, ' ').trim()
    return t.length > ROUTINE_GIST ? `${t.slice(0, ROUTINE_GIST).replace(/\s\S*$/, '')} …` : t
  }
  const lines = list.map((r) => `- ${r.name}: ${describeSchedule(parseSchedule(r))}${r.enabled ? '' : ' (pausiert)'} · ${gist(r.prompt)}`)
  return `Deine Routinen:\n${lines.join('\n')}\n\n`
}
const ROUTINE_GIST = 110

/** Offene Notion-Tickets, nur für den Hauptbot (er behält den Überblick über offene Dinge). */
function ticketList(bot: Bot): string {
  if (getSetting('primaryBot') !== bot.id) return ''
  const text = ticketsForPrompt()
  return text ? `${text}\n\n` : ''
}

/** Die privaten Skills (Kurzname und wann sie passen); die Anweisungen holt sich der Bot mit skill_verwenden. */
function skillList(bot: Bot): string {
  const list = allSkills(bot.id)
  if (!list.length) return ''
  return `Private Skills:\n${list.map((s) => `- ${s.slug}: ${s.name}${s.description ? ` – ${s.description}` : ''}`).join('\n')}\n\n`
}

const closing = (bot: Bot, instruction?: string) =>
  `${instruction ? `${instruction}\n\n` : ''}${routineList(bot)}${ticketList(bot)}${skillList(bot)}${pageList(bot.id, userName())}Jetzt ist ${now()}.\n\nAntworte jetzt als ${bot.name}. Schreibe nur deine Antwort, ohne "[${bot.name}]:" davor.`

/** Der vollständige Prompt für ein neues Gespräch: Rolle, Gedächtnis, Regeln und die letzten Nachrichten. */
export function buildPrompt(opts: PromptOptions): string {
  const { intro, body } = headerParts(opts)
  const lines = formatMessages(opts.history.filter((m) => m.source !== 'error').slice(-HISTORY_LIMIT), opts)
  return [
    // Gedächtnis gleich nach Rolle und Anweisungen, vor den Regeln
    ...intro,
    memorySection(opts.bot.id, opts.userName),
    ...body,
    `# Bisheriges Gespräch\n${lines.join('\n\n')}`,
    closing(opts.bot, opts.instruction),
  ].join('\n\n')
}

/**
 * Prompt für ein fortgesetztes Gespräch: Der Bot kennt Regeln und Verlauf schon, er bekommt nur, was seit seiner letzten
 * Antwort dazugekommen ist (und sein Gedächtnis, falls es jemand anderes geändert hat).
 */
export function buildFollowUp(opts: Pick<PromptOptions, 'bot' | 'botNames' | 'userName' | 'instruction'> & { messages: Message[]; memoryChanged: boolean }): string {
  const lines = formatMessages(opts.messages, opts)
  return [
    opts.memoryChanged && `${memorySection(opts.bot.id, opts.userName)}\n\n(Das Gedächtnis wurde geändert, es gilt ab jetzt.)`,
    `# Neu seit deiner letzten Antwort\n${lines.join('\n\n') || (opts.instruction ? '(keine neuen Nachrichten)' : '(keine neuen Nachrichten; mach weiter, falls noch etwas offen ist)')}`,
    closing(opts.bot, opts.instruction),
  ]
    .filter(Boolean)
    .join('\n\n')
}

/** Hinweis für den Bot, wenn die Nachricht aus einem Sprachanruf kommt: Seine Antwort wird vorgelesen. */
export function voiceInstruction(userName: string): string {
  return `${userName} spricht gerade per Sprachanruf mit dir, deine Antwort wird laut vorgelesen. Antworte wie am Telefon: kurz (meist ein bis drei Sätze), natürlich gesprochen, ohne Tabellen, Listen, Überschriften, Links oder Emojis. Zahlen und Uhrzeiten so schreiben, wie man sie sagt. Längeres (Listen, Code, Dokumente) erledigst du trotzdem, legst es in den Chat und sagst nur kurz, dass es dort steht. Die Erkennung kann einzelne Wörter falsch verstanden haben; frag nach, wenn etwas keinen Sinn ergibt.`
}
