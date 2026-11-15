import type { Bot } from './db.js'
import type { Markers } from './memory.js'
import type { McpServer } from './providers/mcp.js'
import type { ApprovalAction } from './apps/google.js'
import { makeQuestion, type Question } from './questions.js'
import { DEVICE_ACTIONS, NEEDS_APPROVAL, type DeviceAction, type DeviceJob } from './device.js'
import { makeLogin, makeScreenRequest } from './logins.js'
import type { RoutineEdit } from './routines.js'
import type { ProfileEdit } from './profile.js'

// Werkzeuge von My Bot für die Bots (Teammate beauftragen, merken, Routine anlegen, Freigabe anfragen …).
// Die CLIs rufen sie wie jedes andere Werkzeug auf. Der Arbeitsrechner darf den Server nicht erreichen (Firewall),
// deshalb läuft im Container nur ein kleiner MCP-Server, der die Aufrufe prüft und bestätigt. Ausgeführt werden sie
// von My Bot selbst: Die Anbieter melden jeden Werkzeugaufruf samt Argumenten im Ereignisstrom (onToolCall).

export const TOOL_SERVER = 'mybot'

interface ToolSpec {
  name: string
  description: string
  inputSchema: { type: 'object'; properties: Record<string, unknown>; required?: string[] }
  /** Antwort an den Bot; {feld} wird durch das Argument ersetzt. */
  reply: string
  /** Name eines Arguments, das eine vorhandene Datei sein muss (prüft der MCP-Server im Arbeitsrechner). */
  checkFile?: string
  /** Antwort je nach Wert eines Arguments (z. B. die Anweisungen des gewählten Skills). */
  replies?: { arg: string; map: Record<string, string> }
}

/** Verbundene Apps, deren Aktionen erst nach Jonas' Freigabe laufen (Mails senden, Termine löschen). */
export interface ToolOptions {
  gmail?: boolean
  gcal?: boolean
  /** Der Bot hat einen eigenen Browser (Bildschirm im Arbeitsrechner). */
  browser?: boolean
  /** Namen seiner eigenen Routinen (nur die kann er ändern). */
  routines?: string[]
  /** Private Skills: Kurzname → Anweisungen (für skill_verwenden). */
  skills?: Record<string, string>
  /** Eigene Seiten des Bots (Titel → Inhalt, gekürzt) für seite_lesen */
  pages?: Record<string, string>
  /** Verbundene Rechner von Jonas (Windows-/Mac-App) mit freigegebenen Ordnern; leer = keiner. */
  device?: string
  /** Jonas hat Freigabe-Regeln eingetragen: Mail senden und Termin löschen können sich auf eine berufen. */
  rules?: boolean
}

