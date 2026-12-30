# NEXUS Demo App (full-stack proof)
Frontend: `index.html` on GitHub Pages free - https://sonu-mj.github.io/nexus/demo-app/
Backend: Cloudflare Worker free - https://nexus-api.crazzyjadu.workers.dev/api/demo/items
Data: D1 `demo_items` when env.DB bound, else Worker memory (reported honestly in API `persistence`).
CI: `.github/workflows/ci.yml` runs node --check + npm test in isolated Actions runner (build/test only, never permanent compute).
Deploy: push to main -> Pages + Workers Builds. Deployment approval-gated in NEXUS dev module. Cost Rs 0.
