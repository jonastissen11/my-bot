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
- **Gmail, Google Kalender, Google Drive** brauchen einmalig ein eigenes Google-Cloud-Projekt (Anleitung: [docs/google.md](docs/google.md)); bis dahin stehen sie als „Bald“ da. Mails senden und Termine löschen geht nur über eine Freigabe-Karte, die genau zeigt, was passiert; erst beim **Genehmigen** führt My Bot es selbst aus (oder gleich, wenn eine deiner Freigabe-Regeln es erlaubt).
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

- **Anmelden:** In *Einstellungen → Gerät koppeln* zeigt ein angemeldetes Gerät einen **6-stelligen Code** (5 Minuten, einmal gültig, nach 5 Fehlversuchen 1 Minute Sperre). Den Code gibt man auf dem neuen Gerät ein. Alternativ der Schlüssel aus `data/token`.
- **HTTPS:** Der Server bleibt auf `127.0.0.1`; ein Proxy davor (z. B. `tailscale serve`) liefert HTTPS. Kommt `x-forwarded-proto: https` an, setzt der Server das Cookie als `Secure`.
- **Push-Hinweise:** *Einstellungen → Benachrichtigungen → Aktivieren* meldet das Gerät für Web Push an (Server: `web-push`, Schlüssel `data/vapid.json`, Kontaktadresse per `VAPID_SUBJECT`). Gepusht wird an jedes Gerät, dessen App gerade nicht offen ist (eine offene Oberfläche am PC verhindert den Push aufs Handy nicht mehr); eine Handy-App im Hintergrund trennt dafür ihre Live-Verbindung. Beim Öffnen frischt die Handy-App ihre Anmeldung auf, falls iOS sie verworfen hat. Auf dem iPhone geht das nur in der zum Home-Bildschirm hinzugefügten App (iOS ab 16.4) über HTTPS.
- **Heimserver:** Anleitung für Omarchy/Arch Linux mit systemd, Tailscale HTTPS, nächtlichem Backup (`scripts/backup.sh`) und Docker-Abschottung (`scripts/omarchy-firewall.sh`): [docs/omarchy.md](docs/omarchy.md).
- **Technik:** `web/public/manifest.webmanifest`, `web/public/sw.js` (Oberfläche und zuletzt gesehene Chats offline; Push-Handler), `server/src/push.ts`, Symbole aus `desktop/make-icon.mjs`, `server/src/pairing.ts`.

## Bedienung (nach dem Vorbild von Grok Bot)

- Jeder Teammate hat **einen** dauerhaften Chat. Gruppen sind eigene Unterhaltungen.
- `＋` oben links öffnet die „An:“-Leiste: neuer Bot, neue Gruppe oder direkt einen Chat öffnen (Tippen filtert, Pfeiltasten + Enter). Rechtsklick auf eine Unterhaltung: anheften, verschieben (auch in eigene Bereiche), ungelesen, umbenennen, ausblenden.
- **Schmale Seitenleiste** (am Computer, wie bei Grok Bot): Knopf oben in der Seitenleiste oder **Strg+B** (Mac: ⌘B) klappt sie auf eine Leiste nur mit den Avataren ein (angeheftete, Gruppen, Bots und eigene Bereiche durch Linien getrennt, Name beim Drüberfahren, Punkt bei Ungelesenem); unten Neuer Chat, Apps verbinden und Einstellungen. Gilt pro Gerät.
- Rechtes Panel: bei Bots *Details* (Routinen und Einstellungen) · *Bibliothek* · *Computer*; Name, Label und Aussehen änderst du oben direkt durch Anklicken (Figur antippen klappt Form, Farbe und eigenes Bild auf), Routinen stehen als kurze Liste mit Schalter und öffnen beim Antippen ihre Details; bei Gruppen *Details* · *Bibliothek* (`/shared`) · *Mitglieder* (Teammates hinzufügen und entfernen).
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
- **Am Handy** bleibt das Mikrofon nach einer Aufnahme offen (Mikrofon-Symbol in der Statusleiste), damit nicht jede Aufnahme neu um Erlaubnis fragt: am iPhone, bis die App in den Hintergrund geht, sonst 3 Minuten; im Hintergrund wird es sofort freigegeben. iPhone: Einstellungen → Apps → Safari → Einstellungen für Websites → Mikrofon → „Erlauben“; die installierte Web-App fragt trotzdem oft einmal pro Öffnen (Grenze von Apple). Android/Chrome: bei der Frage „Bei jedem Besuch zulassen“ wählen.
- Sprache: Deutsch. Andere Sprache oder automatische Erkennung mit `DICTATION_LANGUAGE=en` bzw. `auto` (z. B. in `~/.config/mybot.env`).
- Das Mikrofon geht nur über HTTPS oder `localhost` (am Handy also über die Tailscale-Adresse). Beim ersten Mal fragt der Browser nach der Erlaubnis, in der Desktop-App ein eigenes Fenster („Darf My Bot dein Mikrofon benutzen?“). Ein „Erlauben“ merkt sich die App, nach „Nicht erlauben“ fragt sie beim nächsten Klick wieder.
- Ältere Arbeitsrechner haben die Spracherkennung noch nicht. Dann erscheint im Reiter **Computer** der Hinweis *Update für den Arbeitsrechner verfügbar* → **Aktualisieren** (einige Minuten, braucht rund 5 GB freien Speicher; das alte Image wird danach gelöscht).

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
   - ✅ 15 erledigte Punkte, Details in [docs/verlauf.md](docs/verlauf.md)
8. Apps und Nachrichten:
   - ✅ 8 erledigte Punkte, Details in [docs/verlauf.md](docs/verlauf.md)
   - Offen: weitere Apps
9. **Auf allen Geräten nutzbar, wie bei Grok Bot** (von Jonas am 2026-10-04 notiert):
   - ✅ 9 erledigte Punkte, Details in [docs/verlauf.md](docs/verlauf.md)
   - Verworfen: **native iPhone-App** (2026-10-12, zu aufwändig; Reste 2026-11-15 entfernt). Fürs Handy gibt es die Web-App vom Home-Bildschirm.
   - Offen: Synchronisierung von Dateien zwischen Geräten (Chats und Routinen liegen zentral auf dem Server).
10. Sprache (von Jonas gewünscht, wie bei Grok Bot rechts im Eingabefeld):
   - ✅ 1 erledigter Punkt, Details in [docs/verlauf.md](docs/verlauf.md)
   - ✅ **Sprachanruf** (2026-11-15, Paket 7c): Hörer oben rechts im Chat eines Bots.
11. Modelle (von Jonas am 2026-10-06 gewünscht):
   - ✅ 15 erledigte Punkte, Details in [docs/verlauf.md](docs/verlauf.md)
12. **Verbesserungsliste vom 14.11.2026** (Projektordner `system-review/verbesserungen.md`, Jonas: „alles umsetzen“), in Paketen:
   - ✅ 11 erledigte Punkte, Details in [docs/verlauf.md](docs/verlauf.md)
13. **Ein Hauptbot für alles** (2026-11-15, Jonas: „wie bei ChatGPT Dots und Claude Duet“):
   - ✅ 3 erledigte Punkte, Details in [docs/verlauf.md](docs/verlauf.md)
