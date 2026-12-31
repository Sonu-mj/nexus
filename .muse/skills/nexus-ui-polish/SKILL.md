---
name: nexus-ui-polish
description: Audit NEXUS frontend changes against the minimal #F8F9FA theme, 100dvh composer visibility on desktop and mobile, XSS-safe rendering, and zero unlabelled sample data.
---

# NEXUS UI Polish

Visual design is owner-approved; polish means correctness within it,
not redesign. Check every frontend change against this list.

## Theme and layout
- Canvas `#F8F9FA`, sky ambient glow on hero, dark mode `#131314` /
  `#1E1F20` / `#E3E3E3`. Plus Jakarta Sans/Inter, JetBrains Mono code.
- One monochrome SVG icon set (18-20px, 1.75px stroke). No OS emoji,
  no unicode glyphs, no text arrows in production UI.
- 100dvh shell: only the thread/workspace pane scrolls; the composer
  is pinned and never covered at desktop 1280px+ and mobile
  375-430px. Zero horizontal overflow at both.
- Collapsible rail 56px/260px, slide-over drawer under 768px.
  Transitions 150-200ms; reduced-motion respected; 44px touch targets;
  visible focus; hover states do not shift layout.

## Rendering safety
- Every dynamic string interpolated into HTML goes through
  `escapeHtml` (companion-core) or `textContent`. Memory text, task
  titles, provider names, file names, and model output included.
- Markdown rendering stays escape-first; links http/https only.
- Attribute values (input `value=`, aria labels) are escaped too.

## Data honesty
- Zero unlabelled sample data. Logged-out or unwired surfaces say
  sample/prototype visibly; signed-in panels show live data or an
  honest empty/unknown state, never invented numbers.
- Counts and totals derive from one state source; no hardcoded
  mismatches between Activity, Engine Room, and composer.
- Loading, error, empty, and completion states are distinct; auth
  errors are alert banners with a Sign in CTA, not fake AI replies.
- No fake progress percentages; genuine step/state descriptions only.

## Verification
- Screenshot desktop and mobile (375/390/430) for changed surfaces;
  visually check composer visibility and overlap.
- Add or update `tests/production-companion.test.js` wiring assertions
  for changed controls; run full `npm test` plus the release gate.
- Label screenshot evidence honestly: local render is mocked/sample
  evidence until the owner clicks through the live authenticated UI.
