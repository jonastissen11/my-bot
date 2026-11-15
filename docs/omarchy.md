# My Bot auf dem Heimserver (Omarchy / Arch Linux)

Ziel: Der Server läuft dauerhaft auf dem Heimserver, alle Geräte (Handy, Laptop, PC) öffnen My Bot über die **Tailscale-HTTPS-Adresse**. Der Server selbst hört nur auf `127.0.0.1`; HTTPS und Erreichbarkeit übernimmt `tailscale serve`.

> Stand 2026-10-05: läuft auf Jonas' Heimserver (Omarchy, Node 26 über mise). `npm test` und `npm run smoke` sind dort komplett grün, inklusive Arbeitsrechner, Bildschirm/Browser und beider Anbieter.

## 1. Voraussetzungen

```bash
sudo pacman -S --needed git docker tailscale
sudo systemctl enable --now docker tailscaled
sudo usermod -aG docker $USER        # danach neu anmelden
sudo tailscale up
```

Node 22 oder neuer wird gebraucht (`node:sqlite`). Auf Omarchy kommt Node über **mise** (`mise use -g node@26`); `node -v` prüfen. Wichtig für den Dienst: Es gibt dann kein `/usr/bin/npm`, deshalb steht in der Service-Datei der Pfad zu den mise-Shims (siehe 3.).

## 2. Installieren

```bash
mkdir -p ~/Projects && cd ~/Projects
gh repo clone jonastissen11/my-bot && cd my-bot     # privates Repo: vorher `gh auth login` (Browser-Login)
npm install
npm run build -w web            # baut die Oberfläche nach web/dist
npm test
```

Daten liegen in `~/Projects/my-bot/data` (Datenbank, Schlüssel `token`, `vapid.json`, Arbeitsordner der Bots). Anderen Ort mit `MYBOT_DATA_DIR=/pfad` einstellen.

## 3. Als Dienst starten (systemd, Benutzerdienst)

`~/.config/systemd/user/mybot.service`:

```ini
[Unit]
Description=My Bot
After=network-online.target docker.service

[Service]
WorkingDirectory=%h/Projects/my-bot/server
# node, npm, claude und codex kommen über mise
Environment=PATH=%h/.local/share/mise/shims:%h/.local/bin:/usr/local/bin:/usr/bin:/bin
Environment=PORT=3001
EnvironmentFile=-%h/.config/mybot.env
ExecStart=%h/.local/share/mise/shims/npm run start
Restart=on-failure
RestartSec=3

[Install]
WantedBy=default.target
```

Einstellungen und Geheimnisse stehen in `~/.config/mybot.env` (nicht im Git, `chmod 600`):

```ini
# Pflicht für Push-Hinweise aufs iPhone: eine echte Kontaktadresse (mailto: oder https://)
VAPID_SUBJECT=mailto:du@example.com
# Adresse, unter der My Bot erreichbar ist (mit Port, falls nicht 443; siehe 4.)
PUBLIC_URL=https://<rechner>.<tailnet>.ts.net:8443
```

```bash
systemctl --user daemon-reload
systemctl --user enable --now mybot
loginctl enable-linger $USER          # Dienst läuft auch ohne angemeldeten Benutzer
journalctl --user -u mybot -f         # Log
```

Nach Änderungen an `mybot.env`: `systemctl --user restart mybot`.

## 4. HTTPS über Tailscale

```bash
tailscale serve status                # ist Port 443 schon belegt?
tailscale serve --bg --https=8443 http://127.0.0.1:3001
```

Auf Jonas' Server belegt ein anderer Dienst schon Port 443, deshalb läuft My Bot auf **8443**: `https://<rechner>.<tailnet>.ts.net:8443`. Ist 443 frei, geht auch `--https=443` (dann ohne `:8443` in Adresse und `PUBLIC_URL`). `sudo` ist nur nötig, wenn dein Benutzer nicht als Tailscale-Operator eingetragen ist (`sudo tailscale set --operator=$USER`).

In der Tailscale-Verwaltung müssen *MagicDNS* und *HTTPS-Zertifikate* aktiviert sein. Die Adresse ist nur im Tailnet erreichbar (nicht `funnel` verwenden, sonst wäre sie öffentlich).

Der Server erkennt das HTTPS am Header `x-forwarded-proto` und setzt das Anmelde-Cookie dann als `Secure`.

## 5. Geräte anmelden

1. Einmal anmelden: den Schlüssel mit `cat ~/Projects/my-bot/data/token` anzeigen und `https://<rechner>.<tailnet>.ts.net:8443/?key=<schlüssel>` öffnen (der Schlüssel verschwindet danach aus der Adresszeile).
2. Dort *Einstellungen → Gerät koppeln* → 6-stelliger Code.
3. Auf dem Handy `https://<rechner>.<tailnet>.ts.net:8443` öffnen, Code eingeben.
4. **iPhone:** Safari → Teilen → *Zum Home-Bildschirm*, **von dort öffnen** und *noch einmal* einen Code erzeugen und eingeben (die installierte App hat eigenen Cookie-Speicher). Danach in *Einstellungen → Benachrichtigungen → Aktivieren* (nötig für Push, iOS ab 16.4).

