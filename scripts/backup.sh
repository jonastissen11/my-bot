#!/usr/bin/env bash
# Nächtliches Backup von My Bot: Daten (Datenbank, Schlüssel, Arbeitsordner) und die Docker-Volumes
# mit den Logins (mybot-auth) und Browser-Profilen (mybot-profiles). Behält die letzten 14 Tage.
set -euo pipefail
DATA="${MYBOT_DATA_DIR:-$(cd "$(dirname "$0")/.." && pwd)/data}"
ZIEL="${MYBOT_BACKUP_DIR:-$HOME/Backups/mybot}"
TAG=$(date +%F)
TMP=$(mktemp -d)
trap 'rm -rf "$TMP"' EXIT
umask 077
mkdir -p "$ZIEL"

# Datenbank sauber kopieren (läuft der Server, wäre ein einfaches Kopieren evtl. halb geschrieben)
sqlite3 "$DATA/mybot.db" ".backup '$TMP/mybot.db'"
tar czf "$ZIEL/mybot-data-$TAG.tgz" \
  --exclude='./mybot.db' --exclude='./mybot.db-wal' --exclude='./mybot.db-shm' \
  -C "$DATA" . -C "$TMP" mybot.db

for vol in mybot-auth mybot-profiles; do
  docker run --rm --entrypoint tar -v "$vol":/v:ro mybot-computer czf - -C /v . > "$ZIEL/$vol-$TAG.tgz"
done

find "$ZIEL" -name '*.tgz' -mtime +14 -delete
echo "Backup fertig: $(du -sh "$ZIEL" | cut -f1) in $ZIEL"