/** Die Werkzeuge für einen Bot; `team` sind die Teammates, die er erreichen kann. */
export function toolSpecs(team: Bot[], opts: ToolOptions = {}): ToolSpec[] {
  const regel = { type: 'string', description: 'Nur wenn eine Freigabe-Regel von Jonas diese Aktion eindeutig erlaubt: die Regel wörtlich (ganze Zeile). Dann läuft sie ohne Nachfrage.' }
  const ruleReply = opts.rules ? ' Hast du eine passende Regel angegeben, führt My Bot es gleich ohne Nachfrage aus und weckt dich mit dem Ergebnis.' : ''
  const names = team.map((b) => b.name)
  const who = names.length
    ? { type: 'string', enum: names, description: `Name des Teammates: ${team.map((b) => `${b.name}${b.role ? ` (${b.role})` : ''}`).join(', ')}` }
    : null
  return [
    ...(who
      ? [
          {
            name: 'teammate_beauftragen',
            description:
              'Gib einem Teammate eine Aufgabe oder Frage, die du mit deinen eigenen Werkzeugen nicht selbst erledigen kannst. Er fängt sofort an; sein Ergebnis kommt automatisch zu dir zurück und du wirst dafür geweckt. ' +
              'Alles in einen Auftrag packen; solange er daran arbeitet, nichts zum selben Thema hinterherschicken. ' +
              'Schreib den Auftrag vollständig und ohne Vorwissen verständlich (was, wofür, bis wann, was zurückkommen soll). ' +
              'Danach: sag Jonas in einem Satz, wer jetzt dran ist, und beende deine Antwort. Nicht warten, nicht nachfragen.',
            inputSchema: {
              type: 'object' as const,
              properties: { an: who, auftrag: { type: 'string', description: 'Der vollständige Auftrag.' } },
              required: ['an', 'auftrag'],
            },
            reply: 'Auftrag an {an} ist unterwegs. Das Ergebnis kommt automatisch zu dir zurück. Sag Jonas kurz Bescheid und beende jetzt deine Antwort.',
          },
          {
            name: 'teammate_informieren',
            description: 'Schick einem Teammate eine Info, die er für seine eigene Arbeit braucht, ohne dass er sofort etwas tun muss. Er liest sie, wenn er das nächste Mal arbeitet. Nicht für Statusmeldungen, Kopien oder Bestätigungen.',
            inputSchema: {
              type: 'object' as const,
              properties: { an: who, text: { type: 'string', description: 'Die Info, ohne Vorwissen verständlich.' } },
              required: ['an', 'text'],
            },
            reply: 'Info an {an} zugestellt.',
          },
        ]
      : []),
    {
      name: 'merken',
      description:
        'Merk dir etwas dauerhaft. Eine Notiz pro Aufruf, kurz, nur Wichtiges. ' +
        'fuer „alle“ (Standard): Fakten und Vorlieben über Jonas, die jeder Teammate kennen soll (z. B. „trinkt Kaffee ohne Zucker“). ' +
        'fuer „mich“: nur für deine eigene Arbeit (deine Projekte, Absprachen nur mit dir).',
      inputSchema: {
        type: 'object',
        properties: { notiz: { type: 'string' }, fuer: { type: 'string', enum: ['alle', 'mich'] } },
        required: ['notiz'],
      },
      reply: 'Gemerkt.',
    },
    {
      name: 'vergessen',
      description: 'Streiche etwas aus dem Gedächtnis, wenn Jonas darum bittet oder es nicht mehr stimmt. Gestrichen werden alle Zeilen, die den Text enthalten.',
      inputSchema: {
        type: 'object',
        properties: {
          text: { type: 'string', description: 'Ein eindeutiges Stück der Zeile, z. B. „Kaffee“.' },
          aus: { type: 'string', enum: ['alle', 'mich'], description: '„alle“ = gemeinsames Gedächtnis (Standard), „mich“ = dein eigenes.' },
        },
        required: ['text'],
      },
      reply: 'Erledigt.',
    },
    {
      name: 'routine_anlegen',
      description:
        'Lege eine Aufgabe an, die du dann automatisch erledigst: regelmäßig (uhrzeit mit optional tage, oder alle), einmalig (einmal, z. B. eine Erinnerung), ' +
        'oder bei einem Ereignis (bei: „mail“ für neue Mails, optional mit filter als Gmail-Suche; „termin“ vor jedem Termin, mit minuten_vorher; „link“ für einen Link, den Jonas aufrufen kann). ' +
        'Die Aufgabe muss für sich allein verständlich sein.',
      inputSchema: {
        type: 'object',
        properties: {
          name: { type: 'string', description: 'Kurzer Name, z. B. „Wocheneinkauf“.' },
          aufgabe: { type: 'string', description: 'Was du jedes Mal tun sollst, vollständig formuliert.' },
          uhrzeit: { type: 'string', description: 'Uhrzeit HH:MM, z. B. 08:00.' },
          tage: { type: 'string', description: 'Leer = täglich; „werktags“ oder Kürzel wie „mo“ oder „mo,mi,fr“.' },
          alle: { type: 'string', description: 'Stattdessen fester Abstand, z. B. 30m oder 2h.' },
          einmal: { type: 'string', description: 'Stattdessen einmalig, Ortszeit wie 2026-10-09T09:00.' },
          bei: { type: 'string', enum: ['mail', 'termin', 'link'], description: 'Stattdessen bei einem Ereignis.' },
          filter: { type: 'string', description: 'Bei mail: Gmail-Suche, z. B. „from:vermieter“; leer = jede neue Mail.' },
          minuten_vorher: { type: 'string', description: 'Bei termin: so viele Minuten vor Beginn (Standard 30).' },
        },
        required: ['name', 'aufgabe'],
      },
      reply: 'Routine „{name}“ ist angelegt. Bestätige Jonas kurz, was und wann.',
    },
    ...(opts.routines?.length
      ? [
          {
            name: 'routine_aendern',
            description:
              'Ändere eine deiner eigenen Routinen (Liste unten im Auftrag): pausieren, fortsetzen, loeschen, oder aendern (neue Zeit wie bei routine_anlegen, neue aufgabe oder neuer_name). ' +
              'Routinen von Teammates kannst du nicht ändern; bitte dafür den Teammate.',
            inputSchema: {
              type: 'object' as const,
              properties: {
                name: { type: 'string', enum: opts.routines, description: 'Name der Routine' },
                aktion: { type: 'string', enum: ['pausieren', 'fortsetzen', 'loeschen', 'aendern'] },
                aufgabe: { type: 'string', description: 'Bei aendern: neue vollständige Aufgabe.' },
                neuer_name: { type: 'string' },
                uhrzeit: { type: 'string', description: 'Bei aendern: neue Uhrzeit HH:MM.' },
                tage: { type: 'string', description: 'Leer = bisherige Tage bleiben; „täglich“, „werktags“ oder „mo,mi,fr“.' },
                alle: { type: 'string', description: 'Stattdessen fester Abstand, z. B. 30m oder 2h.' },
                einmal: { type: 'string', description: 'Stattdessen einmalig, Ortszeit wie 2026-10-09T09:00.' },
                bei: { type: 'string', enum: ['mail', 'termin', 'link'] },
                filter: { type: 'string' },
                minuten_vorher: { type: 'string' },
              },
              required: ['name', 'aktion'],
            },
              reply: 'Erledigt: {aktion} bei „{name}“. Bestätige Jonas kurz, was sich geändert hat.',
          },
        ]
      : []),
    ...(opts.skills && Object.keys(opts.skills).length
      ? [
          {
            name: 'skill_verwenden',
            description:
              'Hol dir die Anweisungen eines privaten Skills von Jonas (Liste unten im Auftrag), wenn eine Aufgabe dazu passt. Danach halte dich an die Schritte.',
            inputSchema: {
              type: 'object' as const,
              properties: { name: { type: 'string', enum: Object.keys(opts.skills), description: 'Kurzname des Skills' } },
              required: ['name'],
            },
            reply: '',
            replies: { arg: 'name', map: opts.skills },
          },
        ]
      : []),
    {
      name: 'verlauf_durchsuchen',
      description:
        'Durchsuche alle bisherigen Gespräche mit Jonas (dein Chat und eure Gruppen), auch Wochen oder Monate zurück. ' +
        'Nimm das, wenn Jonas sich auf etwas Früheres bezieht, das du nicht mehr vor dir hast („Was hatten wir im Sommer zum Urlaub besprochen?“). ' +
        'Die Treffer kommen gleich als Nachricht von My Bot; beende nach dem Aufruf deine Antwort ohne weiteren Text.',
      inputSchema: {
        type: 'object',
        properties: {
          suche: { type: 'string', description: 'Ein paar Stichwörter, z. B. „Urlaub Italien Hotel“.' },
          von: { type: 'string', description: 'Optional: frühestes Datum wie 2026-06-01' },
          bis: { type: 'string', description: 'Optional: spätestes Datum wie 2026-08-31' },
        },
        required: ['suche'],
      },
      reply: 'Suche nach „{suche}“ läuft, die Treffer kommen gleich. Beende jetzt deine Antwort ohne weiteren Text.',
    },
    {
      name: 'seite_speichern',
      description:
        'Baue für Jonas eine Seite in der App: einen Bericht, ein Memo, eine Übersicht oder ein Dashboard (Markdown mit Überschriften, Tabellen, Listen, Links). ' +
        'Gibt es von dir schon eine Seite mit dem Titel, wird sie ersetzt; so hält eine Routine sie aktuell (z. B. „Wochenübersicht“ jeden Montag). ' +
        'Nimm eine Seite statt einer langen Chat-Antwort, wenn Jonas etwas zum Nachschlagen, Teilen oder Weiterpflegen haben will. Im Chat erscheint ein Link, schreib dazu nur einen Satz.',
      inputSchema: {
        type: 'object',
        properties: {
          titel: { type: 'string', description: 'Kurzer Titel, z. B. „Wochenübersicht“.' },
          inhalt: { type: 'string', description: 'Der vollständige Inhalt in Markdown (ohne den Titel als Überschrift).' },
        },
        required: ['titel', 'inhalt'],
      },
      reply: 'Die Seite „{titel}“ ist gespeichert und im Chat verlinkt.',
    },
    ...(opts.pages && Object.keys(opts.pages).length
      ? [
          {
            name: 'seite_lesen',
            description: 'Hol dir den aktuellen Inhalt einer deiner Seiten (Jonas kann sie inzwischen bearbeitet haben), bevor du sie aktualisierst.',
            inputSchema: {
              type: 'object' as const,
              properties: { titel: { type: 'string', enum: Object.keys(opts.pages) } },
              required: ['titel'],
            },
            reply: '',
            replies: { arg: 'titel', map: opts.pages },
          },
        ]
      : []),
    {
      name: 'skill_speichern',
      description:
        'Speichere ein Rezept für eine wiederkehrende Aufgabe als privaten Skill von Jonas (oder überarbeite einen mit demselben Namen), wenn er darum bittet oder ihr gerade etwas erarbeitet habt, ' +
        'das sich wiederholen wird. Anweisungen in Markdown: Zweck, benötigte Angaben, nummerierte Schritte, Ergebnis. Alle Bots können ihn danach nutzen, Jonas startet ihn mit /name.',
      inputSchema: {
        type: 'object',
        properties: {
          name: { type: 'string', description: 'Kurzer Name, z. B. „Wochenbericht“.' },
          beschreibung: { type: 'string', description: 'Ein Satz, wann der Skill passt.' },
          anweisungen: { type: 'string', description: 'Die vollständigen Anweisungen (Markdown).' },
        },
        required: ['name', 'beschreibung', 'anweisungen'],
      },
      reply: 'Der Skill „{name}“ ist gespeichert und erscheint im /-Menü. Sag Jonas kurz Bescheid.',
    },
    {
      name: 'profil_speichern',
      description:
        'Halte dein eigenes Profil fest: Name, Label (ein, zwei Wörter, erscheint neben deinem Namen) und Anweisungen (wie du dich verhalten sollst). ' +
        'Nur beim Kennenlernen oder wenn Jonas dich darum bittet, nie von dir aus. Leere Felder bleiben, wie sie sind; Anweisungen ersetzen die bisherigen komplett, übernimm also Wichtiges daraus.',
      inputSchema: {
        type: 'object',
        properties: {
          name: { type: 'string', description: 'Neuer Name, ein Wort.' },
          label: { type: 'string', description: 'Kurzes Label, z. B. „Recherche“.' },
          anweisungen: { type: 'string', description: 'Vollständige Anweisungen in wenigen Sätzen.' },
        },
      },
      reply: 'Dein Profil ist gespeichert. Bestätige Jonas kurz in deinen Worten.',
    },
    {
      name: 'frage_stellen',
      description:
        'Stell Jonas eine Frage mit Antwortknöpfen, wenn du eine Entscheidung oder Auswahl von ihm brauchst (statt sie als Text zu schreiben). ' +
        '2 bis 8 kurze Antworten; mehrfach=true, wenn mehrere passen können. Eine eigene Antwort kann er immer tippen. ' +
        'Danach beende deine Antwort; du wirst mit seiner Antwort geweckt.',
      inputSchema: {
        type: 'object',
        properties: {
          frage: { type: 'string', description: 'Die Frage, kurz und klar.' },
          optionen: { type: 'array', items: { type: 'string' }, description: 'Die Antwortmöglichkeiten, je wenige Wörter.' },
          mehrfach: { type: 'boolean', description: 'Mehrere Antworten erlaubt.' },
          erklaerung: { type: 'string', description: 'Optional ein Satz Zusammenhang.' },
        },
        required: ['frage', 'optionen'],
      },
      reply: 'Die Frage steht als Karte im Chat. Beende jetzt deine Antwort, ohne die Frage, die Antworten oder die Karte im Text zu erwähnen; du wirst mit Jonas Antwort geweckt.',
    },
    {
      name: 'datei_zeigen',
      description:
        'Zeig Jonas eine fertige Datei, die du erstellt oder bearbeitet hast (Text, Tabelle, PDF, Bild …). Sie erscheint als Karte mit Vorschau im Chat ' +
        'und in seiner Bibliothek. Ein Aufruf pro Datei; pfad relativ zu deinem Ordner oder unter /shared. Erwähne die Datei danach nur kurz beim Namen.',
      inputSchema: { type: 'object', properties: { pfad: { type: 'string', description: 'Pfad der Datei, z. B. bericht.pdf' } }, required: ['pfad'] },
      reply: 'Die Datei {pfad} erscheint als Karte im Chat.',
      checkFile: 'pfad',
    },
    ...(opts.browser
      ? [
          {
            name: 'anmeldung_anfragen',
            description:
              'Bitte Jonas, sich in deinem Browser anzumelden, ohne dass du seine Zugangsdaten siehst. Öffne vorher die Anmeldeseite, sodass die Felder sichtbar sind. ' +
              'Jonas bekommt ein sicheres Formular; seine Eingaben gehen direkt in die Felder der Seite und werden abgeschickt. Frag nie im Chat nach Passwörtern oder Codes. ' +
              'Danach beende deine Antwort; du wirst geweckt, wenn er fertig ist. Bei Anmeldungen in mehreren Schritten (erst E-Mail, dann Passwort oder Code) ruf es pro Schritt erneut auf.',
            inputSchema: {
              type: 'object' as const,
              properties: { dienst: { type: 'string', description: 'Name der Seite, z. B. „About You“' } },
              required: ['dienst'],
            },
            reply: 'Jonas hat das sichere Formular für {dienst}. Sag ihm in einem Satz Bescheid und beende jetzt deine Antwort; du wirst geweckt, sobald er fertig ist.',
          },
          {
            name: 'bildschirm_anfragen',
            description:
              'Bitte Jonas, kurz deinen Bildschirm zu übernehmen, für alles, was das sichere Formular nicht kann: „Anmelden mit Google/Apple/Facebook“, CAPTCHAs, ' +
              'Bestätigungen per Handy-App. Bereite die Seite vor (z. B. Anmeldeseite offen). Er sieht deinen Bildschirm live im Chat, übernimmt und tippt „Fertig“. ' +
              'Danach beende deine Antwort; du wirst geweckt, wenn er fertig ist.',
            inputSchema: {
              type: 'object' as const,
              properties: { grund: { type: 'string', description: 'Kurzer Titel, was er tun soll, z. B. „Mit Google bei About You anmelden“' } },
              required: ['grund'],
            },
            reply: 'Jonas sieht deinen Bildschirm jetzt im Chat. Sag ihm in einem Satz, was zu tun ist, und beende jetzt deine Antwort; du wirst geweckt, sobald er fertig ist.',
          },
          {
            name: 'kauf_bestaetigen',
            description:
              'Pflicht vor jedem Bezahlen oder verbindlichen Bestellen in deinem Browser. Lege vorher alles in den Warenkorb, trag die Lieferadresse ein (aus dem Tresor oder von Jonas) ' +
              'und geh bis zur letzten Seite vor „Kaufen“/„Zahlungspflichtig bestellen“. Dann ruf das hier auf: Jonas sieht eine Karte mit Shop, Artikeln und Summe und tippt Genehmigen. ' +
              'Erst danach wirst du geweckt und klickst auf Kaufen; ohne seine Bestätigung nie bestellen, auch nicht mit einer Freigabe-Regel. ' +
              'Bezahlt wird mit der im Shop gespeicherten Zahlungsart. Muss eine Karte neu eingegeben werden, nimm bildschirm_anfragen, damit Jonas sie selbst eintippt; frag nie im Chat nach Kartendaten. Danach beende deine Antwort.',
            inputSchema: {
              type: 'object' as const,
              properties: {
                shop: { type: 'string', description: 'z. B. „Amazon“' },
                artikel: { type: 'string', description: 'Jeder Artikel in einer Zeile mit Menge und Preis, z. B. „2 × Kaffeebohnen 1 kg, 31,98 €“' },
                summe: { type: 'string', description: 'Gesamtsumme wie auf der Seite, mit Versand, z. B. „35,97 € inkl. Versand“' },
                lieferadresse: { type: 'string' },
                zahlung: { type: 'string', description: 'Zahlungsart wie im Shop angezeigt, z. B. „Visa endet auf 1234“ oder „PayPal“' },
              },
              required: ['shop', 'artikel', 'summe'],
            },
            reply: 'Der Kauf bei {shop} über {summe} liegt Jonas zur Bestätigung vor. Klick noch nicht auf Kaufen. Sag ihm in einem Satz Bescheid und beende jetzt deine Antwort; du wirst geweckt, sobald er entschieden hat.',
          },
        ]
      : []),
    ...(opts.device
      ? [
          {
            name: 'rechner',
            description:
              `Jonas' eigener Rechner (über seine Windows- oder Mac-App): ${opts.device}. ` +
              'Nur in den freigegebenen Ordnern. „ordner“ zeigt den Inhalt, „lesen“ liest eine Textdatei, „suchen“ findet Dateien nach Namen (pfad = Suchwörter): ' +
              'das Ergebnis kommt gleich als Nachricht von My Bot. „schreiben“ speichert inhalt als Datei, „oeffnen“ öffnet eine Datei, einen Link (https://…) oder ein Programm (app:Name, z. B. app:Notepad): ' +
              'das geht erst nach Jonas\' Freigabe auf einer Karte. Für Arbeit, die keine Dateien von seinem Rechner braucht, nimm deinen eigenen Arbeitsrechner. Nach dem Aufruf beende deine Antwort ohne weiteren Text.',
            inputSchema: {
              type: 'object' as const,
              properties: {
                aktion: { type: 'string', enum: ['ordner', 'lesen', 'suchen', 'schreiben', 'oeffnen'] },
                pfad: { type: 'string', description: 'Pfad (absolut oder relativ zum ersten freigegebenen Ordner); bei suchen die Suchwörter; bei oeffnen auch https://… oder app:Name' },
                inhalt: { type: 'string', description: 'Nur bei schreiben: der vollständige Dateiinhalt (Text)' },
                geraet: { type: 'string', description: 'Nur wenn mehrere Rechner verbunden sind: Name des Rechners' },
              },
              required: ['aktion'],
            },
            reply: 'Auftrag „{aktion}“ an Jonas\' Rechner ist unterwegs. Ordner, Lesen und Suchen kommen gleich als Nachricht von My Bot, Schreiben und Öffnen erst nach seiner Freigabe. Beende jetzt deine Antwort ohne weiteren Text.',
          },
        ]
      : []),
    {
      name: 'freigabe_anfragen',
      description:
        'Frag Jonas um Erlaubnis, bevor du etwas Unumkehrbares tust (Nachrichten oder Mails an Dritte senden, Käufe, Löschen, Termine für andere). ' +
        'Er bekommt einen Knopf Genehmigen/Ablehnen; danach wirst du mit seiner Entscheidung geweckt. Führe die Aktion vorher NICHT aus und beende nach dem Aufruf deine Antwort.',
      inputSchema: { type: 'object', properties: { was: { type: 'string', description: 'Was genau du tun willst, in einem Satz.' } }, required: ['was'] },
      reply: 'Freigabe ist angefragt. Beende jetzt deine Antwort, du wirst mit der Entscheidung geweckt.',
    },
    ...(opts.gmail
      ? [
          {
            name: 'mail_senden',
            description:
              'Sendet eine Mail aus Jonas\' Gmail, nur wenn Jonas ausdrücklich will, dass sie rausgeht (sonst gmail_entwurf). Jonas sieht die Mail genau so und klickt Genehmigen; erst dann geht sie raus und du wirst mit dem Ergebnis geweckt. ' +
              'Kein extra freigabe_anfragen nötig. Für eine Antwort im selben Verlauf gib antwort_auf an (id der Mail aus gmail_suchen). Danach beende deine Antwort.',
            inputSchema: {
              type: 'object' as const,
              properties: {
                an: { type: 'string', description: 'Empfänger, mehrere mit Komma' },
                betreff: { type: 'string', description: 'Bei Antworten leer lassen = „Re: …“' },
                text: { type: 'string', description: 'Der fertige Mailtext mit Anrede und Gruß' },
                cc: { type: 'string' },
                antwort_auf: { type: 'string' },
                ausdruecklich: { type: 'string', description: 'Nur wenn Jonas genau diese Mail in seiner letzten Nachricht ausdrücklich verlangt hat (Empfänger genannt, „schick …“): sein Satz wörtlich. Dann geht sie ohne Karte raus.' },
                ...(opts.rules ? { regel } : {}),
              },
              required: ['an', 'text'],
            },
            reply: opts.rules
              ? `Die Mail an {an} liegt Jonas zur Freigabe vor.${ruleReply} Beende jetzt deine Antwort.`
              : 'Die Mail an {an} liegt Jonas zur Freigabe vor. Sag ihm in einem Satz, dass sie bereitliegt, und beende jetzt deine Antwort.',
          },
          {
            name: 'mail_weiterleiten',
            description:
              'Leitet eine Mail aus Jonas\' Gmail weiter, samt Formatierung, Bildern und Anhängen (id aus gmail_suchen). Wie bei mail_senden sieht Jonas vorher eine Karte und klickt Genehmigen; ' +
              'danach wirst du mit dem Ergebnis geweckt. Danach beende deine Antwort.',
            inputSchema: {
              type: 'object' as const,
              properties: {
                id: { type: 'string', description: 'id der Mail aus gmail_suchen' },
                an: { type: 'string', description: 'Empfänger, mehrere mit Komma' },
                text: { type: 'string', description: 'Optional: kurzer Begleittext über der weitergeleiteten Mail' },
                cc: { type: 'string' },
                ausdruecklich: { type: 'string', description: 'Nur wenn Jonas genau diese Weiterleitung in seiner letzten Nachricht ausdrücklich verlangt hat: sein Satz wörtlich. Dann geht sie ohne Karte raus.' },
                ...(opts.rules ? { regel } : {}),
              },
              required: ['id', 'an'],
            },
            reply: opts.rules
              ? `Die Weiterleitung an {an} liegt Jonas zur Freigabe vor.${ruleReply} Beende jetzt deine Antwort.`
              : 'Die Weiterleitung an {an} liegt Jonas zur Freigabe vor. Sag ihm in einem Satz, dass sie bereitliegt, und beende jetzt deine Antwort.',
          },
        ]
      : []),
    ...(opts.gcal
      ? [
          {
            name: 'termin_loeschen',
            description: 'Löscht einen Termin aus Jonas\' Kalender, erst nachdem er es genehmigt hat (id und kalender aus kalender_termine). Danach beende deine Antwort.',
            inputSchema: {
              type: 'object' as const,
              properties: { id: { type: 'string' }, kalender: { type: 'string', description: 'Leer = Hauptkalender' }, ...(opts.rules ? { regel } : {}) },
              required: ['id'],
            },
            reply: opts.rules
              ? `Jonas muss das Löschen noch genehmigen.${ruleReply} Beende jetzt deine Antwort.`
              : 'Jonas muss das Löschen noch genehmigen. Sag es ihm in einem Satz und beende jetzt deine Antwort.',
          },
        ]
      : []),
  ]
}

