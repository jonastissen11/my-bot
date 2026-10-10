# iPhone-App (nativ)

Die iPhone-App im Ordner `ios/` ist eine schlanke Hülle in Swift um die My-Bot-Oberfläche deines Servers. Sie zeigt dieselbe
Web-App wie Safari, kann aber, was eine Web-App am iPhone nicht kann:

- **Mikrofon ohne ständige Nachfrage:** iOS fragt einmal nach dem Mikrofon, danach erlaubt die App es selbst. Das Mikrofon wird nach jeder Aufnahme sofort freigegeben (kein dauerhafter orangener Punkt mehr).
- **Echte Benachrichtigungen** über Apples Push-Dienst (APNs), wie bei WhatsApp. Ein Tipp auf den Hinweis öffnet den Chat.
- **Fremde Links öffnen Safari**, die Google-Anmeldung auch (Google erlaubt keine Anmeldung in eingebauten Browsern; danach zeigt die Seite einen Code, den du in der App eingibst, wie bei der Desktop-App).

Jede Verbesserung an der Web-App ist sofort auch in der iPhone-App, ohne neue App zu bauen. Neu bauen muss man nur, wenn sich etwas im Ordner `ios/` ändert.

## Was du brauchst

1. **Apple Developer Program** (99 € im Jahr): <https://developer.apple.com/programs/enroll/>. Anmelden mit deiner Apple-ID (Zwei-Faktor-Anmeldung muss an sein), als **Einzelperson** registrieren, bezahlen. Die Freischaltung dauert meist ein paar Stunden, manchmal bis zu zwei Tage.
   Ohne das Konto läuft eine selbst gebaute App nur **7 Tage** und kann **keine Benachrichtigungen** empfangen.
2. **Tailscale** auf dem iPhone (aus dem App Store, mit demselben Konto wie der Heimserver), damit die App den Heimserver erreicht.
3. **TestFlight** auf dem iPhone (kostenlose App von Apple aus dem App Store). Darüber installierst du My Bot und bekommst Updates.

Einen Mac brauchst du dafür nicht: GitHub baut die App auf seinen Macs. Das ist wichtig, weil das aktuelle Xcode (Xcode 27) nur auf Macs mit Apple-Chip läuft; ein Intel-Mac kommt höchstens bis macOS 26 und Xcode 26.

## So geht es weiter (Reihenfolge)

1. Du: Apple-Entwicklerkonto beantragen (siehe oben) und Bescheid geben, wenn es freigeschaltet ist.
2. Du, mit Anleitung von Claude: in deinem Apple-Konto drei Dinge anlegen, die nur du anlegen kannst (dabei kommen keine Passwörter in den Chat):
   - einen **API-Schlüssel für App Store Connect**, damit GitHub die App hochladen darf,
   - einen **Schlüssel für Apple Push**, damit dein Server Hinweise schicken darf,
   - die App selbst in **App Store Connect** (nur Name und Kennung, sie wird **nicht** veröffentlicht).
3. Claude: GitHub-Ablauf „iPhone-App bauen“ um das Hochladen zu TestFlight erweitern.
4. Du: Auf GitHub *Actions → iPhone-App bauen → Run workflow*. Nach etwa 10 bis 20 Minuten Bearbeitung bei Apple bekommst du eine Mail von TestFlight.
5. Du: Auf dem iPhone TestFlight öffnen → **My Bot → Installieren**. Beim ersten Start die Adresse des Heimservers eingeben, dann mit dem 6-stelligen Code anmelden (*Einstellungen → Gerät koppeln* auf einem angemeldeten Gerät).
6. In der App: *Einstellungen → Benachrichtigungen → Aktivieren*.

TestFlight-Versionen laufen 90 Tage; vorher einfach neu bauen lassen.

## Apple Push auf dem Server einrichten

Der Server schickt Hinweise an die App, sobald diese drei Angaben da sind (ohne sie ist Apple Push einfach aus; Web Push läuft davon unabhängig weiter):

1. Die Schlüsseldatei `AuthKey_XXXXXXXXXX.p8` (aus Schritt 2) auf dem Heimserver als `data/apns.p8` ablegen (`chmod 600`), oder den Pfad in `APNS_KEY_FILE` angeben.
2. In `~/.config/mybot.env` ergänzen:
   ```
   APNS_KEY_ID=XXXXXXXXXX      # die 10 Zeichen aus dem Dateinamen
   APNS_TEAM_ID=YYYYYYYYYY     # Team-ID, steht oben rechts unter developer.apple.com/account
   ```
3. `systemctl --user restart mybot`

Gepusht wird wie beim Web Push nur, wenn gerade keine Oberfläche offen ist.

## Selbst bauen auf einem Mac (optional)

Nur nötig, wenn du am Code der App arbeitest. Braucht einen Mac mit Xcode und [XcodeGen](https://github.com/yonaskolb/XcodeGen):

```
brew install xcodegen
cd ios && xcodegen generate && open MyBot.xcodeproj
```

In Xcode unter *Signing & Capabilities* dein Team wählen, iPhone per Kabel verbinden und auf ▶ drücken. Aus Xcode gestartete Apps bekommen Hinweise über Apples Testserver („sandbox“); der Server unterscheidet das selbst.

## Technik

- `ios/project.yml`: Bauplan für XcodeGen (Kennung `de.jonastissen.mybot`, ab iOS 17). Das Xcode-Projekt wird daraus erzeugt und liegt nicht im Git.
- `ios/MyBot/WebView.swift`: eingebauter Browser (WKWebView). Mikrofon für den eigenen Server ohne Nachfrage, fremde Links in Safari, `alert`/`confirm` als iPhone-Dialoge, neue Fenster der Web-App als Blatt mit „Fertig“.
- `ios/MyBot/AppModel.swift`, `web/src/iosApp.ts`: Brücke zwischen App und Web-App. Die App legt vor dem Laden `window.mybotIos` an; die Web-App schickt Wünsche über `window.webkit.messageHandlers.mybot` (`push-enable`, `change-server`), die App antwortet mit dem Ereignis `mybot-ios` (`push-token`, `push-denied`, `push-error`, `open-chat`).
- `ios/MyBot/AppDelegate.swift`: Geräte-Kennzeichen für Apple Push, Tipp auf einen Hinweis.
- `server/src/apns.ts`: Versand über HTTP/2 an Apple mit einer selbst signierten Kennung (ES256), Geräteliste in den Einstellungen (`apnsDevices`), gelöschte Apps werden vergessen. Schnittstellen: `GET /api/push/apns/status`, `POST /api/push/apns`, `POST /api/push/apns/remove`.
- `.github/workflows/ios-app.yml`: baut die App bei Pull Requests zur Probe für den Simulator (ohne Signatur).
- App-Symbol: `ios/MyBot/Assets.xcassets/AppIcon.appiconset/icon-1024.png` aus `desktop/make-icon.mjs`.
