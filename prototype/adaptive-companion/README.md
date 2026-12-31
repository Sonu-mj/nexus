# NEXUS Adaptive Companion UI prototype

Separate design branch: `design/adaptive-companion-prototype`.
This prototype does **not** replace or deploy the production dashboard.
Production authentication, device pairing, data and backend are untouched.
Live backend integration is wired on this branch only (see
`INTEGRATION.md`): log in from My space > Security to replace sample data
with real tasks, approvals, memory, history and providers. Logged out,
everything is labelled sample data.

## Run locally

```bash
python3 -m http.server 4173 --directory prototype/adaptive-companion
# open http://localhost:4173/
```

Deep links: `?view=home|chat|browser|dev|research|activity|memory|engine&mode=inline|split|full`

## Presentation modes

1. **Inline** - normal conversation and simple results, centred column.
2. **Split-screen** - persistent conversation beside a complex workspace
   (research, coding, browser execution). Stacks on mobile.
3. **Full-screen** - workspace fills the screen; the same conversation
   becomes a floating panel that can be hidden and restored.

The conversation is one DOM node for the whole session, so moving between
modes and views never recreates or loses the thread.

## Views

Companion home is approved and preserved exactly: calm warm neutral, muted
green orb, "I'm here. What's next?", rounded composer with attach/mic/send,
Talk/Activity/My space, Available + history; no sidebar, cards, stats or
gradients.

All other workspaces use the same ivory, forest-green and charcoal language
with contextual controls inside each workspace (home, expand, conversation,
plus task actions such as pause or approval). There is no temporary global
navigation. Views: normal conversation, active browser execution with
verified/working/waiting/needs-you step states, software development
(preview/files/code/tests), research with sources and findings, activity (approvals first, running, queued/blocked with plain reasons,
scheduled, completed, failed with recovery, searchable history; every task
opens its conversation/workspace; pause/stop/resume/review/approve actions;
progress described by step, never invented percentages; advanced management
stays in Engine Room), and My space (memory, projects, files, preferences,
devices, settings). My space is minimal expandable rows - Projects, Files,
Memory (inspect source/confidence, correct, disable, remove), Preferences,
Devices, Privacy, Security - plus the protected Engine Room entry.
History is a drawer (overlay on desktop, full view on mobile, never a
permanent sidebar): searchable, grouped Pinned/Today/Yesterday/Earlier/
Archived, open restores the workspace, pin, rename, archive, and delete
only after confirmation.

## Engine Room

Separately protected operations interface, reached from My space, with its
own modular module registry and light/dark theme (Engine Room only; the
companion stays ivory). Groups:

- Overview: health/cost summary and future additions (voice companion,
  Android app, deferred providers, optional cloud browser, production UI).
- Intelligence: provider management, provider history, model routing.
- Execution: workflow studio, tools, scheduling.
- Engineering: software engineering, CI and rollback.
- Evolution: continuous improvement and adaptive learning.
- Infrastructure: Worker/D1/Drive/devices, plus step-up-protected security,
  audit log and emergency controls.

Production will use the existing NEXUS admin session with step-up
confirmation for security actions; the prototype gates are visual locks
only, check no password and connect to nothing.

## Modular workspace registry

`registry.js` exposes `registerWorkspace({ id, label, defaultMode,
description, render(el, ctx) })`. Future capabilities add a workspace in
`workspaces.js` (or their own module) without rebuilding the app shell.
Duplicate ids and invalid modes are rejected.

## Design philosophy

Strict minimal premium basic, documented in `DESIGN.md`: plain lists and
separators over cards, subtle color, contextual controls only, advanced
detail hidden in Engine Room, approved home untouched.

## Honesty rules

- Ivory, forest-green and charcoal visual language matching the approved
  home; consistent typography across desktop and mobile.
- Every view is labelled prototype/sample data.
- No backend is connected. Sending a message, toggling a preference or
  pressing a sample action changes only this page and says so.
- Cost: Rs 0. Static files, no services.

## Screenshots

`screenshots/` contains desktop home, split browser/research/activity/My space,
mobile activity, full-screen development, Engine Room gate and unlocked Engine Room,
plus mobile home, browser and research captures.
Regenerate with `node scripts/screenshot-prototype.mjs` (uses the local
Playwright Chromium already present for the browser engine).

Engine Room visual style is not finalised; a dark sidebar reference was rejected by the user on 2026-12-31. Keep the ivory/forest/charcoal plan until he chooses a style.