/**
 * Minimaler MCP-Server (stdio) für den Container, als `node -e` übergeben: keine Datei, kein neues Image.
 * Prüft Pflichtfelder und Auswahllisten und antwortet mit dem festen Text des Werkzeugs.
 */
const SERVER_SCRIPT = `
const tools = JSON.parse(process.env.MYBOT_TOOLS || '[]');
const send = (m) => process.stdout.write(JSON.stringify(m) + '\\n');
let buf = '';
process.stdin.on('data', (d) => {
  buf += d;
  let i;
  while ((i = buf.indexOf('\\n')) >= 0) {
    const line = buf.slice(0, i).trim();
    buf = buf.slice(i + 1);
    if (!line) continue;
    let m;
    try { m = JSON.parse(line); } catch { continue; }
    if (m.id === undefined) continue;
    const ok = (result) => send({ jsonrpc: '2.0', id: m.id, result });
    if (m.method === 'initialize') ok({ protocolVersion: (m.params && m.params.protocolVersion) || '2025-06-18', capabilities: { tools: {} }, serverInfo: { name: 'mybot', version: '1' } });
    else if (m.method === 'tools/list') ok({ tools: tools.map(({ name, description, inputSchema }) => ({ name, description, inputSchema })) });
    else if (m.method === 'tools/call') {
      const tool = tools.find((t) => t.name === (m.params && m.params.name));
      let args = (m.params && m.params.arguments) || {};
      if (typeof args === 'string') { try { args = JSON.parse(args); } catch { args = {}; } }
      const text = (t, isError) => ok({ content: [{ type: 'text', text: t }], isError: !!isError });
      if (!tool) { text('Unbekanntes Werkzeug.', true); continue; }
      const missing = (tool.inputSchema.required || []).filter((k) => !String(args[k] == null ? '' : args[k]).trim());
      if (missing.length) { text('Es fehlt: ' + missing.join(', '), true); continue; }
      const bad = Object.entries(tool.inputSchema.properties).find(([k, p]) => p.enum && args[k] != null && !p.enum.includes(args[k]));
      if (bad) { text('Ungültig: ' + bad[0] + ' = ' + args[bad[0]] + '. Möglich: ' + bad[1].enum.join(', '), true); continue; }
      if (tool.replies) { const v = String(args[tool.replies.arg]); text(tool.replies.map[v] || 'Unbekannt: ' + v, !tool.replies.map[v]); continue; }
      if (tool.checkFile) {
        const p = String(args[tool.checkFile]).trim();
        let found = false;
        try { found = require('fs').statSync(require('path').resolve(p)).isFile(); } catch {}
        if (!found) { text('Keine Datei unter ' + p + '. Gib den Pfad relativ zu deinem Ordner (' + process.cwd() + ') oder unter /shared an.', true); continue; }
      }
      text(tool.reply.replace(/\\{(\\w+)\\}/g, (_, k) => String(args[k] == null ? '' : args[k])));
    }
    else if (m.method === 'ping') ok({});
    else send({ jsonrpc: '2.0', id: m.id, error: { code: -32601, message: 'unbekannt' } });
  }
});
`

