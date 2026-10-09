import { runCli } from './providers/cli.js'
import { CONTAINER, onContainerRestart } from './computer.js'

// Jeder Bot arbeitet im Arbeitsrechner unter einem eigenen Linux-Benutzer (bot<Slot>, uid 10000+Slot):
// - sein Ordner /workspaces/<id> und sein Profil (Browser, Desktop, Logins der KI-Programme) gehören nur ihm;
//   My Bot auf dem PC (uid 1000) liest und schreibt dort über ACLs mit,
// - seinen Bildschirm (X-Schlüssel), seinen Browser (Debug-Port) und sein VNC erreicht nur er (iptables nach Benutzer),
// - die KI-Programme haben je Bot einen eigenen Ordner (Gesprächsverläufe bleiben privat); nur die Anmeldedaten
//   gleicht My Bot mit dem gemeinsamen Ordner /auth ab, der jeweils neueste gewinnt (syncAuth).
// Geht das nicht (älterer Arbeitsrechner, Dateisystem ohne ACLs wie bei Windows-Ordnern), läuft der Bot wie früher als „node“.

export const BOTS_GID = 10000

export interface BotAccount {
  uid: number
  user: string
  /** Eigenes Home im Profil-Volume: Desktop-Einstellungen und Ordner der KI-Programme (.claude, .codex, .gemini). */
  home: string
}

export const accountOf = (botId: string, slot: number): BotAccount => ({
  uid: BOTS_GID + slot,
  user: `bot${slot}`,
  home: `/home/node/profiles/${botId}/home`,
})

const disabled = () => process.env.MYBOT_ISOLATION === '0'

/** Shell im Container als root. Werte kommen als Umgebungsvariablen, nicht in den Befehl. */
const asRoot = (script: string, env: Record<string, string>) =>
  runCli({ command: 'docker', args: ['exec', '-u', 'root', ...Object.entries(env).flatMap(([k, v]) => ['-e', `${k}=${v}`]), CONTAINER, 'sh', '-c', script], cwd: process.cwd() })

/** Legt Benutzer und Rechte an. Exit 3 = geht hier nicht (dann ohne Trennung weiter). */
export const PREPARE_SCRIPT = `
set -e
U=bot$SLOT; ID=$((10000 + SLOT)); P=/home/node/profiles/$BOT; H=$P/home; W=/workspaces/$BOT
# Der Browser der Bots speichert keine Passwörter (sonst lägen deine Eingaben aus dem sicheren Formular in seinem Profil)
mkdir -p /etc/chromium/policies/managed
[ -f /etc/chromium/policies/managed/mybot.json ] || echo '{"PasswordManagerEnabled":false,"PasswordLeakDetectionEnabled":false}' > /etc/chromium/policies/managed/mybot.json
command -v setfacl >/dev/null && command -v useradd >/dev/null || exit 3
mkdir -p "$H" "$W"
# Unterstützt das Dateisystem der Bot-Ordner ACLs? (Windows-Ordner in Docker Desktop nicht) Vorher nichts verändern.
setfacl -m u:1000:rwx "$W" 2>/dev/null || exit 3
getent group bots >/dev/null || groupadd -g 10000 bots
# Benutzer gehen beim Neuerstellen des Containers verloren; Slots können nach dem Löschen eines Bots neu vergeben werden
OLD=$(getent passwd "$ID" | cut -d: -f1 || true)
[ -z "$OLD" ] || [ "$OLD" = "$U" ] || userdel "$OLD"
getent passwd "$U" >/dev/null || useradd -M -N -g bots -u "$ID" -d "$H" -s /bin/bash "$U"
[ "$(getent passwd "$U" | cut -d: -f6)" = "$H" ] || usermod -d "$H" "$U"
mkdir -p /tmp/.X11-unix && chmod 1777 /tmp/.X11-unix
# Gemeinsamer Ordner: alle Bots und My Bot dürfen alles
if ! getfacl -p /shared 2>/dev/null | grep -q '^default:group:bots:rwx'; then
  setfacl -R -m g:bots:rwX,u:1000:rwX /shared
  find /shared -type d -exec setfacl -m d:g:bots:rwx,d:u:1000:rwx {} +
fi
# Erstes Mal (oder neuer Besitzer): Profil und Ordner diesem Bot geben. Danach erben neue Dateien die Rechte.
if [ "$(cat "$P/.mybot-uid" 2>/dev/null)" != "$ID" ]; then
  chown -R "$ID:bots" "$P" && chmod 700 "$P"
  chown -R "$ID:bots" "$W"
  setfacl -R -m u::rwX,g::-,o::-,u:1000:rwX,m::rwX "$W"
  find "$W" -type d -exec setfacl -m d:u::rwx,d:g::-,d:o::-,d:u:1000:rwx,d:u:"$ID":rwx,d:m::rwx {} +
  rm -rf "/tmp/screen-$SLOT"
  echo "$ID" > "$P/.mybot-uid"
fi
# Browser-Fernsteuerung, VNC und Websocket dieses Bildschirms nur für diesen Bot (braucht NET_ADMIN)
for port in $((9222 + SLOT)) $((5910 + SLOT)) $((6100 + SLOT)); do
  iptables -C OUTPUT -p tcp --dport "$port" -m owner ! --uid-owner "$ID" -j REJECT --reject-with tcp-reset 2>/dev/null ||
    iptables -A OUTPUT -p tcp --dport "$port" -m owner ! --uid-owner "$ID" -j REJECT --reject-with tcp-reset || echo "ports-offen" >&2
done
`

