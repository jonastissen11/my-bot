# iPhone-App (nativ)

Die iPhone-App im Ordner `ios/` ist ab Version 0.2 eine echte iPhone-App in SwiftUI: Chat-Liste, Chats, Bot-Profile, Routinen und
Einstellungen sind mit Apples eigenen Bausteinen gebaut (ab iOS 26 mit Liquid Glass für Eingabefeld und Knöpfe). Sie spricht direkt
mit der Schnittstelle deines Servers (`/api/…`), dieselbe, die auch die Web-App benutzt.

- **Diktieren mit Apples Spracherkennung** direkt auf dem iPhone, der Text erscheint schon beim Sprechen. iOS fragt nur beim ersten Mal nach Mikrofon und Spracherkennung.
- **Anmelden mit dem 6-stelligen Code** (Einstellungen → Gerät koppeln auf einem angemeldeten Gerät).
- Was es nur in der Web-Oberfläche gibt (Live-Bildschirm eines Bots, Apps verbinden), öffnet die App als Blatt mit der Web-Ansicht.

Neue Funktionen der Web-App kommen deshalb nicht mehr von selbst in die iPhone-App, sondern müssen dort nachgebaut werden.

## Kostenlos, mit zwei Grenzen von Apple

Jonas nutzt die App **ohne** bezahltes Apple-Entwicklerkonto (Entscheidung vom 2026-10-10). GitHub baut die App, **AltStore** auf dem Windows-PC installiert sie mit der normalen Apple-ID. Apple setzt dabei zwei Grenzen:

1. **7 Tage:** Mit einer kostenlosen Apple-ID signierte Apps laufen nur 7 Tage. AltStore verlängert sie von selbst, solange der PC an ist (AltServer läuft) und im selben WLAN wie das iPhone. Höchstens 3 solche Apps gleichzeitig.
2. **Keine Benachrichtigungen aus der App:** Apple Push gibt es nur mit dem bezahlten Konto. Hinweise kommen weiter über die Web-App vom Home-Bildschirm (Safari → Teilen → *Zum Home-Bildschirm*, dort *Einstellungen → Benachrichtigungen → Aktivieren*). Gepusht wird nur, wenn gerade keine Oberfläche offen ist, also auch nicht, während die iPhone-App im Vordergrund ist.

## Einrichten (einmalig)

**Auf dem Windows-PC:**

1. **iTunes** und **iCloud** direkt von Apples Webseite installieren, nicht aus dem Microsoft Store (AltServer braucht die Apple-Versionen): <https://support.apple.com/de-de/106372> und <https://support.apple.com/de-de/103232>.
2. **AltServer für Windows** von <https://altstore.io> laden, entpacken, `setup.exe` ausführen. Danach sitzt ein Rauten-Symbol unten rechts im Infobereich.
3. iPhone per Kabel anschließen, auf dem iPhone „Diesem Computer vertrauen“ bestätigen. In iTunes beim iPhone **„Mit diesem iPhone über WLAN synchronisieren“** anhaken, damit AltStore später ohne Kabel verlängern kann.
4. Rauten-Symbol → **Install AltStore** → dein iPhone wählen → mit deiner Apple-ID anmelden (das Passwort geht nur an Apple).

**Auf dem iPhone:**

5. *Einstellungen → Allgemein → VPN und Geräteverwaltung* → deine Apple-ID → **Vertrauen**.
6. *Einstellungen → Datenschutz & Sicherheit → Entwicklermodus* → einschalten, iPhone startet neu, danach „Einschalten“ bestätigen.
7. **Tailscale** aus dem App Store installieren und mit demselben Konto wie der Heimserver anmelden.

## My Bot installieren und aktualisieren

1. Auf GitHub: *Actions → iPhone-App bauen → Run workflow*. Nach etwa 10 Minuten liegt unter *Releases* „My Bot für iPhone …“ mit der Datei `My-Bot.ipa`.
2. Die Datei auf dem iPhone in Safari herunterladen (bei GitHub angemeldet, das Repo ist privat). Sie landet in der Dateien-App unter *Downloads*.
3. AltStore öffnen → **My Apps** → **+** oben links → `My-Bot.ipa` wählen. PC mit AltServer muss an und im selben WLAN sein.
4. My Bot öffnen, Adresse des Heimservers eingeben (z. B. `heimserver.tail1234.ts.net`), dann mit dem 6-stelligen Code anmelden (*Einstellungen → Gerät koppeln* auf einem angemeldeten Gerät).

Für ein Update dieselben Schritte mit der neuen `.ipa`; die Anmeldung bleibt erhalten. Läuft die App einmal ab (PC war länger aus), in AltStore unter *My Apps* auf **Refresh All** tippen.

