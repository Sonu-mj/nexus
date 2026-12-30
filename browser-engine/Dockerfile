FROM node:22-bookworm-slim
RUN apt-get update && apt-get install -y --no-install-recommends chromium fonts-liberation ca-certificates tini && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY package.json package-lock.json* ./
RUN npm install --omit=dev
COPY src ./src
# Northflank: PORT is injected by platform; default 8787. Only this port is exposed.
# Chromium CDP/debug ports are never opened publicly (Playwright internal transport).
ENV CHROMIUM_PATH=/usr/bin/chromium PROFILE_DIR=/tmp/nexus-profiles PORT=8787 NODE_ENV=production
EXPOSE 8787
HEALTHCHECK --interval=30s --timeout=5s CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||8787)+'/health',{headers:{authorization:'Bearer '+(process.env.BROWSER_API_TOKEN||process.env.BROWSER_ENGINE_TOKEN||'')}}).then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
ENTRYPOINT ["/usr/bin/tini","--"]
CMD ["node","src/server.js"]
