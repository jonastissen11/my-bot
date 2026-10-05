#!/usr/bin/env bash
# Schottet die Docker-Container (Arbeitsrechner der Bots) von Heimnetz, Tailnet und Server ab.
# Internet bleibt erlaubt, DNS über 172.17.0.1 auch. Dauerhaft über ufw gespeichert.
# Für Omarchy (ufw mit ufw-docker-Regeln). Aufruf: sudo bash scripts/omarchy-firewall.sh
set -euo pipefail
[ "$(id -u)" = 0 ] || { echo "Bitte mit sudo starten: sudo bash $0"; exit 1; }

RULES=/etc/ufw/after.rules
MARK='# BEGIN MYBOT ABSCHOTTUNG'

# 1. Container -> Heimnetz/Tailnet (weitergeleiteter Verkehr, Kette DOCKER-USER)
if grep -q "$MARK" "$RULES"; then
  echo "Regeln für Weiterleitung sind schon da."
else
  cp "$RULES" "$RULES.vor-mybot-$(date +%F)"
  block="$MARK\n"
  for net in 192.168.0.0/16 10.0.0.0/8 172.16.0.0/12 100.64.0.0/10 169.254.0.0/16; do
    block+="-A DOCKER-USER -i docker0 -d $net -j REJECT\n"
  done
  block+="# END MYBOT ABSCHOTTUNG"
  # direkt nach der Zeile, die Verkehr zwischen Containern erlaubt
  sed -i "s|^-A DOCKER-USER -i docker0 -o docker0 -j ACCEPT\$|&\n$block|" "$RULES"
  grep -q "$MARK" "$RULES" || { echo "Einfügen fehlgeschlagen, $RULES unverändert prüfen."; exit 1; }
  echo "Regeln für Weiterleitung eingetragen (Sicherung: $RULES.vor-mybot-$(date +%F))."
fi

# 2. Container -> Server selbst (SSH usw.): nur DNS erlauben
if ufw status | grep -q 'mybot-container-sperre'; then
  echo "Regeln für den Server selbst sind schon da."
else
  ufw insert 1 allow in on docker0 to 172.17.0.1 port 53 proto udp comment 'mybot-dns'
  ufw insert 2 allow in on docker0 to 172.17.0.1 port 53 proto tcp comment 'mybot-dns'
  ufw insert 3 deny in on docker0 comment 'mybot-container-sperre'
fi

ufw reload
echo "Fertig."
