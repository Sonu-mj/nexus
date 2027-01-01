# Chrome Auto-Browse (Gemini-style, side-panel-first)

## Plan
Side Panel is control/chat; real tab in cyan NEXUS tab group is viewport.
Atomic navigate+inject+overlay+snapshot; bounded 12-step loop; active/
attached tab context bar; phone-only captureVisibleTab preview.

## Grill (flaws fixed before coding)
- Rs 0 / MV3: no remote code; packaged driver only, predefined actions.
- Self-target: nexus-api/chrome/extension/about/devtools rejected in
  Worker classify + extension assertAutomatable + overlay SELF guard.
- Focus: sidepanel tasks focus grouped task tab beside panel; split/
  desktop web tab uses non-focused automation window, NEXUS unlocked;
  Continue in Side Panel handoff offered in browser view.
- Hang: readiness cap 5s, RPC timeout 8s actionable site-access error,
  ensureDriverInjected idempotent via __NEXUS_DRIVER_READY__.
- Injection: snapshots fenced <untrusted_webpage>; raw JSON trace only.
- Takeover: CAPTCHA/password/OTP/checkout/blocked domains pause amber.
- Frames: capture only when phone viewer subscribed (no desktop waste).
- Storage: tab context volatile RAM; no localStorage for browsing data.
Evidence: mocked tests; live Chrome run = owner verification.
