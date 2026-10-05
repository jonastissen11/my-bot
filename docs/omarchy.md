# My Bot auf dem Heimserver (Omarchy / Arch Linux)

Ziel: Der Server läuft dauerhaft auf dem Heimserver, alle Geräte (Handy, Laptop, PC) öffnen My Bot über die **Tailscale-HTTPS-Adresse**. Der Server selbst hört nur auf `127.0.0.1`; HTTPS und Erreichbarkeit übernimmt `tailscale serve`.

> Stand: Der Server-Code ist plattformneutral geschrieben (Windows-Teile wie der PowerShell-Toast und `taskkill` sind abgesichert), wurde bisher aber nur unter Windows ausgeführt. Beim ersten Start unter Linux bitte `npm test` und `npm run smoke` laufen lassen.

## 1. Voraussetzungen

```bash
sudo pacman -S --needed nodejs npm git docker tailscale
sudo systemctl enable --now docker tailscaled
sudo usermod -aG docker $USER        # danach neu anmelden
sudo tailscale up
```

Node 22 oder neuer wird gebraucht (`node:sqlite`). `node -v` prüfen, sonst `nvm`/`mise` oder das Paket `nodejs-lts-*` aus dem AUR verwenden.

## 2. Installieren

```bash
git clone <dein-repo> ~/my-bot && cd ~/my-bot
npm install
npm run build -w web            # baut die Oberfläche nach web/dist
```

Daten liegen in `~/my-bot/data` (Datenbank, Schlüssel `token`, `vapid.json`, Arbeitsordner der Bots). Anderen Ort mit `MYBOT_DATA_DIR=/pfad` einstellen.

## 3. Als Dienst starten (systemd, Benutzerdienst)

`~/.config/systemd/user/mybot.service`:

```ini
[Unit]
Description=My Bot
After=network-online.target docker.service

[Service]
WorkingDirectory=%h/my-bot/server
ExecStart=/usr/bin/npm run start
Restart=on-failure
RestartSec=3
Environment=PORT=3001
# Pflicht für Push-Hinweise aufs iPhone: eine echte Kontaktadresse (mailto: oder https://)
Environment=VAPID_SUBJECT=mailto:du@example.com

[Install]
WantedBy=default.target
```

```bash
systemctl --user daemon-reload
systemctl --user enable --now mybot
loginctl enable-linger $USER          # Dienst läuft auch ohne angemeldeten Benutzer
journalctl --user -u mybot -f         # Log
```

## 4. HTTPS über Tailscale

```bash
sudo tailscale serve --bg --https=443 http://127.0.0.1:3001
tailscale serve status                # zeigt https://<rechner>.<tailnet>.ts.net
```

In der Tailscale-Verwaltung müssen *MagicDNS* und *HTTPS-Zertifikate* aktiviert sein. Die Adresse ist nur im Tailnet erreichbar (nicht `funnel` verwenden, sonst wäre sie öffentlich).

Der Server erkennt das HTTPS am Header `x-forwarded-proto` und setzt das Anmelde-Cookie dann als `Secure`.

## 5. Geräte anmelden

1. Auf dem Server einmal anmelden: den Schlüssel aus `data/token` mit `https://<rechner>.<tailnet>.ts.net/?key=<schlüssel>` öffnen (der Schlüssel verschwindet danach aus der Adresszeile).
2. Dort *Einstellungen → Gerät koppeln* → 6-stelliger Code.
3. Auf dem Handy `https://<rechner>.<tailnet>.ts.net` öffnen, Code eingeben.
4. **iPhone:** Safari → Teilen → *Zum Home-Bildschirm*, **von dort öffnen** und *noch einmal* einen Code erzeugen und eingeben (die installierte App hat eigenen Cookie-Speicher). Danach in *Einstellungen → Benachrichtigungen → Aktivieren* (nötig für Push, iOS ab 16.4).

### Optional: Anmeldung mit Google

Statt Kopplungs-Code geht auch „Mit Google anmelden“. Google bestätigt nur, wer du bist; wer hinein darf, bestimmt die Erlaubnisliste (ohne sie bleibt die Funktion aus).

