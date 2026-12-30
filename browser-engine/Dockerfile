FROM node:22-bookworm-slim
RUN apt-get update && apt-get install -y --no-install-recommends chromium fonts-liberation ca-certificates && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY package.json ./
RUN npm install --omit=dev
COPY src ./src
ENV CHROMIUM_PATH=/usr/bin/chromium PROFILE_DIR=/data/profile PORT=8787
VOLUME ["/data"]
EXPOSE 8787
# BROWSER_ENGINE_TOKEN must be passed at runtime, never baked in
CMD ["node", "src/server.js"]