// Anmeldedaten der KI-Programme: [gemeinsamer Ordner, Ordner im Home des Bots, Datei, Richtung]
// "sync" = in beide Richtungen, die neueste gewinnt; "once" = nur beim ersten Mal ins Home des Bots.
const AUTH_FILES: [string, string, string, 'sync' | 'once'][] = [
  ['/auth/claude', '.claude', '.credentials.json', 'sync'],
  ['/auth/claude', '.claude', '.claude.json', 'once'],
  ['/auth/claude', '.claude', 'settings.json', 'once'],
  ['/auth/codex', '.codex', 'auth.json', 'sync'],
  ['/auth/codex', '.codex', 'installation_id', 'once'],
  ['/auth/codex', '.codex', 'models_cache.json', 'sync'],
  ['/auth/gemini', '.gemini', 'antigravity-cli/antigravity-oauth-token', 'sync'],
  ['/auth/gemini', '.gemini', 'antigravity-cli/installation_id', 'once'],
  ['/auth/gemini', '.gemini', 'antigravity-cli/settings.json', 'once'],
  ['/auth/gemini', '.gemini', 'antigravity-cli/jetski_state.pbtxt', 'once'],
  ['/auth/gemini', '.gemini', 'config/.migrated', 'once'],
]

/** Kopiert eine Datei, wenn sie neuer ist als das Ziel (Zeitstempel bleibt erhalten, damit die neueste gewinnt). */
const COPY_FUNCTIONS = `
newer() {
  [ -f "$1" ] || return 0
  if [ -f "$2" ] && { ! [ "$1" -nt "$2" ] || cmp -s "$1" "$2"; }; then return 0; fi
  mkdir -p "$(dirname "$2")"
  cp -p "$1" "$2.mybot-neu" && chown "$3" "$2.mybot-neu" && chmod 600 "$2.mybot-neu" && mv -f "$2.mybot-neu" "$2"
}
once() { [ -f "$2" ] || newer "$1" "$2" "$3"; }
`

export function syncScript(direction: 'in' | 'out'): string {
  const lines = AUTH_FILES.filter(([, , , mode]) => direction === 'in' || mode === 'sync').map(([shared, dir, file, mode]) => {
    const mine = `"$H/${dir}/${file}"`
    const master = `"${shared}/${file}"`
    return direction === 'in' ? `${mode === 'sync' ? 'newer' : 'once'} ${master} ${mine} "$ID:bots"` : `newer ${mine} ${master} node:node`
  })
  const dirs = direction === 'in' ? ['.claude', '.codex', '.gemini', '.gemini/antigravity-cli', '.gemini/config'].map((d) => `install -d -o "$ID" -g bots -m 700 "$H/${d}"`) : []
  return [COPY_FUNCTIONS, ...dirs, ...lines, 'true'].join('\n')
}

// Pro Container-Lebensdauer reicht eine Vorbereitung je Bot; nach einem Neustart sind Benutzer und Regeln weg.
const prepared = new Map<string, BotAccount | null>()
let unsupported = false
onContainerRestart(() => {
  prepared.clear()
  unsupported = false
})
/** Für Tests und nach dem Neuerstellen des Containers. */
export const resetIsolation = () => {
  prepared.clear()
  unsupported = false
}

/** Bereitet den eigenen Benutzer eines Bots vor. null = ohne Trennung (läuft als „node“). */
export async function prepareBot(botId: string, slot: number): Promise<BotAccount | null> {
  if (disabled() || unsupported) return null
  const key = `${botId}:${slot}`
  if (prepared.has(key)) return prepared.get(key)!
  const r = await asRoot(PREPARE_SCRIPT, { SLOT: String(slot), BOT: botId })
  if (r.code === 3) {
    unsupported = true
    console.warn('Getrennte Bot-Benutzer gehen in diesem Arbeitsrechner nicht (ältere Version oder Dateisystem ohne ACLs); Bots laufen ohne Trennung.')
    return null
  }
  if (r.code !== 0) throw new Error(`Benutzer für den Bot ließ sich nicht anlegen: ${(r.stderr || r.stdout).trim().slice(-300)}`)
  if (r.stderr.includes('ports-offen')) console.warn('Bildschirm-Ports ließen sich nicht abschotten (Arbeitsrechner ohne NET_ADMIN)')
  const account = accountOf(botId, slot)
  prepared.set(key, account)
  return account
}

/** Gleicht die Anmeldedaten der KI-Programme ab: vor dem Lauf ins Home des Bots, danach zurück (z. B. erneuerte Tokens). */
export async function syncAuth(account: BotAccount, direction: 'in' | 'out'): Promise<void> {
  const r = await asRoot(syncScript(direction), { H: account.home, ID: String(account.uid) })
  if (r.code !== 0) console.warn(`Anmeldedaten (${direction}) für ${account.user} nicht abgeglichen: ${(r.stderr || r.stdout).trim().slice(-200)}`)
}