### Optional: Anmeldung mit Google

Statt Kopplungs-Code geht auch „Mit Google anmelden“. Google bestätigt nur, wer du bist; wer hinein darf, bestimmt die Erlaubnisliste (ohne sie bleibt die Funktion aus).

1. In der [Google Cloud Console](https://console.cloud.google.com/) ein Projekt anlegen (oder ein vorhandenes nehmen) → *APIs & Dienste → OAuth-Zustimmungsbildschirm*: Typ *Extern*, App-Name „My Bot“, deine Adresse als Support-E-Mail. Status *Testing* genügt; deine Google-Adresse unter *Testnutzer* eintragen.
2. *Anmeldedaten → Anmeldedaten erstellen → OAuth-Client-ID*, Typ **Webanwendung**. Bei *Autorisierte Weiterleitungs-URIs* eintragen: `https://<rechner>.<tailnet>.ts.net:8443/api/login/google/callback` (genau wie `PUBLIC_URL`, mit Port)
3. In `~/.config/mybot.env` ergänzen, dann `systemctl --user restart mybot`:
   ```ini
   GOOGLE_CLIENT_ID=…apps.googleusercontent.com
   GOOGLE_CLIENT_SECRET=…
   GOOGLE_ALLOWED_EMAILS=du@gmail.com
   ```
   (Mehrere Adressen mit Komma trennen.)
4. Auf der Anmeldeseite erscheint jetzt **Mit Google anmelden**. Im Browser geht es direkt zu Google und zurück.

**Desktop-App als Client des Heimservers:** Tray-Symbol → *Mit entferntem Server verbinden…* → Adresse eintragen (oder `MYBOT_REMOTE_URL`/`--server=`). Die App startet dann keinen eigenen Server und kein Docker. *Mit Google anmelden* öffnet den normalen Browser (Google sperrt eingebettete Fenster) und zeigt danach einen 6-stelligen Code, den man in der App eingibt. Zurück zum lokalen Server: Tray → *Eigenen lokalen Server verwenden*.

Die Google-Anmeldung vergibt dasselbe Sitzungs-Cookie wie der Schlüssel; der Schlüssel in `data/token` bleibt als Notzugang gültig.

## 6. Claude/ChatGPT-Logins und Arbeitsrechner

In der App: Bot öffnen → *Computer → Einrichten*. Das Docker-Image `mybot-computer` wird gebaut (ca. 3,8 GB, dauert einige Minuten; vorher freien Platz prüfen).

**Sobald der Arbeitsrechner läuft, antworten alle Bots aus dem Container**, nicht mehr über die CLIs auf dem Server. Die Logins vom Server gelten dort nicht. Ohne Login im Container erscheint im Chat „Not logged in · Please run /login“ (`/login` im Chat hilft nicht, das ist nur Text an den Bot).

Einmal im Container anmelden, in einem **normalen SSH-Fenster** (die Befehle fragen nach einer Eingabe). Einen Browser auf dem Server braucht es nicht: Den angezeigten Link auf einem beliebigen Gerät öffnen.

```bash
docker exec -it mybot-computer claude auth login            # Link öffnen, danach den Code ins Terminal einfügen
docker exec -it mybot-computer codex login --device-auth    # Link öffnen, dort den angezeigten Code eingeben
```

Die Logins liegen im Docker-Volume `mybot-auth` und überstehen Neustarts. Prüfen: `docker exec mybot-computer claude auth status`, `docker exec mybot-computer codex login status`.

Die Bots, die auf dem Host laufen (ohne Arbeitsrechner), brauchen `claude` und `codex` im `PATH` des Dienstes; mit den mise-Shims aus 3. ist das erledigt, sonst `npm i -g @anthropic-ai/claude-code @openai/codex`.

Danach einmal alles durchspielen: `npm run smoke` (ca. 2–4 Minuten, verbraucht etwas Abo-Kontingent, räumt seine Testdaten selbst auf).

## 7. Absichern und sichern

### Container vom Heimnetz abschotten

Die Bots haben Internet, sollen aber weder dein LAN, das Tailnet noch den Server selbst (SSH usw.) erreichen. Omarchy bringt `ufw` mit den Regeln von *ufw-docker* mit; das Skript trägt dort dauerhafte Sperren ein (Sicherung der alten Regeln: `/etc/ufw/after.rules.vor-mybot-<datum>`):

```bash
sudo bash scripts/omarchy-firewall.sh
```

Gesperrt werden für alle Container im Docker-Netz `docker0` (also auch andere Container auf dem Server): `192.168.0.0/16`, `10.0.0.0/8`, `172.16.0.0/12`, das Tailnet `100.64.0.0/10`, `169.254.0.0/16` und jeder Zugriff auf den Server selbst außer DNS über `172.17.0.1`. Das Skript kann gefahrlos mehrfach laufen.

Prüfen (alles außer Internet soll „gesperrt“ sein):

```bash
docker exec mybot-computer sh -c 'for t in 192.168.0.1:80 172.17.0.1:22 1.1.1.1:443; do timeout 3 bash -c "echo > /dev/tcp/${t%:*}/${t#*:}" 2>/dev/null && echo "$t offen" || echo "$t gesperrt"; done'
```

### Backup

`scripts/backup.sh` sichert die Datenbank (sauber per `sqlite3 .backup`, auch bei laufendem Server), den Rest von `data/` und die Volumes `mybot-auth` und `mybot-profiles` nach `~/Backups/mybot` (nur für dich lesbar, 14 Tage). Andere Orte: `MYBOT_DATA_DIR`, `MYBOT_BACKUP_DIR`. Braucht `sqlite3` (`sudo pacman -S sqlite`).

Jede Nacht automatisch, `~/.config/systemd/user/mybot-backup.service`:

```ini
[Unit]
Description=My Bot Backup

[Service]
Type=oneshot
ExecStart=%h/Projects/my-bot/scripts/backup.sh
```

und `~/.config/systemd/user/mybot-backup.timer`:

```ini
[Unit]
Description=My Bot Backup jede Nacht

[Timer]
OnCalendar=*-*-* 03:30
Persistent=true

[Install]
WantedBy=timers.target
```

```bash
systemctl --user daemon-reload
systemctl --user enable --now mybot-backup.timer
systemctl --user start mybot-backup.service     # einmal sofort
```

Dateien, die sich beim Sichern ändern oder dem Bot-Benutzer gehören, sind nur noch Warnungen (früher brach `tar` dann mit Code 2 ab und es gab gar kein Backup). Das Ergebnis steht in `data/backup-status.json`; hat es nicht geklappt oder ist das letzte Backup älter als 3 Tage, zeigt My Bot unter „Heute“ einen Hinweis.

**Kopie auf einen anderen Rechner** (das Backup liegt sonst auf derselben Platte wie der Server): `MYBOT_BACKUP_COPY` auf ein rsync-Ziel setzen, z. B. den Mac über Tailscale. Auf dem Mac einmal „Systemeinstellungen → Allgemein → Teilen → Entfernte Anmeldung“ einschalten, auf dem Heimserver `ssh-copy-id jonas@mac` ausführen und im Service ergänzen:

```ini
[Service]
Environment=MYBOT_BACKUP_COPY=jonas@mac:Backups/mybot
```

Danach `systemctl --user daemon-reload && systemctl --user start mybot-backup.service`. Schlägt die Kopie fehl (Mac aus), steht das ebenfalls unter „Heute“.

**Wiederherstellen** (einmal ausprobieren, damit es im Ernstfall sitzt): Server stoppen, dann

```bash
mkdir -p ~/restore-test && tar xzf ~/Backups/mybot/mybot-data-JJJJ-MM-TT.tgz -C ~/restore-test
sqlite3 ~/restore-test/mybot.db 'PRAGMA integrity_check'   # muss „ok“ sagen
```

Für eine echte Wiederherstellung den Inhalt nach `data/` kopieren und die Volumes zurückspielen: `docker run --rm -i -v mybot-auth:/v --entrypoint tar mybot-computer xzf - -C /v < ~/Backups/mybot/mybot-auth-JJJJ-MM-TT.tgz` (genauso für `mybot-profiles`).

### Sonstiges

- **Ein Nutzer:** My Bot ist für dich allein gedacht (Abo-Bedingungen von Anthropic/OpenAI); nicht mit anderen teilen.
- Schlüssel verloren oder Gerät weg? `data/token` löschen und den Dienst neu starten: es entsteht ein neuer Schlüssel, alle Geräte müssen neu angemeldet werden.

## 8. Aktualisieren

Neue Version von GitHub holen und neu starten:

```bash
cd ~/Projects/my-bot
git pull
npm install
npm run build -w web
systemctl --user restart mybot
```

Ein Neustart bricht gerade laufende Antworten ab; am besten, wenn kein Bot arbeitet.

Die **Windows-App** holt ihre Updates über den Heimserver (ab App-Version 0.1.2): Der Server lädt das neueste Windows-Release mit dem angemeldeten `gh` von GitHub. Prüfen, ob das klappt: `gh release list --repo jonastissen11/my-bot --limit 3` muss auch für den Benutzer des Dienstes funktionieren. Fehler stehen mit „Desktop-Update:“ in `journalctl --user -u mybot`.
