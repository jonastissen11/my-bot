# Arbeitsrechner der Bots: ein Linux-System mit Terminal, Dateien, einem Desktop pro Bot und den KI-CLIs.
FROM node:22-bookworm-slim

RUN apt-get update && apt-get install -y --no-install-recommends \
      git curl wget ca-certificates openssh-client \
      acl iptables xauth \
      python3 python3-pip python3-venv python-is-python3 \
      ripgrep jq unzip zip less procps tree nano \
      poppler-utils qpdf \
      build-essential \
      xvfb x11vnc openbox novnc websockify xdotool x11-utils x11-xserver-utils dbus-x11 \
      tint2 pcmanfm lxterminal mousepad gpicview xdg-utils adwaita-icon-theme webp-pixbuf-loader \
      chromium fonts-liberation fonts-noto-color-emoji fonts-dejavu-core \
    && rm -rf /var/lib/apt/lists/*

# Die Programme laden ihre Linux-Version als optionales Paket nach; fehlt es (Aussetzer beim Download), bricht der Bau hier ab.
RUN npm install -g @anthropic-ai/claude-code @openai/codex @playwright/mcp \
    && claude --version && codex --version

# Spracherkennung für die Diktierfunktion: whisper.cpp läuft offline im Arbeitsrechner, ohne Abo und ohne Cloud.
# Das Modell „small“ (quantisiert, ca. 190 MB) versteht Deutsch gut und ist auf normalen CPUs schnell genug.
ARG WHISPER_VERSION=v1.9.4
ARG WHISPER_MODEL=ggml-small-q5_1.bin
RUN apt-get update && apt-get install -y --no-install-recommends cmake \
    && git clone --depth 1 --branch ${WHISPER_VERSION} https://github.com/ggml-org/whisper.cpp /tmp/whisper \
    && cmake -S /tmp/whisper -B /tmp/whisper/build -DBUILD_SHARED_LIBS=OFF -DWHISPER_BUILD_TESTS=OFF -DCMAKE_BUILD_TYPE=Release \
    && cmake --build /tmp/whisper/build -j --target whisper-cli \
    && cp /tmp/whisper/build/bin/whisper-cli /usr/local/bin/whisper-cli \
    && mkdir -p /opt/whisper \
    && curl -fsSL -o /opt/whisper/model.bin https://huggingface.co/ggerganov/whisper.cpp/resolve/main/${WHISPER_MODEL} \
    && apt-get purge -y cmake && apt-get autoremove -y && rm -rf /tmp/whisper /var/lib/apt/lists/*

# Der Browser der Bots speichert keine Passwörter (siehe sicheres Formular in server/src/logins.ts)
RUN mkdir -p /etc/chromium/policies/managed \
    && echo '{"PasswordManagerEnabled":false,"PasswordLeakDetectionEnabled":false}' > /etc/chromium/policies/managed/mybot.json

COPY mybot-screen.sh /usr/local/bin/mybot-screen
RUN chmod +x /usr/local/bin/mybot-screen

# Getrennte Benutzer pro Bot (server/src/isolation.ts): acl für die Rechte in den Bot-Ordnern, iptables für die
# Bildschirm-Ports, xauth für den X-Schlüssel jedes Bildschirms.
# /auth: eigene Logins der CLIs (Docker-Volume), /workspaces: ein Ordner pro Bot (vom PC eingebunden), /shared: für alle Bots,
# /home/node/profiles: Browser-Profil und Desktop-Einstellungen pro Bot (Docker-Volume), damit Anmeldungen erhalten bleiben
RUN mkdir -p /auth/claude /auth/codex /auth/gemini /workspaces /shared /home/node/profiles \
    && chown -R node:node /auth /workspaces /shared /home/node

USER node
ENV HOME=/home/node \
    CLAUDE_CONFIG_DIR=/auth/claude \
    CODEX_HOME=/auth/codex \
    PATH=/home/node/.local/bin:$PATH \
    TERM=xterm-256color

# Google-Modelle: Antigravity CLI (`agy`, Nachfolger der Gemini CLI). Als Nutzer installiert, damit sie sich selbst aktualisieren kann.
# Sie hat keinen Schalter für ihren Ordner, daher zeigt ~/.gemini auf /auth/gemini (Login bleibt im Volume).
RUN curl -fsSL https://antigravity.google/cli/install.sh | bash \
    && ln -s /auth/gemini /home/node/.gemini
WORKDIR /workspaces

# Version des Arbeitsrechners; muss zu IMAGE_VERSION in server/src/computer.ts passen. Ist sie älter, bietet die App ein Update an.
# Steht am Ende, damit ein Versionswechsel nicht alle Schichten neu baut.
LABEL mybot.computer.version="6"

# Ein schon vorhandenes Volume /auth bekommt neue Unterordner nicht aus dem Image, deshalb beim Start anlegen.
CMD ["sh", "-c", "mkdir -p /auth/gemini && exec sleep infinity"]
