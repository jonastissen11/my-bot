#!/bin/sh
# Startet (falls noch nicht aktiv) den Desktop eines Bots:
#   Xvfb (virtueller Monitor) + openbox (Fenster) + tint2 (Startleiste) + pcmanfm (Desktop-Symbole, Dateimanager)
#   + x11vnc und websockify (Fernsteuerung im Browser) + Chromium mit dauerhaftem Profil und Debug-Port
#   (den die Bot-Werkzeuge steuern und den du uebernehmen kannst).
# Aufruf: MYBOT_VNC_PASS=<passwort> mybot-screen <slot> <bot-id>   (Slot 1 bis 39)
# Laeuft als eigener Benutzer des Bots (siehe server/src/isolation.ts): Den Bildschirm erreicht nur, wer den X-Schluessel
# in ~/.Xauthority hat. Von aussen ist nur der Websocket-Port 6100+Slot erreichbar, und den nur ueber den My-Bot-Server.
set -e
umask 077
SLOT="$1"
BOT="$2"
PASS="$MYBOT_VNC_PASS"
[ -n "$SLOT" ] && [ -n "$PASS" ] && [ -n "$BOT" ] || { echo "Aufruf: MYBOT_VNC_PASS=<passwort> mybot-screen <slot> <bot-id>" >&2; exit 2; }

D=$((10 + SLOT))
RFB=$((5910 + SLOT))
WS=$((6100 + SLOT))
CDP=$((9222 + SLOT))
DIR="/tmp/screen-$SLOT"
PROFILE="/home/node/profiles/$BOT"
HOMEDIR="$PROFILE/home"
DESK="$HOMEDIR/Desktop"
CONF="$HOMEDIR/.config"
WORK="/workspaces/$BOT"
mkdir -p "$DIR" "$PROFILE" "$DESK" "$CONF/tint2" "$CONF/pcmanfm/default" "$CONF/libfm" "$CONF/gtk-3.0" "$WORK"

alive() { [ -f "$DIR/$1.pid" ] && kill -0 "$(cat "$DIR/$1.pid")" 2>/dev/null; }

start() {
  name="$1"
  shift
  if ! alive "$name"; then
    setsid nohup "$@" >"$DIR/$name.log" 2>&1 </dev/null &
    echo $! >"$DIR/$name.pid"
  fi
}

# Wartet, bis ein Port per HTTP antwortet (sh kennt kein /dev/tcp).
waitport() {
  i=0
  while ! curl -s -o /dev/null -m 1 "http://127.0.0.1:$1/" && [ "$i" -lt 100 ]; do sleep 0.1; i=$((i + 1)); done
}

# Browser-Aufruf: identisch fuer den Autostart und den Starter auf dem Desktop, damit der Debug-Port immer da ist.
BROWSER="chromium --no-sandbox --user-data-dir=$PROFILE --remote-debugging-port=$CDP --remote-debugging-address=127.0.0.1 --window-position=0,0 --window-size=1280,764 --no-first-run --no-default-browser-check --password-store=basic --disable-features=Translate --test-type --disable-session-crashed-bubble"

launcher() {
  cat >"$DESK/$1" <<EOF
[Desktop Entry]
Type=Application
Name=$2
Exec=$3
Icon=$4
Terminal=false
Categories=Utility;
EOF
  chmod +x "$DESK/$1"
}
launcher 1-browser.desktop "Browser" "$BROWSER" chromium
launcher 2-terminal.desktop "Terminal" "lxterminal --working-directory=$WORK" utilities-terminal
launcher 3-dateien.desktop "Dateien" "pcmanfm $WORK" system-file-manager
launcher 4-editor.desktop "Editor" "mousepad" accessories-text-editor
launcher 5-gemeinsam.desktop "Gemeinsam" "pcmanfm /shared" folder-publicshare

# Dunkles Erscheinungsbild und Desktop-Einstellungen (nur beim ersten Mal, damit Aenderungen des Nutzers bleiben)
if [ ! -f "$CONF/.mybot-configured" ]; then
  cat >"$CONF/gtk-3.0/settings.ini" <<EOF
[Settings]
gtk-icon-theme-name=Adwaita
gtk-theme-name=Adwaita
gtk-application-prefer-dark-theme=1
gtk-font-name=DejaVu Sans 10
EOF
  cat >"$CONF/libfm/libfm.conf" <<EOF
[config]
quick_exec=1
terminal=lxterminal -e %s
EOF
  cat >"$CONF/pcmanfm/default/desktop-items-0.conf" <<EOF
[*]
wallpaper_mode=color
desktop_bg=#222735
desktop_fg=#ffffff
desktop_shadow=#000000
desktop_font=DejaVu Sans 11
show_wm_menu=0
sort=name;ascending;
show_documents=0
show_trash=0
show_mounts=0
EOF
  cat >"$CONF/tint2/tint2rc" <<EOF
