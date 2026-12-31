# NEXUS Adaptive Companion UI prototype

Separate design branch: `design/adaptive-companion-prototype`.
This prototype does **not** replace or deploy the production dashboard.
Production authentication, device pairing, data and backend are untouched.

## Run locally

```bash
python3 -m http.server 4173 --directory prototype/adaptive-companion
# open http://localhost:4173/
```

Deep links: `?view=home|chat|browser|dev|research|activity|memory&mode=inline|split|full`

## Presentation modes

1. **Inline** - normal conversation and simple results, centred column.
2. **Split-screen** - persistent conversation beside a complex workspace
   (research, coding, browser execution). Stacks on mobile.
3. **Full-screen** - workspace fills the screen; the same conversation
   becomes a floating panel that can be hidden and restored.

The conversation is one DOM node for the whole session, so moving between
modes and views never recreates or loses the thread.

## Views

Companion home (definitive reference: calm warm neutral, muted green orb, "I'm here. What's next?", rounded composer with attach/mic/send, Talk/Activity/My space, Available + history; no sidebar, cards, stats or gradients), normal conversation, active browser execution, software
development (preview/files/code tabs), research (sources and findings),
activity/task history, personal memory and preferences.

## Modular workspace registry

`registry.js` exposes `registerWorkspace({ id, label, defaultMode,
description, render(el, ctx) })`. Future capabilities add a workspace in
`workspaces.js` (or their own module) without rebuilding the app shell.
Duplicate ids and invalid modes are rejected.

## Honesty rules

- Neutral grayscale wireframe only; no final colors, branding, typography
  or decorative visuals.
- Every view is labelled prototype/sample data.
- No backend is connected. Sending a message, toggling a preference or
  pressing a sample action changes only this page and says so.
- Cost: Rs 0. Static files, no services.

## Screenshots

`screenshots/` contains desktop inline home, desktop split browser,
desktop full-screen development, and mobile split research captures.
Regenerate with `node scripts/screenshot-prototype.mjs` (uses the local
Playwright Chromium already present for the browser engine).