1. In der [Google Cloud Console](https://console.cloud.google.com/) ein Projekt anlegen (oder ein vorhandenes nehmen) → *APIs & Dienste → OAuth-Zustimmungsbildschirm*: Typ *Extern*, App-Name „My Bot“, deine Adresse als Support-E-Mail. Status *Testing* genügt; deine Google-Adresse unter *Testnutzer* eintragen.
2. *Anmeldedaten → Anmeldedaten erstellen → OAuth-Client-ID*, Typ **Webanwendung**. Bei *Autorisierte Weiterleitungs-URIs* eintragen: `https://<rechner>.<tailnet>.ts.net/api/login/google/callback`
3. Client-ID und Client-Secret in die Service-Datei (`[Service]`), dann `systemctl --user daemon-reload && systemctl --user restart mybot`:
   ```ini
   Environment=PUBLIC_URL=https://<rechner>.<tailnet>.ts.net
   Environment=GOOGLE_CLIENT_ID=…apps.googleusercontent.com
   Environment=GOOGLE_CLIENT_SECRET=…
   Environment=GOOGLE_ALLOWED_EMAILS=du@gmail.com
   ```
   (Mehrere Adressen mit Komma trennen. Das Secret nicht ins Git; besser eine Datei mit `EnvironmentFile=%h/.config/mybot.env` und `chmod 600`.)
4. Auf der Anmeldeseite erscheint jetzt **Mit Google anmelden**. Im Browser geht es direkt zu Google und zurück.

**Desktop-App als Client des Heimservers:** Tray-Symbol → *Mit entferntem Server verbinden…* → Adresse eintragen (oder `MYBOT_REMOTE_URL`/`--server=`). Die App startet dann keinen eigenen Server und kein Docker. *Mit Google anmelden* öffnet den normalen Browser (Google sperrt eingebettete Fenster) und zeigt danach einen 6-stelligen Code, den man in der App eingibt. Zurück zum lokalen Server: Tray → *Eigenen lokalen Server verwenden*.

Die Google-Anmeldung vergibt dasselbe Sitzungs-Cookie wie der Schlüssel; der Schlüssel in `data/token` bleibt als Notzugang gültig.

## 6. Claude/ChatGPT-Logins und Arbeitsrechner

Die Logins der Bots liegen im Docker-Volume `mybot-auth` und sind **nicht** vom Windows-PC übertragbar. Einmal im Arbeitsrechner anmelden: *Apps verbinden* öffnet die Anleitung (`claude auth login`, `codex login` im Container). Das Docker-Image `mybot-computer` wird beim ersten Start gebaut (ca. 3,8 GB, dauert einige Minuten).

Die Bots, die auf dem Host laufen (ohne Arbeitsrechner), brauchen `claude` und `codex` im `PATH` des Dienstes (`npm i -g @anthropic-ai/claude-code @openai/codex`, Pfad ggf. mit `Environment=PATH=…` in die Service-Datei).

## 7. Absichern und sichern

- **Container vom Heimnetz abschotten:** Die Bots haben Internet, sollen aber weder dein LAN noch das Tailnet erreichen. Beispiel mit `iptables` für die Docker-Bridge (Subnetz mit `docker network inspect bridge` prüfen):
  ```bash
  sudo iptables -I DOCKER-USER -s 172.17.0.0/16 -d 192.168.0.0/16 -j REJECT
  sudo iptables -I DOCKER-USER -s 172.17.0.0/16 -d 10.0.0.0/8 -j REJECT
  sudo iptables -I DOCKER-USER -s 172.17.0.0/16 -d 100.64.0.0/10 -j REJECT   # Tailscale
  ```
  (Regeln dauerhaft machen, z. B. über `iptables-persistent` oder deine Firewall-Konfiguration.)
- **Backup:** `data/` (Datenbank, Schlüssel, Arbeitsordner) und die Docker-Volumes `mybot-auth`, `mybot-profiles`:
  ```bash
  tar czf mybot-data-$(date +%F).tgz -C ~/my-bot data
  docker run --rm -v mybot-auth:/v -v "$PWD":/b alpine tar czf /b/mybot-auth.tgz -C /v .
  ```
- **Ein Nutzer:** My Bot ist für dich allein gedacht (Abo-Bedingungen von Anthropic/OpenAI); nicht mit anderen teilen.
- Schlüssel verloren oder Gerät weg? `data/token` löschen und den Dienst neu starten: es entsteht ein neuer Schlüssel, alle Geräte müssen neu angemeldet werden.
