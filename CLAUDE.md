# Hinweise für Claude

## Über Jonas (wichtig)

- Jonas ist **Programmier-Neuling**. Fachbegriffe (Commit, Branch, Push, Pull Request, Merge, Server, API, Build …) beim ersten Auftauchen in einer Session **kurz und einfach erklären**, am besten mit einem Vergleich aus dem Alltag.
- Immer **auf Deutsch** antworten.
- Bei Entscheidungen **eine klare Empfehlung geben** (mit kurzer Begründung), nicht nur Optionen aufzählen.
- Nach getaner Arbeit sagen, **was Jonas als Nächstes tun kann oder muss**, Schritt für Schritt (z. B. wo auf GitHub welcher Knopf ist).
- Ehrlich sagen, was getestet ist und was nicht (z. B. Dinge, die nur auf seinem PC oder Heimserver gehen).

## Arbeitsweise im Repo

- Nicht direkt auf `main` arbeiten: neuer Branch pro Thema, dann Pull Request, den Jonas mergt.
- Vor jedem Push: `npm test` und `npm run build` (baut die Oberfläche und prüft die Server-Typen).
- Commit-Nachrichten, Code-Kommentare und Doku auf Deutsch, im Stil des vorhandenen Codes.
- Offene Wünsche und Pläne stehen in der **Roadmap** in `README.md`; nach einem fertigen Feature dort abhaken.

## Projekt in Kürze

- `server/` – Fastify-API (TypeScript), SQLite, steuert die CLIs `claude` und `codex` (Jonas' Abos, keine API-Keys)
- `web/` – React-Oberfläche (Vite), auch als Handy-App (PWA)
- `desktop/` – Windows-App (Electron), optional als Client eines entfernten Servers
- `ios/` – native iPhone-App (Swift, Hülle um die Web-App), Anleitung in `docs/ios.md`; gebaut wird bei GitHub, nicht hier. Jonas zahlt nicht für ein Apple-Entwicklerkonto: Installation per AltStore, keine Hinweise aus der App
- `computer/` – Docker-Arbeitsrechner der Bots
- `docs/omarchy.md` – Betrieb auf Jonas' Heimserver (Omarchy/Arch Linux, Tailscale)

In der Cloud-Umgebung gibt es keine Logins für Claude/ChatGPT und kein Docker Desktop: Dinge, die das brauchen (`npm run smoke`, echte Bot-Antworten, Windows-Installer), kann nur Jonas lokal testen.