export function toolServer(team: Bot[], opts: ToolOptions = {}): McpServer {
  return { type: 'stdio', command: 'node', args: ['-e', SERVER_SCRIPT], env: { MYBOT_TOOLS: JSON.stringify(toolSpecs(team, opts)) } }
}

/** Ein Werkzeugaufruf, wie ihn ein Anbieter im Ereignisstrom meldet. */
export interface ToolCall {
  id: string
  server: string
  tool: string
  args: Record<string, unknown>
}

/** Aufträge an Teammates (mit Ergebnis zurück), zusätzlich zu den leisen Infos in Markers.sends. */
export interface ToolActions {
  delegations: { to: string; task: string }[]
  /** Aktionen, die erst nach Jonas' Freigabe laufen (Mail senden, Termin löschen). */
  approvals: ApprovalAction[]
  /** Rückfragen mit Antwortknöpfen. */
  questions: Question[]
  /** Dateien, die der Bot im Chat zeigen will (Pfade wie angegeben). */
  files: string[]
  /** Änderungen an eigenen Routinen. */
  routineEdits: RoutineEdit[]
  /** Skills, die der Bot speichern will. */
  skills: { name: string; description: string; instructions: string }[]
  pages: { title: string; content: string }[]
  /** Angaben des Bots über sich selbst (Name, Label, Anweisungen). */
  profiles: ProfileEdit[]
  /** Anmeldungen im eigenen Browser (sicheres Formular). */
  logins: { service: string; mode: 'form' | 'screen' }[]
  /** Zeilen, die aus dem Gedächtnis gestrichen werden (shared = gemeinsames Gedächtnis). */
  forgets: { text: string; shared: boolean }[]
  /** Suchen im bisherigen Verlauf (verlauf_durchsuchen). */
  lookups: { suche: string; von?: string; bis?: string }[]
  /** Lesen, Ordner ansehen und Suchen auf Jonas' Rechner (ohne Freigabe, Ergebnis kommt als Nachricht). */
  deviceReads: { job: DeviceJob; geraet?: string }[]
}

