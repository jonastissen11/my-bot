# Grok Bot: Referenz und UI-Prüfplan für Claude

Stand: 08.10.2026. **Kein aktueller UI-Test durchgeführt.** Grok Bot läuft auf Jonas' Windows-PC; die Codex-Sitzung hat nur Zugriff auf den Linux-Rechner. Die folgenden Exportdaten sind eine Momentaufnahme vom 01.10.2026. Aussagen aus `README.md` beschreiben die Zielsetzung von *My Bot* und sind keine Bestätigung des heutigen Grok-Bot-Verhaltens.

## Belegte Daten aus dem Grok-Bot-Export

Quelle: `/home/jonas/.hermes/attachments/grokbot-agents-openbot-2026-10-01.zip`, `README.md` und `openbot-import.json` (`source.app=grok-bot`, Exportzeit `2026-10-01T17:10:22Z`). Der Export enthält 12 Agentenprofile, 80 Gedächtniseinträge, 2 Gruppenchats und 3 Routinen. Ein Profil kann Name, Titel, Beschreibung, Avatar, Dateien, Gedächtnis, Skills und Routinen enthalten. In diesem Export hat keiner der 12 Agenten eigene Skills; daraus folgt **nicht**, dass Grok Bot keine Skills unterstützt.

- Gruppen: „Zentrale“ mit sechs Mitgliedern und „GFs“ mit zwei Mitgliedern. Das Exportformat enthält auch Gruppenanweisungen, Gruppengedächtnis, Routinen und ein mögliches Lead-Feld. Belegung der Felder ist kein UI-Funktionstest.
- Routinen im Export: wöchentliche Wohnungssuchen für Peter und Rüdiger sowie ein benutzerdefinierter Werktags-Zeitplan für Sofias Inbox-Sortierung. Die Zeiten im Export sind `08:10`, `09:11` und Cron `57 8-17 * * 1-5`, jeweils mit Zeitzone Europe/Berlin laut Export-README.
- Der Export enthält weder Chatverläufe und Anrufe noch Grok-interne Datenbanken oder Zugangsdaten. Diese Bereiche lassen sich daraus nicht rekonstruieren.

## UI-Durchgang: pro Funktion dokumentieren

Für jeden Punkt: **Navigation ab Startansicht**, sichtbare Beschriftungen, Eingaben und Optionen, Verhalten nach Speichern/Senden, Fehlermeldungen, Berechtigungen, Unterschiede zwischen Einzel- und Gruppenchat, Screenshot und Teststatus (`beobachtet`, `aktiv getestet`, `aus Export`, `nur in My-Bot-README behauptet`, `offen`). Teste zuerst mit einem eigenen Test-Bot und Test-Chat. Keine echten Mails senden, Routinen aktivieren, Daten löschen oder Berechtigungen ändern, nur um eine Funktion zu prüfen.

| Bereich | Konkret in Grok Bot prüfen | Status |
| --- | --- | --- |
| Start und Navigation | Seitenleiste, Chatliste, Suche, neue Chats, Bereiche, Anheften, Kontextmenüs, ungelesene Zustände | offen |
| Einzelchat | Eingabefeld, Senden, Bearbeiten, Abbrechen, Antworten, Reaktionen, Anhänge, Bilder, Verlauf, Suchfunktion, Modellwahl | offen |
| Bot-Verwaltung | Bot anlegen, Rolle/Anweisungen, Avatar, Modell, Hauptbot, Gedächtnis, Dateien, Skills, Umbenennen, Archivieren/Löschen | offen |
| Gruppen | Gruppe anlegen, Mitglieder und Lead, Gruppenanweisungen, Erwähnungen, Delegation, Anzeige von Bot-zu-Bot-Gesprächen | offen |
| Routinen | Zeitplan, einmalige und ereignisbasierte Auslöser, Erstellen per Chat/UI, Aktivieren, Bearbeiten, Ausführung, Ergebnis, Fehler | offen |
| Apps/Connectors | Katalog, Suche, Installation, Anmeldung, Rechte pro Bot, Entfernen, tatsächlicher Werkzeugaufruf | offen |
| Computer | Bot-Desktop, Liveansicht, Übernehmen/Zurückgeben, Dateiablage, Browser, Terminal, Berechtigungen | offen |
| Freigaben | Welche Aktionen erzeugen eine Karte, genaue Knöpfe, Ablehnen/Genehmigen, Fortsetzung nach Entscheidung | offen |
| Benachrichtigungen | Chat, Hintergrundlauf, Freigaben, Routinen, Desktop und Mobilgerät | offen |
| Sprache | Diktat, Anruf, Mikrofonrechte, Transkript, Ausgabe | offen |
| Einstellungen | Konto, Darstellung, Sprache, Datenschutz, Geräte, Abmelden, Export/Import | offen |
| Fehlerfälle | Offline, fehlende Anmeldung, abgelaufene Verbindung, Agent beschäftigt, App-Neustart während eines Laufs | offen |

## Übergabeformat nach dem UI-Test

Für jede bestätigte Funktion einen Eintrag schreiben:

```text
Funktion: <Name>
Pfad: <Klickfolge ab Startansicht>
Vorbedingungen: <z. B. Bot vorhanden>
Ablauf: <konkrete Schritte und sichtbare Texte>
Ergebnis: <beobachteter Zustand, einschließlich Persistenz nach erneutem Öffnen>
Grenzen: <Berechtigungen, Plattform, Fehler, nicht getestete Varianten>
My Bot: <vorhanden / teilweise / fehlt / ungeprüft; Datei oder README-Stelle>
Beleg: <Screenshot-Datei, Datum>
```

Erst danach eine priorisierte Abweichungsliste für Claude erstellen. Exportfelder oder Aussagen der My-Bot-Roadmap nicht als getestete Grok-Bot-Funktionen ausgeben.
