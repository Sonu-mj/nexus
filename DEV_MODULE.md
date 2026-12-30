# NEXUS Software Engineering Module
APIs: GET /api/dev/status | GET|POST /api/dev/projects | GET /api/dev/projects/:id
GET|POST /api/dev/projects/:id/files | POST .../plan|generate|review|rollback|deploy-request|github-commit
GET .../versions | Demo: GET /api/demo/health, GET|POST /api/demo/items, POST /api/demo/items/:id
Rules: free coding router only, secret paths blocked, generated code never runs in Worker,
build/test only in isolated GitHub Actions CI, deploy/GitHub commit approval-gated, Rs 0.
Demo app: https://sonu-mj.github.io/nexus/demo-app/ + Worker API.

## CI workflow (add via GitHub UI if token lacks workflow scope)
GitHub repo > Actions > New workflow > set up yourself > paste:
```yaml
name: nexus-ci
on: [push, pull_request]
permissions:
  contents: read
jobs:
  test:
    runs-on: ubuntu-latest
    timeout-minutes: 10
    steps:
      - uses: actions/checkout@v4
      - uses: actions/setup-node@v4
        with:
          node-version: 20
      - run: node --check worker-single.js
      - run: npm test
```
Local copy kept at .github/workflows/ci.yml in workspace; push blocked 30 Dec 2026:
OAuth token lacks `workflow` scope. Fix: gh auth refresh -h github.com -s workflow (user) or GitHub UI paste above.
