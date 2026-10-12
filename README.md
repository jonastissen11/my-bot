# My Bot

Eigene, lokale Alternative zu Grok Bot: benannte KI-Teammates mit Rolle und Gedächtnis,
die über deine **Claude-, ChatGPT- und Google-Abos** laufen (Steuerung der offiziellen CLIs `claude`, `codex` und `agy`,
keine API-Keys nötig).

## Starten

- Doppelklick auf `start.bat` (baut bei Bedarf das Frontend, öffnet http://127.0.0.1:3001), oder
- Entwicklung mit Hot-Reload: `npm run dev` → http://localhost:5173

## Einmalig einrichten

1. **Docker Desktop** installieren und starten.
2. In der App: Bot öffnen → rechtes Panel → **Computer** → *Einrichten* (baut das Image und startet den Arbeitsrechner, beim ersten Mal einige Minuten).
3. Im Arbeitsrechner einloggen (einmalig, getrennt vom Login auf dem PC):

| Anbieter | Befehl |
|---|---|
| Claude | `docker exec -it mybot-computer claude auth login` |
| ChatGPT | `docker exec -it mybot-computer codex login --device-auth` |
| Google (Antigravity) | `docker exec -it mybot-computer agy` (startet die Anmeldung mit deinem Google-Konto, danach mit Strg+C beenden) |

Ohne laufenden Arbeitsrechner antworten die Bots nur mit Text, über die CLIs auf dem PC (`claude auth login`, `codex login`).

## Apps (Notion, Gmail, Kalender …)

Unten links **Apps verbinden** öffnet den **Marketplace** (wie bei Grok Bot): Suche, Bereiche „Für dich“, „Empfohlen“ und nach Kategorie, oben rechts „N installiert ›“. Bei einer App **Hinzufügen**: Es öffnet sich die Anmeldeseite der App, danach kommst du auf eine Seite „… ist verbunden“ zurück, und der Marketplace zeigt die Details der App. Dort wählst du, **welche Bots** sie benutzen dürfen (ohne Auswahl darf es keiner). Ein Klick auf eine Karte öffnet jederzeit die Details (Bots ändern, *Entfernen*).

- **Welche Apps gehen:** Der Server prüft einmal am Tag selbst, welche Apps die automatische Anmeldung erlauben (nur öffentliche Metadaten, registriert wird erst beim Hinzufügen). Apps, die das nicht erlauben (der Anbieter lässt nur eigens freigeschaltete Programme zu), stehen als „Nicht möglich“ da. „Für dich“ zeigt nur Apps, die sicher gehen.
- **Gmail, Google Kalender, Google Drive** brauchen einmalig ein eigenes Google-Cloud-Projekt (Anleitung: [docs/google.md](docs/google.md)); bis dahin stehen sie als „Bald“ da. Mails senden und Termine löschen geht nur über eine Freigabe-Karte, die genau zeigt, was passiert; erst beim **Genehmigen** führt My Bot es selbst aus.
- **Symbole** holt der Server einmal über den Favicon-Dienst von Google und speichert sie in `data/app-icons`; ohne Internet erscheint der Anfangsbuchstabe.
- Den Stand der **KI-Abos** (Claude, ChatGPT, Google im Arbeitsrechner) zeigen jetzt die **Einstellungen**.

- My Bot hält die Anmeldung selbst (Tabelle `apps` in `data/mybot.db`, wird mitgesichert) und erneuert die Zugangstokens vor jedem Auftrag. Die Bots bekommen die App als MCP-Server mitgegeben, für alle drei CLIs (`server/src/providers/mcp.ts`): Claude per `--mcp-config` (mit `--strict-mcp-config`, die Connectors aus dem claude.ai-Konto bleiben also aus), Codex per `-c mcp_servers…`, Antigravity über eine Datei `.agents/mcp_config.json` im Ordner des Bots, die nach dem Auftrag wieder gelöscht wird.
- Anmeldung nach dem MCP-Standard (`server/src/apps/oauth.ts`): My Bot findet die Anmeldeadressen selbst und registriert sich bei der App, es braucht keine Einrichtung beim Anbieter. Die Rückleitung geht an `PUBLIC_URL/api/apps/callback` (ohne `PUBLIC_URL` an `http://127.0.0.1:3001`), muss also in dem Browser erreichbar sein, in dem du dich anmeldest.
- Apps gibt es nur im Arbeitsrechner; ohne ihn antworten die Bots nur mit Text.
- Neue Apps mit Standard-Anmeldung kommen in den Katalog in `server/src/apps/store.ts` (mit Kategorie und Internetadresse für das Symbol). Oberfläche: `web/src/Marketplace.tsx`.

## Verhaltenstest

`scripts/behave.mjs` spielt mit eigenen Test-Bots typische Situationen durch und schreibt je Szenario eine Mitschrift (was Jonas schreibt, was die Bots antworten und tun). Immer gegen einen **eigenen Test-Server** mit eigenem Datenordner und `MYBOT_NO_CLEANUP=1`, sonst räumt der Test-Server beim Start Dinge der echten Bots auf:

```bash
PORT=3099 MYBOT_DATA_DIR=/tmp/mybot-test MYBOT_NO_CLEANUP=1 npx tsx server/src/index.ts &
TEST_DB=/tmp/mybot-test/mybot.db node scripts/behave.mjs http://127.0.0.1:3099 /tmp/mybot-test/token /tmp/mybot-test/out claude
```

Danach den Test-Server beenden, die Bildschirme der Test-Bots schließen (Plätze 26–37) und ihre Ordner in `data/workspaces` löschen. Verbraucht Abo-Kontingent, deshalb sparsam einsetzen.

## Modell wechseln

Im Chat **`/model`** eingeben und Enter drücken: Über dem Eingabefeld erscheint die Liste aller Modelle (nach Anbieter sortiert), das aktuelle ist mit ✓ markiert und steht oben unter „Aktuell“. Auswählen mit Maus oder ↑ ↓ Enter, Esc schließt. Im Gruppenchat kommt vorher die Frage, für welchen Bot. Im Bot-Formular gibt es keine Modellauswahl mehr; neue Bots starten mit Claude Sonnet 5.5.

- **Claude:** feste Versionen (Sonnet 5.5, Opus 5.5, Haiku 4.5), damit immer klar ist, welches Modell arbeitet. Neue Modelle findet das nächtliche Update selbst (siehe unten) und nimmt sie nach einer Probeantwort als „(neu)“ in die Auswahl auf; dauerhaft eingetragen werden sie in `server/src/providers/claude.ts`. Fable 5.1 braucht Zusatz-Guthaben auf claude.ai, im Abo ist es nicht enthalten.
- **ChatGPT:** die Liste kommt direkt aus Codex (`models_cache.json`), passt sich also an dein Abo an. „Standard“ zeigt, welches Modell Codex gerade nimmt.
- **Google:** über die [Antigravity CLI](https://antigravity.google/docs/cli/headless/) (`agy`, Nachfolger der Gemini CLI). Die Liste kommt von `agy models`, sobald du eingeloggt bist. Beim Login fragt die CLI, ob Google deine Gespräche zur Verbesserung nutzen darf; das ist freiwillig und bei Jonas aus. Der Login liegt im Volume `mybot-auth` (`/auth/gemini`).

## Bildschirm der Bots (Cloud Computer)

Jeder Bot hat im Arbeitsrechner einen **eigenen Desktop** (virtueller Bildschirm 1280×800): Startleiste unten mit **Browser** (Chromium), **Terminal**, **Dateimanager** (öffnet den Ordner des Bots, `/shared` als „Gemeinsam“) und **Texteditor**, dazu Desktop-Symbole und Fensterverwaltung. Das Terminal läuft im Ordner des Bots; Einstellungen des Desktops liegen pro Bot im Volume `mybot-profiles` und bleiben nach einem Neustart erhalten, auch ein eigenes Hintergrundbild (Rechtsklick auf den Desktop → *Desktop Preferences*; PNG, JPG und seit Arbeitsrechner-Version 5 auch WebP). Im Reiter **Computer** siehst du ihn live; mit **Übernehmen** steuerst du Maus und Tastatur selbst; der Bildschirm wird dann groß im Fenster von My Bot gezeigt (kein Vollbild über den ganzen Monitor, wie bei Grok Bot; „Zurückgeben“ gibt ihn wieder frei, ⤢ zeigt ihn groß nur zum Zuschauen), zum Beispiel für CAPTCHAs.

**Anmelden im Browser eines Bots (sicheres Formular, wie bei Grok Bot):** Muss sich ein Bot irgendwo anmelden, öffnet er die Anmeldeseite und ruft das Werkzeug `anmeldung_anfragen` auf. Im Chat erscheint die Karte **„Bei … anmelden · Sicheres Formular“** mit Logo der Seite; **Öffnen** zeigt ein Formular mit den Feldern der echten Seite (z. B. E-Mail und Passwort, auch Anmelde-Codes) und der Adresse, auf der eingetragen wird. **Weiter** trägt die Eingaben über die Fernsteuerung seines Browsers direkt in die Seite ein, schickt sie ab und weckt den Bot (`server/src/logins.ts`). Die Daten stehen nicht im Chat, nicht im Prompt, nicht in der Datenbank und nicht in Protokollen; die Adresse kommt aus dem Browser, nicht vom Bot, und hat sich die Seite inzwischen geändert, wird nichts eingetragen. Grenze: Was im Browser steht, könnte ein Bot mit Absicht auslesen, bevor die Seite weiterlädt. Das Formular schützt vor versehentlicher Weitergabe, ist aber keine harte Sicherheitsgrenze.

**Bildschirm im Chat übernehmen:** Für alles, was das Formular nicht kann („Anmelden mit Google/Apple/Facebook“, CAPTCHAs, Bestätigungen per Handy-App), ruft der Bot `bildschirm_anfragen` auf. Im Chat erscheint eine Karte mit Titel (z. B. „Mit Google bei About You anmelden“) und seinem **Bildschirm live**; **Übernehmen** macht ihn groß zum Selbsttippen (am Handy mit ⌨ Tastatur), **Fertig** gibt ihn zurück und weckt den Bot, der dann selbst nachschaut, ob es geklappt hat.

- Die Bots steuern denselben Browser über ein Playwright-Werkzeug (`browser_…`). Der Browser läuft dauerhaft mit eigenem Profil pro Bot (Docker-Volume `mybot-profiles`), Anmeldungen bleiben also zwischen Aufträgen erhalten.
- Braucht ein Bot dich (Login, 2FA, CAPTCHA), bittet er per Freigabe-Karte darum, kurz zu übernehmen.
- Technik: Xvfb + openbox + x11vnc + websockify im Container, im Browser noVNC. Die Ports 6101–6139 sind nur auf 127.0.0.1 veröffentlicht, und der My-Bot-Server schaltet sie hinter den Schlüssel (`/api/bots/<id>/screen/ws`). Beim Löschen eines Bots werden Bildschirm, Browser und Profil entfernt.
- Das Image ist rund 3,8 GB groß. Ist die Festplatte voll, schlägt das Einrichten fehl (I/O-Fehler); dann zuerst Platz schaffen, Docker Desktop neu starten und den Computer erneut einrichten.

## Arbeitsrechner (Docker)

Alle Bots teilen sich einen Linux-Container (`mybot-computer`) mit Terminal, Dateisystem, Internet, Python, Node und git; seit Arbeitsrechner-Version 6 auch PDF-Werkzeuge (`poppler-utils`: Text und Bilder herausholen, Seiten als Bild, zusammenfügen und teilen; `qpdf`: drehen, entschlüsseln, reparieren).
Dort laufen `claude` und `codex` mit vollen Werkzeugen; der Container ist die Sandbox.

- Jeder Bot arbeitet in `/workspaces/<id>` (= `data/workspaces/<id>` auf dem PC, erscheint in der **Bibliothek**). `/shared` (= `data/shared`) sehen alle Bots.
- Vom PC sind **nur** diese beiden Ordner eingebunden. Logins liegen im Docker-Volume `mybot-auth`.
- Der Chat bleibt wie ein Gespräch mit einem Kollegen: Arbeitsschritte (Befehle, Dateien, Suche) erscheinen nicht im Chat; während der Bot arbeitet, zeigt eine Live-Zeile, was er gerade tut. Im Chat siehst du Antworten, Freigabe-Karten und „Nachricht gesendet“-Zeilen. „Stopp“ beendet auch die Prozesse im Container.
- Zeitlimit pro Antwort: 20 Minuten (`TURN_TIMEOUT_MS`).
- **Jeder Bot hat seinen eigenen Benutzer** (`bot<Slot>`, seit Arbeitsrechner-Version 4, `server/src/isolation.ts`): Seinen Ordner, sein Browser-Profil, seinen Bildschirm, seinen Browser (Debug-Port) und die Gesprächsverläufe seiner KI-Programme erreicht nur er; `/shared` bleibt für alle. My Bot auf dem PC liest und schreibt in den Bot-Ordnern über ACLs mit. Die Anmeldungen der KI-Programme liegen weiter einmal in `mybot-auth`; jeder Bot bekommt vor dem Lauf eine Kopie, erneuerte Anmeldungen gehen danach zurück (die neueste gewinnt). Zugangsdaten von Apps stehen nicht mehr in Befehlszeilen, sondern nur während des Laufs in Dateien im privaten Home. Ohne ACLs (z. B. Windows-Ordner in Docker Desktop) oder mit `MYBOT_ISOLATION=0` laufen die Bots wie früher gemeinsam als `node`.

**Sicherheit:** Bots können im Container alles tun, aber nicht auf deinen PC zugreifen, außer auf die zwei Ordner. Zwei Dinge bleiben:
jeder Bot bekommt eine Kopie der Logins aus `mybot-auth` (deshalb eigene Logins statt deiner PC-Logins, jederzeit widerrufbar), und der Container hat Internet.
Die API von My Bot verlangt einen geheimen Schlüssel (`data/token`, als Cookie), den die Bots nicht kennen. `start.bat` meldet dich automatisch an.

## Tests

- `npm test`: Unit-Tests für Zeitpläne, Marker in Bot-Antworten und @-Erwähnungen (laufen isoliert in einem temporären Datenordner).
- `npm run smoke`: spielt die ganze laufende App mit echten Modellen durch (Anmeldung, Bots, Gruppen, beide Anbieter, Arbeitsrechner, Stopp, Freigaben, Routinen) und löscht danach alle Testdaten. Voraussetzung: Server läuft, Arbeitsrechner läuft, beide Logins im Arbeitsrechner erledigt. Dauert etwa 2 Minuten und verbraucht ein wenig Abo-Kontingent.

## Aufbau

- `server/` – Fastify-API, SQLite (`node:sqlite`), Anbieter-Schicht in `server/src/providers/`
- `web/` – React-Oberfläche (Vite)
- `ios/` – native iPhone-App (Swift), siehe [docs/ios.md](docs/ios.md)
- `data/` – Datenbank und pro Bot `memory.md` und `workspace/` (nicht im Git)

## Desktop-App (Windows und Mac)

My Bot gibt es als eigene App mit Fenster, Symbol im Infobereich (Mac: Menüleiste) und Installer.

### Mac

Die Mac-App ist **nur Client** des Heimservers: Sie startet keinen eigenen Server und kein Docker, sondern fragt beim ersten Start nach der Adresse des Servers (z. B. `https://<rechner>.<tailnet>.ts.net:8443`). Tailscale muss auf dem Mac laufen.

- **Herunterladen:** Auf GitHub *Actions → Mac-App bauen → Run workflow*. Nach einigen Minuten liegen unter *Releases* zwei Dateien: `My-Bot-<Version>-arm64.dmg` für Macs mit Apple-Chip (M1 bis M4, alle Macs ab Ende 2020) und `…-x64.dmg` für ältere Intel-Macs. Welcher Chip: Apple-Menü  → *Über diesen Mac*.
- **Installieren:** `.dmg` öffnen, *My Bot* in den Ordner *Programme* ziehen.
- **Erster Start:** Die App ist nicht bei Apple registriert (das kostet 99 $ im Jahr), macOS blockiert sie deshalb beim ersten Öffnen. Dann *Systemeinstellungen → Datenschutz & Sicherheit* → ganz unten bei „My Bot wurde blockiert“ auf **Dennoch öffnen**. Das ist nur einmal nötig.
- **Bedienung:** Ampelknöpfe oben links, Symbol in der Menüleiste oben rechts (*Anderen Server verbinden…*, *Bei der Anmeldung öffnen*, *Beenden*), ⌘Q beendet, ⌘W schließt das Fenster (die App bleibt in der Menüleiste). Beim ersten Diktieren fragt erst My Bot und dann macOS nach dem Mikrofon.
- **Technik:** Build-Einstellungen unter `mac` in `desktop/package.json` (ad-hoc signiert, `.dmg` für arm64 und x64), Workflow `.github/workflows/mac-app.yml` (prüft auch die Signatur). Mac-Besonderheiten in `desktop/main.cjs` unter `isMac`/`clientOnly`.

### Windows

- **Entwickeln/Ausprobieren:** `npm run desktop` baut die Oberfläche, bündelt den Server und startet die App. Sie dockt an einen schon laufenden Server mit denselben Daten an (z. B. `start.bat`), sonst startet sie ihren eigenen.
- **Installer von GitHub (ohne eigenes Bauen):** Auf GitHub *Actions → Windows-App bauen → Run workflow*. Nach ca. 10 Minuten liegt `My-Bot-Setup-<Version>.exe` unter *Releases* zum Herunterladen (`.github/workflows/windows-app.yml`). Vorher die Version in `desktop/package.json` erhöhen, sonst bricht der Bau mit einem Hinweis ab. Bei Pull Requests, die die App betreffen, baut GitHub sie zur Probe mit.
- **Installer selbst bauen:** `npm run desktop:dist` erzeugt `desktop/release/My-Bot-Setup-<Version>.exe` (ca. 107 MB, ohne Code-Signatur, Windows zeigt beim ersten Start deshalb die SmartScreen-Warnung „Unbekannter Herausgeber“).
- **Was die App tut:** startet den Server unsichtbar im Hintergrund (Log: `%APPDATA%\My Bot\logs\server.log`), zeigt die Oberfläche mit eigener Titelleiste, bleibt beim Schließen im Infobereich aktiv (Bots arbeiten weiter; Rechtsklick auf das Symbol: Öffnen, *Mit Windows starten*, Beenden), zeigt Windows-Hinweise (Klick öffnet den Chat) und fragt, ob Docker Desktop gestartet werden soll, wenn es nicht läuft. Beim Beenden wird nachgefragt, falls gerade ein Bot arbeitet.
- **Updates (ab 0.1.2):** Die App sucht kurz nach dem Start und danach jede Stunde nach einer neuen Version, lädt sie still im Hintergrund und meldet sich mit einem Windows-Hinweis „My Bot <Version> ist bereit“. Ein Klick darauf (oder Tray → *Update auf … installieren*) installiert sie und startet My Bot neu; sonst kommt das Update beim nächsten Beenden. Weil das Repo privat ist, holt der **Server** die Dateien des neuesten Windows-Releases mit `gh` von GitHub und reicht sie an die App weiter (`server/src/desktopUpdate.ts`, Adresse `/api/desktop-update/…`). Das klappt mit dem Heimserver (dort ist `gh` angemeldet); mit dem eigenen lokalen Server nur, wenn auf dem PC `gh auth login` gemacht wurde. Log: `%APPDATA%\My Bot\logs\update.log`. Die Version steht im Tray-Menü. Auf dem Mac gibt es keine automatischen Updates (dafür bräuchte die App eine bezahlte Apple-Signatur).
- **Daten:** Die installierte App speichert unter `%APPDATA%\My Bot\data`. Beim ersten Start bietet sie an, die Daten der Web-Version (`Documents\My Bot\data`) zu **kopieren**. Danach vorher die Web-Version beenden, damit nicht zwei Server dieselben Teammates bedienen. Zeigt der Arbeitsrechner auf einen anderen Datenordner, wird er automatisch neu erstellt.
- **Entfernter Server:** Statt eines eigenen Servers kann die App den Server auf dem Heimserver anzeigen (Tray-Symbol → *Mit entferntem Server verbinden…*, oder `MYBOT_REMOTE_URL` / `--server=<Adresse>`). Sie startet dann weder Server noch Docker; Daten und Bots liegen auf dem Heimserver. Unverschlüsseltes `http://` ist nur im lokalen Netz erlaubt.
- **Technik:** `desktop/main.cjs` (Electron-Hauptprozess), `desktop/preload.cjs`, `desktop/build-server.mjs` (esbuild bündelt `server/src` zu einer Datei), `desktop/make-icon.mjs` (erzeugt das Symbol). Der Server bekommt Pfade per `MYBOT_DATA_DIR`, `MYBOT_WEB_DIR`, `MYBOT_COMPUTER_DIR`; `MYBOT_NO_CLEANUP=1` schaltet das Aufräumen beim Start ab (für Tests mit fremdem Datenordner).

## Handy und andere Geräte (Web-App / PWA)

My Bot läuft im Browser jedes Geräts. Am Handy zeigt die Oberfläche eine Spalte (Liste → Chat → Details als Vollbild, Langdruck statt Rechtsklick, Dialoge als Sheets von unten) und lässt sich **als App installieren** (iPhone: Safari → Teilen → *Zum Home-Bildschirm*; Android: *App installieren*). Installieren geht nur über **HTTPS** (oder `localhost`).

- **Anmelden:** In *Einstellungen → Gerät koppeln* zeigt ein angemeldetes Gerät einen **6-stelligen Code** (5 Minuten, einmal gültig, nach 5 Fehlversuchen 1 Minute Sperre). Den Code gibt man auf dem neuen Gerät ein. Alternativ der Schlüssel aus `data/token`. Die installierte iPhone-App hat eigenen Cookie-Speicher, deshalb wird der Code in der App selbst eingegeben, nicht in Safari.
- **HTTPS:** Der Server bleibt auf `127.0.0.1`; ein Proxy davor (z. B. `tailscale serve`) liefert HTTPS. Kommt `x-forwarded-proto: https` an, setzt der Server das Cookie als `Secure`.
- **Push-Hinweise:** *Einstellungen → Benachrichtigungen → Aktivieren* meldet das Gerät für Web Push an (Server: `web-push`, Schlüssel `data/vapid.json`, Kontaktadresse per `VAPID_SUBJECT`). Gepusht wird nur, wenn gerade keine Oberfläche offen ist; eine Handy-App im Hintergrund trennt dafür ihre Live-Verbindung. Auf dem iPhone geht das nur in der zum Home-Bildschirm hinzugefügten App (iOS ab 16.4) über HTTPS.
- **Heimserver:** Anleitung für Omarchy/Arch Linux mit systemd, Tailscale HTTPS, nächtlichem Backup (`scripts/backup.sh`) und Docker-Abschottung (`scripts/omarchy-firewall.sh`): [docs/omarchy.md](docs/omarchy.md).
- **Technik:** `web/public/manifest.webmanifest`, `web/public/sw.js` (Oberfläche offline, nie API-Daten; Push-Handler), `server/src/push.ts`, Symbole aus `desktop/make-icon.mjs`, `server/src/pairing.ts`.

## iPhone-App (nativ)

Eine schlanke Swift-App (`ios/`) zeigt die Web-App deines Servers und fragt nur einmal nach dem Mikrofon. GitHub baut sie (*Actions → iPhone-App bauen → Run workflow*), installiert wird sie kostenlos mit AltStore und der eigenen Apple-ID. Ohne bezahltes Apple-Konto läuft sie 7 Tage (AltStore verlängert sie von selbst) und empfängt keine Hinweise; die kommen weiter über die Web-App. Einrichtung und Technik: [docs/ios.md](docs/ios.md).

## Bedienung (nach dem Vorbild von Grok Bot)

- Jeder Teammate hat **einen** dauerhaften Chat. Gruppen sind eigene Unterhaltungen.
- `＋` oben links öffnet die „An:“-Leiste: neuer Bot, neue Gruppe oder direkt einen Chat öffnen (Tippen filtert, Pfeiltasten + Enter). Rechtsklick auf eine Unterhaltung: anheften, verschieben (auch in eigene Bereiche), ungelesen, umbenennen, ausblenden.
- **Schmale Seitenleiste** (am Computer, wie bei Grok Bot): Knopf oben in der Seitenleiste oder **Strg+B** (Mac: ⌘B) klappt sie auf eine Leiste nur mit den Avataren ein (angeheftete, Gruppen, Bots und eigene Bereiche durch Linien getrennt, Name beim Drüberfahren, Punkt bei Ungelesenem); unten Neuer Chat, Apps verbinden und Einstellungen. Gilt pro Gerät.
- Rechtes Panel: bei Bots *Details* (Routinen und Einstellungen) · *Bibliothek* · *Computer*; Name, Label und Aussehen änderst du oben direkt durch Anklicken (Figur antippen klappt Form, Farbe und eigenes Bild auf), Routinen stehen als kurze Liste mit Schalter und öffnen beim Antippen ihre Details; bei Gruppen *Details* · *Bibliothek* (`/shared`) · *Mitglieder*.
- Avatar unten links: Einstellungen (dein Name) und Abmelden.

## Hintergrundläufe, Routinen, Freigaben

- **Hintergrund:** Antworten laufen auf dem Server weiter, auch wenn du den Browser schließt. Beim Öffnen siehst du den Live-Stand (Spinner in der Seitenleiste, laufende Schritte).
- **Routinen:** Rechtes Panel → *Routinen*. Zeitplan: zu einer Uhrzeit (optional nur an bestimmten Tagen) oder in festem Abstand (ab 1 Minute). Du kannst auch einfach schreiben: „Schick mir jeden Werktag um 8 eine Zusammenfassung“. Der Bot legt die Routine dann selbst an. War der Server aus, läuft eine überfällige Routine einmal nach. Einmalige Routinen (z. B. Erinnerungen) löschen sich nach einem erfolgreichen Lauf selbst; schlägt der Lauf fehl, bleiben sie pausiert stehen.
- **Freigaben:** Braucht ein Bot deine Zustimmung (Unumkehrbares, Geld, Nachrichten an Dritte), beendet er seine Antwort mit einer Freigabe-Karte (*Genehmigen / Ablehnen*) und macht erst danach weiter. Das ist eine Absprache im Prompt, keine technische Sperre: Der Container selbst fragt nicht nach.
- **Benachrichtigungen:** Wenn ein Bot fertig ist, eine Freigabe braucht oder eine Routine lief und du den Chat nicht offen hast: Toast in der App, Browser-Benachrichtigung bei Hintergrund-Tab (in *Apps verbinden* aktivierbar) und ein Windows-Hinweis, wenn keine Oberfläche offen ist.

## Dateianhänge

Im Eingabefeld: **＋ → Datei anhängen**, Dateien **hineinziehen** oder **einfügen** (Strg+V, z. B. Screenshots). Die Dateien werden sofort hochgeladen (bis 50 MB, `MAX_UPLOAD_MB`, höchstens 10 pro Nachricht) und erscheinen als Chips über dem Eingabefeld; ein Senden ohne Text ist möglich.

- Beim Senden landen sie im Ordner **`Eingang/`** im Arbeitsordner aller Bots des Chats (bei Namensgleichheit „Datei (1).txt“). In der Nachricht steht der Dateiname; Claude öffnet Bilder, PDFs, Texte und Tabellen mit seinen Werkzeugen, ChatGPT bekommt Bilder zusätzlich direkt mitgegeben.
- Im Chat erscheinen Bilder als Vorschau, andere Dateien als **Dateikarte** (Symbol, Name, Größe, Herunterladen). Antippen öffnet die große **Vorschau** mit dem echten Inhalt: Text mit Zeilennummern, Markdown formatiert, CSV als Tabelle, PDF, Bilder; alles andere zum Herunterladen.
- **Dateien von Bots:** Mit dem Werkzeug `datei_zeigen` zeigt ein Bot eine Datei, die er erstellt hat, als Karte unter seiner Antwort. My Bot legt dafür eine Kopie vom Stand jetzt ab; der Bot kann nur Dateien aus seinem eigenen Ordner oder `/shared` zeigen (keine fremden Bot-Ordner, keine Verknüpfungen nach draußen).
- **Bibliothek** (rechtes Panel): alle Dateien, die der Bot gezeigt hat, nach Datum (Heute, Gestern, Letzte 7 Tage, Monat); bei Gruppen die Dateien aus dieser Gruppe. Aufklappbar darunter alles, was in seinem Ordner (bzw. in `/shared`) liegt.
- Sicherheit: Dateinamen werden bereinigt, die Auslieferung braucht den Schlüssel, und nur Bilder, PDF und reiner Text dürfen direkt im Browser erscheinen (HTML, SVG & Co. nur als Download, mit Sandbox-Richtlinie). Nie angehängte Uploads werden nach 24 Stunden gelöscht.

## Bereiche in der Seitenleiste

Die Abschnitte **Gruppen**, **Privat** und deine eigenen Bereiche lassen sich per Klick auf die Überschrift **ein- und ausklappen** (der Zustand bleibt gespeichert; ungelesene Chats in einem eingeklappten Bereich zeigen einen Punkt). Chats per **Ziehen** in einen Bereich schieben oder über Rechtsklick → *Verschieben nach*. Rechtsklick auf die Überschrift eines eigenen Bereichs: umbenennen, nach oben/unten, löschen (die Chats bleiben erhalten). Rechtsklick auf freie Fläche: *Neuer Bereich*.

## Diktieren

Rechts im Eingabefeld sitzt ein **Mikrofon**: Klick startet die Aufnahme (roter Knopf, Zeit läuft mit, der Rand zeigt die Lautstärke), noch ein Klick beendet sie, `Esc` bricht ab. Der erkannte Text landet im Eingabefeld, du kannst ihn vor dem Senden noch ändern.

- Die Spracherkennung ([whisper.cpp](https://github.com/ggml-org/whisper.cpp), Modell „small“) läuft **offline im Arbeitsrechner**: keine Cloud, kein Abo-Kontingent. Sie nutzt alle Kerne bis auf einen und die gründlichere Strahlsuche (5 Kandidaten), das gibt weniger Verhörer.
- **Schon beim Sprechen:** Die Oberfläche nimmt roh auf und schickt längere Aufnahmen an Sprechpausen (ab 8 Sekunden, spätestens nach 25) in Stücken los. Nach dem Beenden muss nur noch das letzte Stück erkannt werden, auch lange Diktate sind so nach wenigen Sekunden da. Stille am Anfang und Ende wird abgeschnitten (weniger Rechenzeit, keine erfundenen Sätze).
- **Vorwort:** Jedes Stück bekommt die Namen der Bots im Chat und den Text davor (Eingabefeld und bisher Erkanntes, höchstens 200 Zeichen) mit. So schreibt whisper Namen richtig und behält über die Stücke hinweg den Zusammenhang.
- Die Oberfläche wandelt jedes Stück in WAV (16 kHz, mono) um und schickt es an `POST /api/dictation` (Vorwort URL-kodiert im Kopf `X-Dictation-Prompt`). Höchstens 5 Minuten pro Aufnahme, immer nur eine Erkennung gleichzeitig.
- **Am Handy** bleibt das Mikrofon nach einer Aufnahme offen (Mikrofon-Symbol in der Statusleiste), damit nicht jede Aufnahme neu um Erlaubnis fragt: am iPhone, bis die App in den Hintergrund geht, sonst 3 Minuten; im Hintergrund wird es sofort freigegeben. iPhone: Einstellungen → Apps → Safari → Einstellungen für Websites → Mikrofon → „Erlauben“; die installierte Web-App fragt trotzdem oft einmal pro Öffnen (Grenze von Apple, geht erst mit einer echten iOS-App weg). Android/Chrome: bei der Frage „Bei jedem Besuch zulassen“ wählen.
- Sprache: Deutsch. Andere Sprache oder automatische Erkennung mit `DICTATION_LANGUAGE=en` bzw. `auto` (z. B. in `~/.config/mybot.env`).
- Das Mikrofon geht nur über HTTPS oder `localhost` (am Handy also über die Tailscale-Adresse). Beim ersten Mal fragt der Browser nach der Erlaubnis, in der Desktop-App ein eigenes Fenster („Darf My Bot dein Mikrofon benutzen?“). Ein „Erlauben“ merkt sich die App, nach „Nicht erlauben“ fragt sie beim nächsten Klick wieder.
- Ältere Arbeitsrechner haben die Spracherkennung noch nicht. Dann erscheint im Reiter **Computer** der Hinweis *Update für den Arbeitsrechner verfügbar* → **Aktualisieren** (einige Minuten, braucht rund 5 GB freien Speicher; das alte Image wird danach gelöscht).

## Telegram

Du schreibst deinem Hauptbot (★) aus Telegram, seine Antworten kommen dort zurück und stehen auch im Chat in My Bot (mit „per Telegram“ markiert).

1. In Telegram den Kontakt **@BotFather** öffnen, `/newbot` schicken, Namen und @-Namen wählen. BotFather antwortet mit einem Schlüssel.
2. In My Bot **Einstellungen → Telegram** den Schlüssel einfügen und *Verbinden* drücken.
3. *In Telegram öffnen* auf dem Handy antippen und dort *Starten*. Nur das Konto mit diesem Link wird verbunden, alle anderen bekommen keine Antwort.

- Der Server holt neue Nachrichten selbst bei Telegram ab; der Heimserver muss dafür **nicht** aus dem Internet erreichbar sein.
- Fotos und Dateien landen im Ordner „Eingang“ des Hauptbots, Dateien des Bots (`datei_zeigen`) kommen als Datei zurück. Rückfragen kommen als Liste (A, B …), Freigaben und Anmeldungen als Hinweis, sie gehen nur in My Bot.
- Schreibst du, während der Hauptbot arbeitet, bekommt er deine Nachrichten gesammelt, sobald er frei ist.
- Wahlweise kommen auch seine Meldungen (Mitdenken, Routinen, Ergebnisse von Aufträgen) per Telegram, solange du den Chat nicht gerade in der App offen hast.
- Sprachnachrichten versteht er noch nicht (das Diktieren braucht WAV, Telegram schickt OGG).

## Private Nachrichten zwischen Bots

Ein Bot schreibt einem anderen privat (`<send to="Name">…</send>`, mit `priority="true"` weckt er den Empfänger sofort, ohne priority liest der ihn erst bei seiner nächsten Arbeit). Im Chat des Absenders steht zentriert „Nachricht gesendet ◉ Name“, beim Empfänger „Nachricht von ◉ Name“. Ein Klick darauf öffnet das schreibgeschützte Gespräch der beiden („Peter ⇄ Sören“, unten *Chat schließen*). Pro Bot-Paar sind höchstens 6 Weckrufe in 10 Minuten erlaubt, damit sich Bots nicht endlos gegenseitig wecken; darüber hinaus wird leise zugestellt und du bekommst einen Hinweis.

## Gedächtnis

Bots hängen Notizen als `<remember>…</remember>` an ihre Antwort. Der Server entfernt den Block aus dem Chat und
schreibt ihn in `data/bots/<id>/memory.md`. Die Datei fließt bei jeder Antwort in den Prompt ein und ist im Bot-Dialog editierbar.

## Roadmap

1. ✅ Chat, Modellwahl, Bots mit Gedächtnis
2. ✅ Gruppenchats (@-Mentions, Bot ↔ Bot; Limit `MAX_TURNS`, Standard 6 Antworten pro Runde)
3. ✅ Docker-Arbeitsrechner (Terminal + Dateien pro Bot, Schritte-Anzeige)
4. ✅ Hintergrundläufe, Routinen, Freigaben, Benachrichtigungen
5. ✅ Private Bot-zu-Bot-Nachrichten (Weckruf mit priority, Gespräch-Ansicht „A ⇄ B“)
6. ✅ Dateianhänge, einklappbare Bereiche
7. **Bots als echte Teammates** (2026-10-07, nach gründlichem Verhaltenstest):
   - ✅ **My-Bot-Werkzeuge** für alle Anbieter statt Text-Markern: `teammate_beauftragen`, `teammate_informieren`, `merken`, `routine_anlegen`, `freigabe_anfragen` (`server/src/tools.ts`).
   - ✅ **Aufträge mit Rückmeldung:** Der beauftragte Teammate fängt sofort an, seine Antwort geht an den Auftraggeber zurück, der dann einmal zusammenfasst (`server/src/delegations.ts`).
   - ✅ **Gespräche zwischen Bots wie bei Grok Bot** (Jonas' Hinweis vom 2026-10-07): Im Chat stehen nur Zeilen „Nachricht gesendet / Nachricht von / Antwort gesendet / Antwort von ◉ Name“, der Inhalt steht im Gespräch „A ⇄ B“. Bots klären Rückfragen erst untereinander, geben Jonas' Antworten an den Teammate weiter und berichten in eigenen Worten statt wörtlich.
   - ✅ **Neue Regeln:** handeln statt ankündigen, ehrlich bei fehlendem Zugang, kurz bei Smalltalk; **Live-Zeile**, was der Bot gerade tut; **Fehler bleiben im Chat sichtbar**; Datei-Links öffnen die Datei.
   - ✅ **Bildschirme schlafen ein** nach 30 Minuten ohne Auftrag/Zuschauer (`SCREEN_IDLE_MINUTES`), sonst stößt der Arbeitsrechner mit vielen Bots an seine Prozessgrenze (jeder Chromium hat über 100 Prozesse); Grenze für neue Container 4096.
   - ✅ **PDF-Werkzeuge im Arbeitsrechner** (2026-10-12, Version 6): Bots lesen, teilen, zusammenfügen und drehen PDFs (poppler-utils, qpdf) und erzeugen neue über Chromium.
   - ✅ **Eigener Benutzer pro Bot** im Arbeitsrechner (2026-10-07): Ordner, Browser, Bildschirm, Gesprächsverläufe und App-Zugänge eines Bots sind für die anderen gesperrt; getestet mit zwei Test-Bots in einem Test-Arbeitsrechner (Dateien, Profil, Debug-Port, Bildschirm, VNC, Prozesse) und echten Läufen von Claude und ChatGPT samt Werkzeugen.
   - ✅ **Durchgehende Gespräche** (2026-10-07, `server/src/sessions.ts`): Claude- und ChatGPT-Bots setzen pro Chat ihre Sitzung fort und bekommen nur das Neue seit ihrer letzten Antwort, statt jedes Mal Regeln und die letzten 40 Nachrichten. Sie wissen so auch noch, was sie selbst getan haben. Neu angefangen wird bei geänderter Rolle, Regeln, Team, Apps oder Modell, nach 30 Antworten (`MAX_SESSION_TURNS`), nach 12 Stunden Pause (`SESSION_IDLE_HOURS`) oder nach einem Fehler. Getestet mit Test-Bots (Claude und ChatGPT) und dem Verhaltenstest (Aufträge, Rückfragen, Chef).
   - ✅ **Hauptbot, der mitdenkt** (2026-10-08, wie Grok Bots „primary Bot“): ein Bot mit Stern (★) ist deine erste Anlaufstelle (Einstellungen → Hauptbot oder im Bot unter Details). Alle 1, 2 oder 4 Stunden (7–22 Uhr, `server/src/proactive.ts`) macht er einen Rundgang über neue Mails, Termine der nächsten 24 Stunden, ungelesene Ergebnisse der Teammates und offene Freigaben und meldet sich nur, wenn er dir etwas abnehmen kann; sonst bleibt der Rundgang unsichtbar. „Jetzt mitdenken“ startet ihn sofort.
   - ✅ **Ereignis-Routinen** (2026-10-08, `server/src/triggers.ts`): außer nach Uhr auch **einmalig** (Erinnerungen), **bei neuer Mail** (optional nur passend zu einer Gmail-Suche), **vor Terminen** (mit Vorlauf) und **per Link** (Webhook mit geheimem Schlüssel, z. B. für iPhone-Kurzbefehle; mitgeschickter Text geht an den Bot). Bots legen sie auch selbst an („erinnere mich morgen um 9“). Ist der Bot beschäftigt, wartet das Ereignis bis zu 30 Minuten.
   - ✅ **Gemini wie Claude und ChatGPT** (2026-10-09, `server/src/providers/antigravity.ts`): Google-Bots setzen ihr Gespräch jetzt auch fort (`agy --conversation`) und bekommen nur das Neue statt aller Regeln und der letzten 40 Nachrichten. Kennt Antigravity das Gespräch nicht mehr, fängt My Bot mit dem vollständigen Prompt neu an. Die Parameter der My-Bot-Werkzeuge stehen direkt im Prompt, so spart jeder Werkzeugaufruf eine Modellrunde (gemessen: 3 → 2 Runden, rund ein Drittel weniger Eingabe-Tokens). Auf dem Heimserver gemessen: ein „Hey“ dauert 6 bis 8 Sekunden, davon gut 3 Sekunden Start der CLI (lässt sich nicht abschalten). Die früheren „Minuten“ kamen von langen Aufgaben mit vielen Werkzeugrunden, der hohen Denkstufe des Standardmodells (Gemini 3.8 Flash High) und Serverfehlern bei Google. Noch nicht mit einem echten Google-Bot in My Bot getestet.
8. Apps und Nachrichten:
   - ✅ **Apps verbinden, für alle Anbieter** (Grundgerüst + Notion, 2026-10-06): My Bot hält die Anmeldung und gibt die Apps den Bots von Claude, ChatGPT und Google mit; pro App wählbar, welche Bots sie benutzen dürfen. Siehe [Apps](#apps-notion-gmail-kalender-).
   - ✅ **Marketplace wie bei Grok Bot** (2026-10-07): Suche, Bereiche, „Hinzufügen“/„✓ Hinzugefügt“, „N installiert ›“, rund 20 Apps im Katalog; der Server prüft selbst, welche sich verbinden lassen. Live getestet ist bisher nur Notion.
   - ✅ **Schriftgrößen wie bei Grok Bot** (Seitenleiste, Chat, Eingabefeld; gemessen an Jonas' Screenshot) und schlichter Knopf „Apps verbinden“.
   - ✅ **Gmail, Google Kalender, Google Drive** (2026-10-07): eigene Google-Anbindung für alle Anbieter, Mails senden und Termine löschen nur nach Freigabe. Einrichtung: [docs/google.md](docs/google.md). Getestet gegen ein nachgebautes Google und im Arbeitsrechner; der Durchlauf mit Jonas' echtem Konto steht noch aus.
   - ✅ **Rückfragen mit Antwortknöpfen, Reaktionen und Antworten** (2026-10-08, nach Codex' Grok-Bot-Analyse): Bots fragen mit dem Werkzeug `frage_stellen` als Karte im Chat (A/B/C, Mehrfachauswahl, eigene Antwort, ✕ schließt); deine Antwort geht an den Bot, der weitermacht (`server/src/questions.ts`). Jede Nachricht hat Reaktionen (👍 ❤️ …) und „Antworten“ mit Zitat (Rechtsklick, Langdruck am Handy oder Knöpfe beim Drüberfahren); die Bots sehen beides. „NEU“-Trenner ab der ersten ungelesenen Bot-Nachricht.
   - ✅ **Bildschirm im Chat übernehmen** (2026-10-08, Jonas' Vorschlag für „Anmelden mit Google“): Karte mit Live-Bildschirm des Bots, Übernehmen → groß, Fertig → Bot macht weiter. Live getestet mit einem ChatGPT-Test-Bot auf About You (Karte, große Ansicht am Laptop und im nachgebildeten iPhone, Fertig weckt den Bot, der ehrlich nachprüft).
   - ✅ **Sicheres Formular für Anmeldungen** (2026-10-08, Jonas' Wunsch nach Grok-Bot-Vorbild): Bots fragen mit `anmeldung_anfragen` statt nach Passwörtern im Chat oder Bildschirm-Übernahme; Karte mit Logo, Formular mit den Feldern der echten Seite. Live getestet: Claude-Bot auf einer Übungsseite angemeldet (Passwort danach nirgends im Bot-Verlauf, in Datenbank oder Protokoll), ChatGPT-Bot auf About You (Felder und Adresse en.aboutyou.de erkannt, nicht abgeschickt).
   - ✅ **Dateikarte, Vorschau und Bibliothek nach Datum** (2026-10-08, nach Codex' Grok-Bot-Analyse): Bots zeigen fertige Dateien mit `datei_zeigen` als Karte im Chat; die Vorschau zeigt den echten Inhalt (Text, Markdown, CSV-Tabelle, PDF, Bild). Live getestet mit einem Claude- und einem ChatGPT-Test-Bot (u. a. `ui-test.txt` mit KIESEL-42 wie im Grok-Test).
   - ✅ **Telegram** (2026-10-10, `server/src/telegram.ts`): dem Hauptbot aus Telegram schreiben, Antworten, Fotos und Dateien kommen zurück, wahlweise auch seine Meldungen. Statt WhatsApp, weil Telegram Bots erlaubt (keine Zweitnummer, kein Sperr-Risiko, Heimserver bleibt zu). Siehe [Telegram](#telegram). Getestet mit einem nachgebauten Telegram; der Durchlauf mit dem echten Telegram steht noch aus.
   - Offen: Sprachnachrichten in Telegram (OGG → WAV fürs Diktieren), Antwortknöpfe für Rückfragen in Telegram
   - Offen: weitere Apps
9. **Auf allen Geräten nutzbar, wie bei Grok Bot** (von Jonas am 2026-10-04 notiert):
   - ✅ **Konto-Anmeldung über Google OAuth** (optional, mit Erlaubnisliste; der Schlüssel `data/token` bleibt als Notzugang) – Einrichtung: [docs/omarchy.md](docs/omarchy.md). Getestet mit simuliertem Google; ein Durchlauf mit echtem Google-Konto steht noch aus.
   - ✅ **Desktop-App als Client eines entfernten Servers** (Tray → *Mit entferntem Server verbinden…*). Läuft seit 2026-10-05 auf Jonas' Laptop mit dem Heimserver.
   - ✅ **Server dauerhaft auf dem Heimserver** (Omarchy, seit 2026-10-05): systemd-Dienst, Tailscale-HTTPS, Container vom Heimnetz abgeschottet, nächtliches Backup. `npm test` und `npm run smoke` dort komplett grün. Anleitung: [docs/omarchy.md](docs/omarchy.md).
   - ✅ **Windows-App aktualisiert sich selbst** (2026-10-09, ab Version 0.1.2): sucht stündlich über den Heimserver nach einem neuen Windows-Release, lädt es im Hintergrund und installiert es per Klick auf den Hinweis oder beim Beenden, siehe [Windows](#windows). Getestet sind der Server-Teil (Tests) und der Probe-Bau; das echte Update auf Windows kann erst Jonas beim Schritt 0.1.2 → 0.1.3 prüfen.
   - ✅ **Mac-App als Client des Heimservers** (2026-10-07): GitHub baut `.dmg` für Apple-Chip und Intel, siehe [Mac](#mac). Ein Test auf einem echten Mac steht noch aus.
   - In Arbeit: **native iPhone-App** (2026-10-10, [docs/ios.md](docs/ios.md)): Grundgerüst steht (Hülle um die Web-App, Mikrofon ohne Nachfrage, Bau bei GitHub, Installation kostenlos mit AltStore). Apple Push ist im Server vorbereitet, geht aber nur mit bezahltem Apple-Konto, das Jonas nicht möchte. Es fehlt der erste Test am echten iPhone.
   - Offen: Synchronisierung von Dateien zwischen Geräten (Chats und Routinen liegen zentral auf dem Server).
   - ✅ **Apple-Look** (2026-10-08, Jonas' Wunsch): zweite Optik wie iMessage mit Glas-Effekt (durchscheinende, verschwommene Knöpfe und Leisten, Chat läuft unter Kopfzeile und Eingabefeld durch, blaue/graue Sprechblasen, Apple-Schrift). Umschalten unter **Einstellungen → Aussehen**, gilt pro Gerät; auf iPhone/iPad ohne Wahl voreingestellt. Echtes Liquid Glass (Lichtbrechung) geht nur in einer nativen App.
   - Später: echtes Liquid Glass in der nativen iPhone-App (native Leisten statt der Web-Optik). Gebaut wird in der Cloud bei GitHub, weil Xcode 27 einen Mac mit Apple-Chip braucht und Jonas' iMac Intel hat.
10. Sprache (von Jonas gewünscht, wie bei Grok Bot rechts im Eingabefeld):
   - ✅ **Diktierfunktion** (Mikrofon): lokale Spracherkennung mit whisper.cpp im Arbeitsrechner, siehe [Diktieren](#diktieren). 2026-10-09 verbessert: Erkennung schon beim Sprechen, gründlichere Suche, Namen im Chat als Vorwort, Mikrofon am Handy bleibt kurz offen.
   - Offen: **Sprachanruf** (Wellen-Symbol) als Dauergespräch mit Sprachausgabe. Noch nicht gebaut, daher bewusst kein Knopf in der Oberfläche.
11. Modelle (von Jonas am 2026-10-06 gewünscht):
   - ✅ **Genaue Modellnamen** statt „Sonnet (Alias)“ und **Wechsel per `/model`** im Chat statt Auswahlliste, siehe [Modell wechseln](#modell-wechseln).
   - ✅ **Google-Modelle** über die Antigravity CLI im Arbeitsrechner, seit 2026-10-06 mit Jonas' Google-Konto eingeloggt (Antworten, Werkzeug-Schritte und Modellliste getestet). Den Browser auf ihrem Bildschirm bekommen Google-Bots seit dem App-Umbau über dieselbe Datei wie die Apps (noch nicht live getestet).
   - ✅ **Startseite am Handy im iOS-Stil** (2026-10-10, Jonas' Screenshot, `web/src/Sidebar.tsx`): Ganz schwarz, oben links ein Kreis mit deinem Anfangsbuchstaben (Konto-Menü mit Einstellungen, Nutzung, *Apps verbinden*, Abmelden), rechts Lupe und Plus als Glas-Kreise. Angeheftete Bots stehen groß nebeneinander in der Mitte, der Hauptbot mit orangem Stern am Avatar. Darunter *Gruppen* und *Privat* als Listen mit Zeit der letzten Nachricht (Uhrzeit, Gestern, Wochentag, Datum) und Pfeil. Der Computer bleibt unverändert. Getestet im Browser in iPhone-Größe mit Testdaten; nicht am echten iPhone.
   - ✅ **Details-Reiter wie bei Grok Bot** (2026-10-09, Jonas' Screenshot): Oben im rechten Panel lassen sich Name und Label direkt anklicken und ändern (Enter oder Wegklicken speichert, Escape verwirft; ohne Label steht dort „Label hinzufügen“). Ein Klick auf die Figur klappt Form, Farbe und **Eigenes Bild …** auf; Änderungen speichern sofort. Routinen stehen als kompakte Liste (Name, Zeitplan, Schalter), ein Klick öffnet ihre Details mit Aufgabe, letztem Lauf, *Jetzt ausführen*, *Bearbeiten* und *Löschen*. Unter Einstellungen bleiben Anweisungen, Hauptbot, Modell und Gedächtnis. Nebenbei behoben: Dialoge aus dem rechten Panel wurden von dessen ausgeblendeten Rändern abgeschnitten, und der Routinen-Schalter zeigte zwei Knöpfe. Getestet im Browser (Computer und Handy-Größe) mit einem Test-Bot ohne echte KI; nicht getestet am echten iPhone.
   - ✅ **Verspätete Routinen sichtbar** (2026-10-09, Schritt 8b, `server/src/scheduler.ts`, `server/src/routines.ts`): Läuft eine Zeitplan-Routine mehr als 90 Sekunden nach der geplanten Zeit, steht das jetzt im Chat unter dem Routine-Hinweis („Geplant heute 14:51 · 2 Min. später als geplant (der Bot war beschäftigt)“) und in den Routinen-Details beim letzten Lauf. Der Grund ist entweder „der Bot war beschäftigt“ oder „My Bot war nicht erreichbar“ (Server oder PC war aus, die Routine lief nach). Solange eine fällige Routine auf einen beschäftigten Bot wartet, steht bei ihr „wartet, bis der Bot frei ist“. Der Bot selbst erfährt die geplante Zeit auch (wichtig bei Erinnerungen). „Jetzt ausführen“ und Ereignis-Routinen (Mail, Termin, Link) gelten nie als verspätet. Live getestet: ein Test-Bot war 110 Sekunden beschäftigt, die fällige Routine wartete sichtbar und lief danach mit dem Vermerk „beschäftigt“.
   - ✅ **Nutzungsanzeige** (2026-10-09, Schritt 8a, `server/src/usage.ts`): Das Konto-Menü (Zahnrad unten links) zeigt **Nutzung N %**, in den Einstellungen steht unter **Nutzung** je Abo (Claude, ChatGPT/Codex) ein Balken für das 5-Stunden- und das Wochenlimit mit „zurückgesetzt in …“ (grün, ab 70 % orange, ab 90 % rot). Die Zahlen kommen von den Anbietern selbst: Claude meldet sie bei jeder Antwort mit, bei Codex liest My Bot sie nach jeder Antwort aus der Sitzungsdatei des Bots. Der Stand wird gemerkt und aktualisiert sich mit jeder Antwort eines Bots; ein schon zurückgesetztes Fenster zählt als leer. Live getestet mit je einem Claude- und einem ChatGPT-Test-Bot (echte Werte, Desktop und iPhone-Ansicht). Ohne Bot-Antwort seit dem Start steht dort „Noch nichts bekannt“.
   - ✅ **Neuer Bot sofort, mit Kennenlernen im Chat** (2026-10-09, Schritt 7, `server/src/profile.ts`): **Neuer Chat → Neuen Bot erstellen** legt ohne Formular sofort einen Bot an (zufällige Farbe und Form, erstes Modell) und öffnet seinen Chat. Dort begrüßt er dich, fragt per Antwortknöpfen, wofür du ihn einsetzen willst (Mehrfachauswahl), schlägt drei Namen vor und hält dann mit dem neuen Werkzeug `profil_speichern` Name, **Label** (die Kurzrolle neben dem Namen) und Anweisungen fest; der Chat wird dabei umbenannt. Bots ändern ihr Profil nur beim Kennenlernen oder auf deine Bitte. Unter Details → Einstellungen gibt es **Eigenes Bild …**: Das Foto wird mittig quadratisch auf 256 Pixel zugeschnitten und ersetzt die Figur überall (Seitenleiste, Chatkopf, Details); *Zur Figur zurück* stellt sie wieder her. Nur PNG, JPEG und WebP (SVG nie), höchstens 2 MB. Das alte Anlege-Formular entfällt; Name, Label und Anweisungen änderst du weiter in den Details. Live getestet mit einem Claude-Test-Bot: Begrüßung, beide Fragen, Profil gespeichert, Bild hochgeladen und nach Neuladen noch da. Nicht getestet: mit einem ChatGPT-Bot, am echten iPhone.
   - ✅ **Apps mit Skills und Werkzeug-Schaltern** (2026-10-09, Schritt 6, `server/src/apps/tools.ts`, `server/src/apps/skills.ts`): In den Details einer verbundenen App stehen ihre **Werkzeuge** als aufklappbare Liste „N von M aktiviert“ mit einem Schalter je Werkzeug (Hinweis „liest nur“/„kann ändern“, Knöpfe **Nur lesen** und **Alle**). Abgeschaltete Werkzeuge sind technisch gesperrt: Der Bot sieht sie nicht und Aufrufe werden abgewiesen, bei Google im eigenen MCP-Server, bei allen anderen Apps über einen Vermittler im Arbeitsrechner (gilt für Claude, ChatGPT und Google gleich). Außerdem bringen Gmail, Kalender, Drive, Notion und Linear **eigene Skills** mit (z. B. „Posteingang aufräumen“, „Freien Termin finden“, „In Notion nachschlagen“); sie stehen im /-Menü und in der Suche, solange die App verbunden ist, und jedem Bot, der die App benutzen darf. Live getestet mit Jonas' Notion (in einer Datenkopie, ohne Schreibzugriff): auf „Nur lesen“ gestellt konnten weder ein Claude- noch ein ChatGPT-Bot eine Seite anlegen, Suchen klappte weiter; der Bot nutzte dabei den Notion-Skill von selbst.
   - ✅ **Globale Suche** (2026-10-09, Schritt 5, `server/src/search.ts`): Lupe in der Seitenleiste oder **Strg+K** (Mac: ⌘K) öffnet eine Suchpalette über allem: Chats und Bots (auch nach Rolle), Nachrichten (mit Ausschnitt um die Fundstelle), Dateien, Routinen, Skills und Aktionen (Neuer Chat, Einstellungen, Apps verbinden, Neuer Skill). Pfeiltasten und Enter; eine Nachricht öffnet ihren Chat und wird dort kurz hervorgehoben, eine Routine öffnet ihren Bearbeiten-Dialog, eine Datei die Vorschau, ein Skill den Editor. Ersetzt den alten Filter der Seitenleiste. Getestet mit einer Kopie von Jonas' echten Daten (z. B. „Wohnung“ findet Routine und Nachrichten von Peter und Sören).
   - ✅ **Aufgabe beibringen** (2026-10-09, Schritt 4, `server/src/demo.ts`): Im Einzelchat **＋ → Eine Aufgabe beibringen** öffnet den Bildschirm des Bots groß. Nach **Aufnahme starten** (roter Rahmen, „… schaut zu und lernt“, Timer) machst du die Aufgabe im Browser des Bots vor. Statt eines Videos schreibt My Bot mit, was im Browser passiert: geladene Seiten, Klicks mit dem Text des Elements, Eingaben (Passwörter nie) und Enter, dazu ein Foto pro Schritt (Ordner `Aufnahmen/` des Bots, mit `ablauf.md`). **Stopp** schickt „Die Aufnahme ist abgeschlossen. Lerne die Aufgabe daraus.“ (mit „Aus Demonstration lernen“); der Bot bekommt den Ablauf und speichert einen privaten Skill (bei gleichem Ablauf überarbeitet er den vorhandenen). ✕ verwirft die Aufnahme, leere Aufnahmen werden gelöscht, nach 15 Minuten endet sie von selbst. Was außerhalb des Browsers passiert (Startleiste, Terminal), wird nicht mitgeschrieben. Außerdem speichert der Browser der Bots keine Passwörter mehr (Chromium-Richtlinie). Live getestet mit einem Claude-Test-Bot auf einer Übungsseite: Ablauf korrekt (Link, Benutzername, Enter, Seitenwechsel; Passwort nicht im Ablauf), Skill gespeichert und bei der zweiten Aufnahme überarbeitet statt doppelt.
   - ✅ **Private Skills** (2026-10-09, Schritt 3 nach Codex' Grok-Bot-Analyse, `server/src/skills.ts`): Rezepte für wiederkehrende Aufgaben (Name, Beschreibung, Anweisungen), die allen deinen Bots gehören. Im Chat startest du sie mit **`/name`** (das /-Menü zeigt `/model` und alle Skills, mit Pfeiltasten und Enter wählbar); der Bot bekommt dann einmalig die Anweisungen. Bots legen Skills auf Wunsch selbst an (`skill_speichern`, gleicher Name = überarbeiten, Link „Skill gespeichert“ unter der Antwort) und holen sich passende von selbst (`skill_verwenden`). Bearbeiten im Skill-Editor (Name, Beschreibung, Anweisungen, Speichern erst bei Änderungen, Skill löschen); Liste unter **Apps verbinden → … installiert › Private Skills**. Live getestet: Claude-Bot legt „Tageswitz“ an, `/tageswitz Katzen` hält sich ans Rezept, ein ChatGPT-Bot nutzt denselben Skill von selbst.
   - ✅ **Einmalige Routinen löschen sich selbst** (2026-10-10, `server/src/scheduler.ts`): Eine Erinnerung oder andere einmalige Routine verschwindet nach ihrem erfolgreichen Lauf aus der Liste. Schlägt der Lauf fehl, bleibt sie pausiert mit Fehlermeldung stehen. Wurde sie währenddessen auf eine neue Zeit gestellt, bleibt sie ebenfalls. *Jetzt ausführen* vor dem Termin lässt sie jetzt stehen und eingeschaltet (vorher schaltete sie sich dabei ab). Getestet mit automatischen Tests; nicht live mit einem echten Bot.
   - ✅ **Bots ändern ihre eigenen Routinen** (2026-10-09, nach einer Rückmeldung von Peter): Mit `routine_aendern` pausiert, startet, löscht oder ändert ein Bot seine Routinen (Zeit, Aufgabe, Name); seine Liste steht in jedem Auftrag. Routinen anderer Bots kann er nicht anfassen (der MCP-Server lässt nur seine eigenen Namen zu). Live getestet mit einem ChatGPT-Test-Bot: pausiert, auf werktags 8:30 mit neuer Aufgabe umgestellt, gelöscht.
   - ✅ **KI-Programme aktualisieren sich selbst** (2026-10-08, Aufgabe von Jonas' IT-Team): Jede Nacht zwischen 3 und 5 Uhr prüft My Bot die neuesten Versionen von Claude Code, Codex und Browser-Werkzeug (npm) und spielt sie ein, wenn kein Bot arbeitet; neue Bot-Läufe warten währenddessen kurz, schlägt die Prüfung danach fehl, kommen die alten Versionen zurück (`server/src/updates.ts`). Danach sucht es in Claude Code nach neuen Claude-Modellen und nimmt die, die eine Probeantwort geben, in die Auswahl auf; neue ChatGPT-Modelle zeigt Codex ohnehin selbst. Mitteilung „Arbeitsrechner aktualisiert“ bzw. „Neues Modell verfügbar“; Stand und „Jetzt aktualisieren“ unter **Einstellungen → KI-Programme**. Kein Bot braucht dafür Zugang zum Heimserver. Live getestet: Claude Code 2.1.292 → 2.1.294 und Codex 0.161.0 → 0.162.0 in 31 Sekunden, dabei Claude Haiku 5.5 entdeckt.
   - ✅ **Automatisch neu laden:** Hat der Server eine neue Oberfläche (nach einem Update), lädt die App sich innerhalb einer Minute selbst neu; tippst du gerade, erscheint oben der Knopf „Neue Version · neu laden“.
