# Runs Bulk Messenger on an always-on server (Railway, a VPS, anywhere Docker works).
# Real WhatsApp mode needs Chrome, so this image includes Chromium.
FROM node:22-bookworm-slim

ENV NODE_ENV=production \
    HOST=0.0.0.0 \
    DATA_DIR=/data \
    TRUST_PROXY=true \
    CLEAN_BROWSER_LOCKS=true \
    PUPPETEER_SKIP_DOWNLOAD=true \
    PUPPETEER_EXECUTABLE_PATH=/usr/bin/chromium

RUN apt-get update \
 && apt-get install -y --no-install-recommends chromium fonts-liberation fonts-noto-color-emoji ca-certificates \
 && rm -rf /var/lib/apt/lists/*

WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev
COPY src ./src
COPY public ./public

# Everything private (contacts, messages, WhatsApp login) lives in /data. Mount a volume here so it survives restarts.
VOLUME ["/data"]
EXPOSE 4000
CMD ["node", "src/server.js"]