rounded = 0
border_width = 0
border_sides = TBLR
border_content_tint_weight = 0
background_content_tint_weight = 0
background_color = #17171a 100
border_color = #000000 0
background_color_hover = #17171a 100
border_color_hover = #000000 0
background_color_pressed = #17171a 100
border_color_pressed = #000000 0

rounded = 6
border_width = 0
border_sides = TBLR
border_content_tint_weight = 0
background_content_tint_weight = 0
background_color = #34343b 100
border_color = #000000 0
background_color_hover = #44444d 100
border_color_hover = #000000 0
background_color_pressed = #44444d 100
border_color_pressed = #000000 0

panel_monitor = all
panel_position = bottom center horizontal
panel_size = 100% 36
panel_margin = 0 0
panel_padding = 8 4 8
panel_background_id = 1
wm_menu = 1
panel_items = LTSC
panel_layer = top

taskbar_mode = single_desktop
taskbar_padding = 6 0 4
taskbar_background_id = 0
task_icon = 1
task_text = 1
task_centered = 0
task_maximum_size = 200 30
task_padding = 8 4 8
task_font = DejaVu Sans 9
task_font_color = #e8e8ec 100
task_background_id = 0
task_active_background_id = 2
task_urgent_background_id = 2
task_iconified_background_id = 0

launcher_padding = 4 4 6
launcher_background_id = 0
launcher_icon_size = 26
launcher_icon_theme = Adwaita
launcher_item_app = $DESK/1-browser.desktop
launcher_item_app = $DESK/2-terminal.desktop
launcher_item_app = $DESK/3-dateien.desktop
launcher_item_app = $DESK/4-editor.desktop

time1_format = %H:%M
time1_font = DejaVu Sans 10
clock_font_color = #e8e8ec 100
clock_padding = 10 0
clock_background_id = 0
EOF
  touch "$CONF/.mybot-configured"
fi

# Nach einem Absturz bleiben Sperrdateien liegen, die einen Neustart verhindern.
# Neuer Start = neuer X-Schluessel; nur wer ihn hat (dieser Bot), kann den Bildschirm sehen oder bedienen.
XAUTH="$HOMEDIR/.Xauthority"
if ! alive xvfb; then
  rm -f "/tmp/.X$D-lock" "/tmp/.X11-unix/X$D" "$XAUTH"
  xauth -q -f "$XAUTH" add ":$D" . "$(mcookie)"
fi
export XAUTHORITY="$XAUTH"

start xvfb Xvfb ":$D" -auth "$XAUTH" -screen 0 1280x800x24 -nolisten tcp
i=0
while [ ! -e "/tmp/.X11-unix/X$D" ] && [ "$i" -lt 60 ]; do sleep 0.1; i=$((i + 1)); done

# Der Desktop hat sein eigenes Home (Einstellungen pro Bot); CLAUDE_CONFIG_DIR und CODEX_HOME bleiben unveraendert.
export DISPLAY=":$D"
export HOME="$HOMEDIR"
cd "$WORK"
xsetroot -solid '#222735' 2>/dev/null || true
start wm openbox
start desktop pcmanfm --desktop --profile default
start panel tint2 -c "$CONF/tint2/tint2rc"
x11vnc -storepasswd "$PASS" "$DIR/vncpass" >/dev/null 2>&1
unset MYBOT_VNC_PASS
# x11vnc hängt bei einer riesigen Grenze für offene Dateien (100 % CPU, keine Verbindung): eigene, kleine Grenze
start vnc sh -c 'ulimit -n 4096 2>/dev/null; exec "$@"' sh x11vnc -display ":$D" -rfbport "$RFB" -rfbauth "$DIR/vncpass" -localhost -forever -shared -noxdamage -quiet
start ws websockify --web /usr/share/novnc "$WS" "localhost:$RFB"

# Der Browser laeuft dauerhaft, damit Anmeldungen und offene Seiten zwischen den Auftraegen erhalten bleiben.
if ! alive chromium; then rm -f "$PROFILE/SingletonLock" "$PROFILE/SingletonCookie" "$PROFILE/SingletonSocket"
  # Nach hartem Beenden (Neustart des Containers) soll keine "Seiten wiederherstellen"-Meldung erscheinen.
  for p in "$PROFILE/Default/Preferences" "$PROFILE/Local State"; do
    [ -f "$p" ] && sed -i 's/"exited_cleanly":false/"exited_cleanly":true/; s/"exit_type":"Crashed"/"exit_type":"Normal"/' "$p"
  done
fi
# shellcheck disable=SC2086
start chromium $BROWSER about:blank

waitport "$WS"
waitport "$CDP"
echo "bereit :$D ws=$WS cdp=$CDP"