const str = (v: unknown) => (typeof v === 'string' ? v.trim() : v == null ? '' : String(v).trim())

/**
 * Übersetzt die Aufrufe der My-Bot-Werkzeuge in dieselben Strukturen wie die Text-Marker,
 * damit beide Wege gleich weiterverarbeitet werden. Doppelte Meldungen (gleiche id) zählen einmal.
 */
export function applyToolCalls(calls: ToolCall[], markers: Markers): ToolActions {
  const actions: ToolActions = { delegations: [], approvals: [], questions: [], files: [], logins: [], routineEdits: [], skills: [], pages: [], profiles: [], forgets: [], lookups: [], deviceReads: [] }
  const seen = new Set<string>()
  for (const call of calls) {
    if (call.server !== TOOL_SERVER || seen.has(call.id)) continue
    seen.add(call.id)
    const a = call.args
    switch (call.tool) {
      case 'teammate_beauftragen':
        if (str(a.an) && str(a.auftrag)) actions.delegations.push({ to: str(a.an), task: str(a.auftrag) })
        break
      case 'teammate_informieren':
        if (str(a.an) && str(a.text)) markers.sends.push({ to: str(a.an), priority: false, text: str(a.text) })
        break
      case 'merken':
        if (str(a.notiz)) (str(a.fuer) === 'mich' ? markers.notes : markers.sharedNotes).push(str(a.notiz))
        break
      case 'vergessen':
        if (str(a.text)) actions.forgets.push({ text: str(a.text), shared: str(a.aus) !== 'mich' })
        break
      case 'routine_anlegen': {
        const attrs: Record<string, string> = { name: str(a.name) }
        if (str(a.alle)) attrs.every = str(a.alle)
        if (str(a.uhrzeit)) attrs.at = str(a.uhrzeit)
        if (str(a.tage)) attrs.days = str(a.tage)
        if (str(a.einmal)) attrs.once = str(a.einmal)
        if (str(a.bei)) attrs.on = str(a.bei)
        if (str(a.filter)) attrs.query = str(a.filter)
        if (str(a.minuten_vorher)) attrs.before = str(a.minuten_vorher)
        if (str(a.aufgabe)) markers.routines.push({ attrs, prompt: str(a.aufgabe) })
        break
      }
      case 'routine_aendern': {
        const action = str(a.aktion)
        if (!str(a.name) || !['pausieren', 'fortsetzen', 'loeschen', 'aendern'].includes(action)) break
        const attrs: Record<string, string> = {}
        if (str(a.alle)) attrs.every = str(a.alle)
        if (str(a.uhrzeit)) attrs.at = str(a.uhrzeit)
        if (str(a.tage)) attrs.days = str(a.tage)
        if (str(a.einmal)) attrs.once = str(a.einmal)
        if (str(a.bei)) attrs.on = str(a.bei)
        if (str(a.filter)) attrs.query = str(a.filter)
        if (str(a.minuten_vorher)) attrs.before = str(a.minuten_vorher)
        // Tage allein ändern nichts am Zeitplan (sie gehören zur Uhrzeit)
        if (attrs.days && !attrs.at) delete attrs.days
        actions.routineEdits.push({
          name: str(a.name),
          action: action as RoutineEdit['action'],
          attrs,
          prompt: str(a.aufgabe) || undefined,
          newName: str(a.neuer_name) || undefined,
        })
        break
      }
      case 'seite_speichern':
        if (str(a.titel) && typeof a.inhalt === 'string' && a.inhalt.trim()) actions.pages.push({ title: str(a.titel), content: a.inhalt.trim() })
        break
      case 'skill_speichern':
        if (str(a.name) && typeof a.anweisungen === 'string' && a.anweisungen.trim()) {
          actions.skills.push({ name: str(a.name), description: str(a.beschreibung), instructions: a.anweisungen.trim() })
        }
        break
      case 'profil_speichern':
        if (str(a.name) || str(a.label) || str(a.anweisungen)) {
          actions.profiles.push({ name: str(a.name) || undefined, role: str(a.label) || undefined, instructions: str(a.anweisungen) || undefined })
        }
        break
      case 'freigabe_anfragen':
        if (str(a.was)) markers.approvals.push(str(a.was))
        break
      case 'frage_stellen': {
        const q = makeQuestion(a)
        if (q) actions.questions.push(q)
        break
      }
      case 'anmeldung_anfragen': {
        const login = makeLogin(a)
        if (login) actions.logins.push(login)
        break
      }
      case 'bildschirm_anfragen': {
        const request = makeScreenRequest(a)
        if (request) actions.logins.push(request)
        break
      }
      case 'datei_zeigen':
        if (str(a.pfad)) actions.files.push(str(a.pfad))
        break
      case 'mail_senden':
        if (str(a.an) && str(a.text)) {
          const mail = { an: str(a.an), text: String(a.text).trim(), betreff: str(a.betreff) || undefined, cc: str(a.cc) || undefined, antwort_auf: str(a.antwort_auf) || undefined }
          actions.approvals.push({ type: 'mail', mail, ...(str(a.regel) ? { regel: str(a.regel) } : {}), ...(str(a.ausdruecklich) ? { ausdruecklich: str(a.ausdruecklich) } : {}) })
        }
        break
      case 'mail_weiterleiten':
        if (str(a.id) && str(a.an)) {
          const mail = { an: str(a.an), text: typeof a.text === 'string' ? a.text.trim() : '', cc: str(a.cc) || undefined, weiterleiten: str(a.id) }
          actions.approvals.push({ type: 'mail', mail, ...(str(a.regel) ? { regel: str(a.regel) } : {}), ...(str(a.ausdruecklich) ? { ausdruecklich: str(a.ausdruecklich) } : {}) })
        }
        break
      case 'rechner': {
        const aktion = str(a.aktion) as DeviceAction
        if (!DEVICE_ACTIONS.includes(aktion)) break
        const job: DeviceJob = { aktion, pfad: str(a.pfad), ...(aktion === 'schreiben' ? { inhalt: typeof a.inhalt === 'string' ? a.inhalt : '' } : {}) }
        if ((aktion === 'schreiben' || aktion === 'oeffnen' || aktion === 'suchen') && !job.pfad) break
        const geraet = str(a.geraet) || undefined
        if (NEEDS_APPROVAL.includes(aktion)) actions.approvals.push({ type: 'rechner', job, geraet })
        else actions.deviceReads.push({ job, geraet })
        break
      }
      case 'kauf_bestaetigen':
        if (str(a.shop) && str(a.artikel) && str(a.summe))
          actions.approvals.push({ type: 'kauf', kauf: { shop: str(a.shop), artikel: String(a.artikel).trim(), summe: str(a.summe), lieferadresse: str(a.lieferadresse) || undefined, zahlung: str(a.zahlung) || undefined } })
        break
      case 'verlauf_durchsuchen':
        if (str(a.suche)) actions.lookups.push({ suche: str(a.suche), von: str(a.von) || undefined, bis: str(a.bis) || undefined })
        break
      case 'termin_loeschen':
        if (str(a.id)) actions.approvals.push({ type: 'termin_loeschen', id: str(a.id), kalender: str(a.kalender) || undefined, titel: str(a.id), ...(str(a.regel) ? { regel: str(a.regel) } : {}) })
        break
    }
  }
  return actions
}

/** Erkennt den Namen eines MCP-Werkzeugs der CLIs: Claude „mcp__server__tool“. */
export function splitClaudeToolName(name: string): { server: string; tool: string } | null {
  const m = /^mcp__(.+?)__(.+)$/.exec(name)
  return m ? { server: m[1], tool: m[2] } : null
}
