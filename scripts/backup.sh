#!/usr/bin/env bash
# Nächtliches Backup von My Bot: Daten (Datenbank, Schlüssel, Arbeitsordner) und die Docker-Volumes
# mit den Logins (mybot-auth) und Browser-Profilen (mybot-profiles). Behält die letzten 14 Tage.
#
# - Dateien, die sich beim Sichern ändern (die Bots arbeiten weiter) oder nicht lesbar sind (gehören dem Bot-Benutzer),
#   sind nur eine Warnung, kein Abbruch mehr. Früher brach tar dann mit Code 2 ab und es gab gar kein Backup.
# - Ergebnis steht in data/backup-status.json; My Bot zeigt unter „Heute“ einen Hinweis, wenn es nicht geklappt hat.
# - Optional eine Kopie auf einen anderen Rechner (Platte kaputt = Backup sonst auch weg):
#   MYBOT_BACKUP_COPY="jonas@windows-pc:Backups/mybot" (per rsync über SSH, z. B. über Tailscale).
set -uo pipefail
DATA="${MYBOT_DATA_DIR:-$(cd "$(dirname "$0")/.." && pwd)/data}"
ZIEL="${MYBOT_BACKUP_DIR:-$HOME/Backups/mybot}"
KOPIE="${MYBOT_BACKUP_COPY:-}"
TAG=$(date +%F)
TMP=$(mktemp -d)
STATUS="$DATA/backup-status.json"
trap 'rm -rf "$TMP"' EXIT
umask 077
mkdir -p "$ZIEL"

warnungen=0
json_text() { printf '%s' "$1" | head -c 400 | sed 's/\\/\\\\/g; s/"/\\"/g' | tr '\n\t' '  '; }
status() { # status ok|fehler "Text" [Ziel der Kopie]
  printf '{"status":"%s","at":%s,"message":"%s","warnings":%s,"copy":"%s"}\n' \
    "$1" "$(date +%s000)" "$(json_text "$2")" "$warnungen" "$(json_text "${3:-}")" > "$STATUS.tmp" && mv "$STATUS.tmp" "$STATUS"
}
fehler() {
  status fehler "$1"
  echo "Backup fehlgeschlagen: $1" >&2
  exit 1
}

# Datenbank sauber kopieren (läuft der Server, wäre ein einfaches Kopieren evtl. halb geschrieben)
sqlite3 "$DATA/mybot.db" ".backup '$TMP/mybot.db'" 2> "$TMP/err" || fehler "Datenbank: $(cat "$TMP/err")"

# Code 1 = Dateien haben sich beim Lesen geändert (nur Warnung); --ignore-failed-read: unlesbare Dateien überspringen
tar czf "$ZIEL/mybot-data-$TAG.tgz" --ignore-failed-read --warning=no-file-changed \
  --exclude='./mybot.db' --exclude='./mybot.db-wal' --exclude='./mybot.db-shm' --exclude='./backup-status.json*' \
  -C "$DATA" . -C "$TMP" mybot.db 2> "$TMP/err"
code=$?
if [ "$code" -gt 1 ]; then fehler "Daten (tar $code): $(tail -n 3 "$TMP/err")"; fi
warnungen=$(grep -c . "$TMP/err" || true)
if [ "$warnungen" -gt 0 ]; then echo "Hinweise beim Sichern ($warnungen):" && head -n 20 "$TMP/err"; fi

for vol in mybot-auth mybot-profiles; do
  docker run --rm --entrypoint tar -v "$vol":/v:ro mybot-computer czf - --ignore-failed-read -C /v . > "$ZIEL/$vol-$TAG.tgz" 2> "$TMP/err" \
    || fehler "Volume $vol: $(tail -n 3 "$TMP/err")"
done

find "$ZIEL" -name '*.tgz' -mtime +14 -delete
groesse=$(du -sh "$ZIEL" | cut -f1)

if [ -n "$KOPIE" ]; then
  rsync -a --delete "$ZIEL/" "$KOPIE/" 2> "$TMP/err" || fehler "Kopie nach $KOPIE: $(tail -n 3 "$TMP/err")"
fi

status ok "Backup fertig: $groesse in $ZIEL" "$KOPIE"
echo "Backup fertig: $groesse in $ZIEL${KOPIE:+, Kopie in $KOPIE}"
