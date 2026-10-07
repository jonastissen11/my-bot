# Gmail, Google Kalender und Google Drive einrichten

Google bietet für private Konten keine fertige Anbindung für Bots an. Deshalb braucht My Bot einmalig ein eigenes „Projekt“ in der Google Cloud, sozusagen einen Ausweis, mit dem sich My Bot bei Google meldet. Das Projekt ist kostenlos und gehört nur dir. Es dauert ungefähr 10 Minuten.

## 1. Projekt anlegen

1. [console.cloud.google.com/projectcreate](https://console.cloud.google.com/projectcreate) öffnen (mit deinem Google-Konto angemeldet).
2. Projektname: **My Bot** → **Erstellen**. Oben links muss danach „My Bot“ ausgewählt sein.

## 2. Gmail, Kalender und Drive einschalten

Diese drei Links nacheinander öffnen und jeweils **Aktivieren** klicken:

- [Gmail API](https://console.cloud.google.com/apis/library/gmail.googleapis.com)
- [Google Calendar API](https://console.cloud.google.com/apis/library/calendar-json.googleapis.com)
- [Google Drive API](https://console.cloud.google.com/apis/library/drive.googleapis.com)

## 3. Anmeldeseite einrichten

1. [console.cloud.google.com/auth/overview](https://console.cloud.google.com/auth/overview) → **Jetzt starten** (bzw. *Get started*).
2. App-Name **My Bot**, Support-E-Mail: deine Adresse → **Weiter**.
3. Zielgruppe: **Extern** → **Weiter**.
4. Kontakt-E-Mail: deine Adresse → **Weiter** → Richtlinie bestätigen → **Erstellen**.
5. [Zielgruppe](https://console.cloud.google.com/auth/audience) öffnen → **App veröffentlichen** → **Bestätigen**.
   Warum: Im Testmodus verfällt die Verbindung nach 7 Tagen, dann müsstest du Gmail jede Woche neu verbinden. „Veröffentlichen“ heißt hier nicht, dass jemand anderes die App sieht. Sie ist nur nicht mehr auf 7 Tage begrenzt.

## 4. Zugangsdaten erstellen

1. [Clients](https://console.cloud.google.com/auth/clients) → **Client erstellen**.
2. Anwendungstyp: **Webanwendung**, Name: **My Bot**.
3. Unter **Autorisierte Weiterleitungs-URIs** → **URI hinzufügen** und genau das eintragen (deine `PUBLIC_URL` mit `/api/apps/callback`):
   `https://omarchy.tail9f4ca7.ts.net:8443/api/apps/callback`
   Wenn du später auch „Mit Google anmelden“ willst, gleich noch eine zweite URI dazu:
   `https://omarchy.tail9f4ca7.ts.net:8443/api/login/google/callback`
4. **Erstellen**. Jetzt erscheinen **Client-ID** und **Clientschlüssel**. Kopiere sofort beide, denn den Schlüssel zeigt Google später nicht mehr an.

## 5. In My Bot eintragen

Auf dem Heimserver in `~/.config/mybot.env`:

```
GOOGLE_CLIENT_ID=…apps.googleusercontent.com
GOOGLE_CLIENT_SECRET=…
```

Danach `systemctl --user restart mybot`. (Oder du schickst beides Claude, dann trägt Claude es ein.)

## 6. Verbinden

1. In My Bot unten links **Apps verbinden** → **Gmail** → **Hinzufügen**.
2. Google-Konto wählen. Es kommt die Warnung **„Google hat diese App nicht überprüft“**. Das ist normal, denn die App ist deine eigene und nicht von Google geprüft. Klicke auf **Erweitert** → **Zu My Bot wechseln (unsicher)**.
3. Alle Häkchen setzen → **Weiter**. Danach wählst du in My Bot, **welche Bots** Gmail benutzen dürfen.
4. Genauso mit **Google Kalender** und **Google Drive**.

## Was die Bots damit können

- **Gmail:** Mails suchen und lesen, Anhänge öffnen, Entwürfe schreiben, als gelesen markieren, archivieren, Stern setzen. **Senden** geht nur über eine Freigabe: Du siehst die fertige Mail (Empfänger, Betreff, Text) und klickst **Genehmigen**, erst dann schickt My Bot sie ab. Endgültig löschen können die Bots nichts.
- **Kalender:** Termine aus allen deinen Kalendern ansehen, eintragen und verschieben. Einladungen an andere werden dabei nicht verschickt. **Löschen** nur nach deiner Freigabe.
- **Drive:** Dateien suchen und lesen (Google Docs/Tabellen als Text, andere Dateien landen im Ordner des Bots) und Dateien hochladen.

Trennen: In My Bot bei der App **Entfernen**. Damit meldet sich My Bot auch bei Google ab. Alle Apps mit Zugriff auf dein Konto siehst du unter [myaccount.google.com/connections](https://myaccount.google.com/connections).

## Technik

- Anmeldung: `server/src/apps/google.ts`, gespeichert wie die anderen Apps in der Tabelle `apps`. Jede der drei Apps bekommt nur ihre eigenen Berechtigungen (Gmail `gmail.modify`, Kalender `calendar.events` + `calendar.calendarlist.readonly`, Drive `drive.readonly` + `drive.file`).
- Werkzeuge: `server/src/apps/google-mcp.cjs` läuft im Arbeitsrechner als kleiner MCP-Server (`node -e`) und spricht direkt mit Google. Das Zugangstoken gilt eine Stunde und wird vor jedem Auftrag erneuert.
- Senden und Löschen: Werkzeuge `mail_senden` und `termin_loeschen` von My Bot (`server/src/tools.ts`). Daraus wird eine Freigabe-Karte, und erst beim Genehmigen führt der Server die Aktion aus (`runAction`).
