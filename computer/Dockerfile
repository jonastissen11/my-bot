# Arbeitsrechner der Bots: ein Linux-System mit Terminal, Dateien, einem Desktop pro Bot und den KI-CLIs.
FROM node:22-bookworm-slim

RUN apt-get update && apt-get install -y --no-install-recommends \
      git curl wget ca-certificates openssh-client \
      python3 python3-pip python3-venv python-is-python3 \
      ripgrep jq unzip zip less procps tree nano \
      build-essential \
      xvfb x11vnc openbox novnc websockify xdotool x11-utils x11-xserver-utils dbus-x11 \
      tint2 pcmanfm lxterminal mousepad gpicview xdg-utils adwaita-icon-theme \
      chromium fonts-liberation fonts-noto-color-emoji fonts-dejavu-core \
    && rm -rf /var/lib/apt/lists/*

RUN npm install -g @anthropic-ai/claude-code @openai/codex @playwright/mcp

COPY mybot-screen.sh /usr/local/bin/mybot-screen
RUN chmod +x /usr/local/bin/mybot-screen

# /auth: eigene Logins der CLIs (Docker-Volume), /workspaces: ein Ordner pro Bot (vom PC eingebunden), /shared: für alle Bots,
# /home/node/profiles: Browser-Profil und Desktop-Einstellungen pro Bot (Docker-Volume), damit Anmeldungen erhalten bleiben
RUN mkdir -p /auth/claude /auth/codex /workspaces /shared /home/node/profiles \
    && chown -R node:node /auth /workspaces /shared /home/node

USER node
ENV HOME=/home/node \
    CLAUDE_CONFIG_DIR=/auth/claude \
    CODEX_HOME=/auth/codex \
    TERM=xterm-256color
WORKDIR /workspaces

CMD ["sleep", "infinity"]
