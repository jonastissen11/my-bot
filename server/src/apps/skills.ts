// Skills, die eine App mitbringt (wie bei Grok Bot „Notion: 1 Connector, 14 Skills“). Sie stehen jedem Bot zur Verfügung, der die
// App benutzen darf, und erscheinen im /-Menü, solange die App verbunden ist. Anders als private Skills sind sie nicht bearbeitbar.

export interface AppSkillDef {
  slug: string
  name: string
  description: string
  instructions: string
}

export const APP_SKILLS: Record<string, AppSkillDef[]> = {
  gmail: [
    {
      slug: 'gmail-posteingang-aufraeumen',
      name: 'Posteingang aufräumen',
      description: 'Ungelesene Mails der letzten Tage sichten, sortieren und das Wichtige zusammenfassen.',
      instructions: `# Posteingang aufräumen
Zweck: Jonas bekommt einen klaren Überblick über seinen Posteingang und weiß, was er tun muss.

Angaben: Zeitraum (Standard: letzte 7 Tage).

Schritte:
1. Mit gmail_suchen die ungelesenen Mails im Zeitraum holen (z. B. „is:unread newer_than:7d“, mehrere Seiten, wenn nötig).
2. Jede Mail einordnen: **Muss handeln** (Frage, Frist, Rechnung, Termin), **Lesenswert**, **Werbung/Newsletter**, **Benachrichtigung**.
3. Bei „Muss handeln“ die Mail mit gmail_lesen öffnen, um Frist und gewünschte Handlung genau zu erfassen.
4. Werbung und Benachrichtigungen mit gmail_markieren als gelesen markieren. Nichts löschen.
5. Jonas berichten: zuerst „Muss handeln“ (Absender, worum es geht, bis wann, dein Vorschlag), dann die lesenswerten in einer Zeile pro Mail, am Ende wie viele du als gelesen markiert hast.
6. Biete an, Antworten zu entwerfen.`,
    },
    {
      slug: 'gmail-antwort-entwerfen',
      name: 'Antwort entwerfen',
      description: 'Auf eine bestimmte Mail eine passende Antwort vorbereiten und erst nach Freigabe senden.',
      instructions: `# Antwort entwerfen
Zweck: Eine fertige Antwort auf eine Mail, die Jonas nur noch freigeben muss.

Angaben: Welche Mail (Absender, Betreff oder Stichwort) und was die Antwort sagen soll. Fehlt das Ziel der Antwort, frag mit frage_stellen nach (z. B. „Zusagen / Absagen / Rückfrage“).

Schritte:
1. Die Mail mit gmail_suchen finden; bei mehreren Treffern die neueste nehmen oder kurz nachfragen.
2. Den ganzen Verlauf mit gmail_verlauf lesen, damit nichts übersehen wird.
3. Antwort in Jonas' Ton schreiben: kurz, freundlich, mit Anrede und Gruß, in der Sprache der Mail.
4. Mit mail_senden als Antwort im selben Verlauf (antwort_auf) zur Freigabe vorlegen. Jonas sieht die Mail und genehmigt sie; ohne Freigabe geht nichts raus.`,
    },
    {
      slug: 'gmail-wochenrueckblick',
      name: 'Mail-Wochenrückblick',
      description: 'Was diese Woche per Mail passiert ist, in fünf Punkten.',
      instructions: `# Mail-Wochenrückblick
Zweck: Jonas weiß in einer Minute, was diese Woche per Mail wichtig war.

Schritte:
1. Mit gmail_suchen die Mails der letzten 7 Tage holen, ohne Werbung („newer_than:7d -category:promotions -category:social“).
2. Die wichtigen Fäden erkennen: Zusagen, offene Fragen, Rechnungen, Termine, Neuigkeiten von Menschen, die Jonas kennt.
3. Höchstens fünf Stichpunkte, jeder mit Absender und dem, was daraus folgt.
4. Am Ende: offene Punkte, die noch eine Antwort von Jonas brauchen.`,
    },
  ],
  gcal: [
    {
      slug: 'kalender-tagesueberblick',
      name: 'Tagesüberblick',
      description: 'Die Termine eines Tages mit Lücken, Vorbereitung und Wegzeiten.',
      instructions: `# Tagesüberblick
Angaben: Tag (Standard: heute; nach 18 Uhr morgen).

Schritte:
1. Mit kalender_termine die Termine des Tages holen.
2. Für jeden Termin: Uhrzeit, Titel, Ort, wer dabei ist. Bei Terminen an anderen Orten die Wegzeit grob einschätzen.
3. Lücken von mehr als einer Stunde nennen (für Erledigungen).
4. Hinweisen, was vorzubereiten ist (Unterlagen, Fragen, Mitbringsel), wenn es aus Titel oder Beschreibung hervorgeht.
5. Kurz und übersichtlich antworten, ohne Termine zu ändern.`,
    },
    {
      slug: 'kalender-termin-finden',
      name: 'Freien Termin finden',
      description: 'Passende freie Zeiten vorschlagen und den gewählten Termin eintragen.',
      instructions: `# Freien Termin finden
Angaben: Dauer, Zeitraum (z. B. „nächste Woche“), Wunschzeiten (z. B. „nachmittags“), Titel. Fehlt die Dauer, frag nach.

Schritte:
1. Mit kalender_termine die Termine im Zeitraum holen.
2. Drei freie Zeitfenster finden, die passen (nicht vor 8 und nicht nach 20 Uhr, wenn nichts anderes gesagt ist; 15 Minuten Puffer zu anderen Terminen).
3. Mit frage_stellen die drei Vorschläge als Antworten anbieten.
4. Den gewählten Termin mit kalender_eintragen anlegen und kurz bestätigen.`,
    },
  ],
  gdrive: [
    {
      slug: 'drive-dokument-zusammenfassen',
      name: 'Dokument zusammenfassen',
      description: 'Ein Dokument aus Google Drive finden, lesen und zusammenfassen.',
      instructions: `# Dokument zusammenfassen
Angaben: Welches Dokument (Name oder Stichwort) und wofür die Zusammenfassung gebraucht wird.

Schritte:
1. Mit drive_suchen das Dokument finden; bei mehreren Treffern die passendsten zwei nennen und nachfragen.
2. Mit drive_lesen den Inhalt holen.
3. Zusammenfassung: ein Satz worum es geht, dann die wichtigsten Punkte, Zahlen und Fristen, am Ende offene Fragen.
4. Auf Wunsch die Zusammenfassung als Datei speichern und mit datei_zeigen zeigen.`,
    },
  ],
  notion: [
    {
      slug: 'notion-seite-anlegen',
      name: 'Notion-Seite anlegen',
      description: 'Eine neue Notion-Seite mit sauber gegliedertem Inhalt anlegen.',
      instructions: `# Notion-Seite anlegen
Angaben: Titel, Inhalt (oder Thema), wohin (Seite oder Datenbank). Fehlt der Ort, such mit notion-search die passendste Elternseite und frag kurz nach, wenn es mehrere gibt.

Schritte:
1. Den Ort mit notion-search bzw. notion-fetch bestimmen.
2. Inhalt gliedern: kurze Einleitung, Überschriften, Stichpunkte, Aufgaben als Checkboxen.
3. Mit notion-create-pages anlegen.
4. Jonas den Titel und den Link nennen.`,
    },
    {
      slug: 'notion-suchen',
      name: 'In Notion nachschlagen',
      description: 'Eine Frage mit dem Wissen aus Notion beantworten, mit Quellen.',
      instructions: `# In Notion nachschlagen
Angaben: Die Frage.

Schritte:
1. Mit notion-search nach den passenden Seiten suchen (auch mit anderen Stichwörtern, wenn der erste Versuch nichts bringt).
2. Die besten zwei, drei Treffer mit notion-fetch lesen.
3. Die Frage beantworten und die Seiten als Quelle mit Link nennen. Steht es nirgends, sag das ehrlich.`,
    },
    {
      slug: 'notion-aufgabe-eintragen',
      name: 'Aufgabe in Notion eintragen',
      description: 'Eine Aufgabe in die passende Notion-Datenbank (z. B. Tickets) eintragen.',
      instructions: `# Aufgabe in Notion eintragen
Angaben: Was zu tun ist, wer zuständig ist, bis wann.

Schritte:
1. Die Aufgaben- bzw. Ticket-Datenbank mit notion-search finden und mit notion-fetch ihre Felder (Status, Zuständig, Fällig …) ansehen.
2. Prüfen, ob es die Aufgabe schon gibt (notion-query-data-sources oder notion-search); wenn ja, nicht doppelt anlegen.
3. Mit notion-create-pages einen Eintrag in der Datenbank anlegen und die Felder passend füllen.
4. Jonas den Eintrag mit Link bestätigen.`,
    },
  ],
  composio: [
    {
      slug: 'composio-app-benutzen',
      name: 'App über Composio benutzen',
      description: 'Eine App, die My Bot nicht direkt kennt, über Composio finden, verbinden und benutzen.',
      instructions: `# App über Composio benutzen
Zweck: Jonas' Wunsch mit einer App erledigen, die es nur über Composio gibt.

Angaben: Welche App und was dort passieren soll.

Schritte:
1. Mit COMPOSIO_SEARCH_TOOLS das passende Werkzeug suchen (Anwendungsfall in einem Satz beschreiben).
2. Ist die App bei Composio noch nicht verbunden, mit COMPOSIO_MANAGE_CONNECTIONS den Anmelde-Link holen und ihn Jonas schicken, mit einem Satz, wofür. Danach mit COMPOSIO_WAIT_FOR_CONNECTIONS warten oder ihn bitten, kurz Bescheid zu geben.
3. Das Werkzeug mit COMPOSIO_MULTI_EXECUTE_TOOL ausführen. Bei Nachrichten, Zahlungen oder Löschen vorher mit frage_stellen nachfragen.
4. Jonas nur das Ergebnis berichten, keine Werkzeugnamen.`,
    },
  ],
  linear: [
    {
      slug: 'linear-ticket-anlegen',
      name: 'Linear-Ticket anlegen',
      description: 'Ein sauber beschriebenes Ticket in Linear anlegen.',
      instructions: `# Linear-Ticket anlegen
Angaben: Worum es geht, welches Team oder Projekt, Priorität.

Schritte:
1. Mit list_teams bzw. list_projects das passende Team und Projekt finden.
2. Mit list_issues prüfen, ob es ein ähnliches Ticket schon gibt.
3. Titel kurz und eindeutig; Beschreibung mit Ziel, Hintergrund und Akzeptanzkriterien als Liste.
4. Mit save_issue anlegen und Jonas den Link nennen.`,
    },
    {
      slug: 'linear-offene-tickets',
      name: 'Offene Tickets',
      description: 'Die offenen Linear-Tickets nach Dringlichkeit geordnet.',
      instructions: `# Offene Tickets
Schritte:
1. Mit list_issues die offenen Tickets holen (zuerst die Jonas zugewiesenen, dann die ohne Zuständigen).
2. Nach Priorität und Fälligkeit ordnen.
3. Pro Ticket eine Zeile: Kennung, Titel, Status, fällig am. Überfällige zuerst und markiert.
4. Am Ende ein Vorschlag, womit Jonas heute anfangen sollte.`,
    },
  ],
}