## Mit bezahltem Konto (falls es später doch eins gibt)

Das Apple Developer Program kostet 99 € im Jahr. Damit fällt die 7-Tage-Grenze weg, die Installation geht über TestFlight, und die App kann echte Benachrichtigungen empfangen. Der Server ist dafür schon vorbereitet:

- In `ios/project.yml` `MYBOT_PUSH: "YES"` setzen und beim Ziel `CODE_SIGN_ENTITLEMENTS: MyBot/Push.entitlements` ergänzen.
- Push-Schlüssel (*Certificates, Identifiers & Profiles → Keys → Apple Push Notifications service*) auf dem Heimserver als `data/apns.p8` ablegen (`chmod 600`) oder den Pfad in `APNS_KEY_FILE` angeben, dazu in `~/.config/mybot.env` `APNS_KEY_ID` (10 Zeichen aus dem Dateinamen) und `APNS_TEAM_ID`, dann `systemctl --user restart mybot`.
- Den GitHub-Ablauf um Signieren und Hochladen zu TestFlight erweitern (braucht einen App-Store-Connect-API-Schlüssel als GitHub-Secret).

## Selbst bauen auf einem Mac (optional)

Nur nötig, wenn du am Code der App arbeitest. Braucht einen Mac mit Xcode und [XcodeGen](https://github.com/yonaskolb/XcodeGen). Achtung: Xcode 27 läuft nur auf Macs mit Apple-Chip, ein Intel-Mac kommt höchstens bis Xcode 26.

```
brew install xcodegen
cd ios && xcodegen generate && open MyBot.xcodeproj
```

In Xcode unter *Signing & Capabilities* dein Team (auch die kostenlose Apple-ID geht) wählen, iPhone per Kabel verbinden und auf ▶ drücken.

## Technik

- `ios/project.yml`: Bauplan für XcodeGen (Kennung `de.jonastissen.mybot`, ab iOS 26, wegen Liquid Glass). Das Xcode-Projekt wird daraus erzeugt und liegt nicht im Git. `MYBOT_PUSH` landet als `MyBotPush` in der Info.plist.
- `ios/MyBot/API.swift`: Datenmodelle und Zugriff auf `/api/…` (Cookie `mybot`, das sich URLSession und der eingebaute Browser teilen), Live-Ereignisse per Server-Sent Events.
- `ios/MyBot/Stores.swift`: Chat-Liste (lädt bei `changed` neu) und offener Chat (Live-Antwort über `/api/chats/:id/stream`).
- `ios/MyBot/ChatListView.swift`, `ChatView.swift`, `BotViews.swift`, `SettingsView.swift`: die Bildschirme. `Support.swift`: Avatare, Glas-Effekt, Dateivorschau (QuickLook).
- `ios/MyBot/Dictation.swift`: Diktieren mit `SFSpeechRecognizer` (Deutsch, mit Satzzeichen).
- `ios/MyBot/WebView.swift`: eingebauter Browser (WKWebView) für die Web-Ansicht. Mikrofon für den eigenen Server ohne Nachfrage, fremde Links in Safari, `alert`/`confirm` als iPhone-Dialoge, neue Fenster der Web-App als Blatt mit „Fertig“.
- `ios/MyBot/AppModel.swift`, `web/src/iosApp.ts`: Brücke zwischen App und Web-App. Die App legt vor dem Laden `window.mybotIos` an (`version`, `pushAvailable`, `push`); die Web-App schickt Wünsche über `window.webkit.messageHandlers.mybot` (`push-enable`, `change-server`), die App antwortet mit dem Ereignis `mybot-ios` (`push-token`, `push-denied`, `push-error`, `open-chat`).
- `ios/MyBot/AppDelegate.swift`: Geräte-Kennzeichen für Apple Push (nur mit `MyBotPush`), Tipp auf einen Hinweis.
- `server/src/apns.ts`: Versand über HTTP/2 an Apple mit einer selbst signierten Kennung (ES256), Geräteliste in den Einstellungen (`apnsDevices`), gelöschte Apps werden vergessen. Ohne Schlüssel ist er aus. Schnittstellen: `GET /api/push/apns/status`, `POST /api/push/apns`, `POST /api/push/apns/remove`.
- `.github/workflows/ios-app.yml`: Probe-Bau für den Simulator bei Pull Requests, unsignierte `.ipa` als Release beim Start von Hand.
- App-Symbol: `ios/MyBot/Assets.xcassets/AppIcon.appiconset/icon-1024.png` aus `desktop/make-icon.mjs`.
