# NEXUS Studio plan + grill

Evidence labels: mocked unless a live owner check is named.

## Plan
- Five client modules in `studio/`: PDF, Word, PPT, image editor,
  image generator shell. Documents/images stay in volatile RAM.
- Authenticated Worker APIs only for Workers AI image generation/edit.
- Drive save reuses authenticated `/api/drive/upload`; UI confirms only
  after API success, never on queue/failure.
- AI text/deck drafting reuses authenticated chat/free router; no new
  paid provider, no browser API keys.

## Grill flaws fixed
- Rs 0: Workers AI image calls check the shared 10,000 Neuron/day
  estimate before calling. 80% warns; projected use at/over 95% skips.
  No paid fallback. Flux estimate 172.8 Neurons at 4 steps/1024px;
  beta SD estimates are conservative labelled estimates, not billing.
- CPU/subrequests: document/image editing is browser-side; Worker does
  one bounded AI call plus usage log. Uploads capped and magic-byte
  checked before AI. No server document parsing.
- Persistence: Studio code must not use localStorage, sessionStorage,
  IndexedDB, or Cache Storage for documents/images. Downloads and
  explicit Drive save are the only exits.
- XSS/CSP: imported DOCX/HTML is sanitized/escaped; no third-party CDN,
  eval, remote script, or inline event handlers in Studio modules.
- Auth: `/api/studio/*` sits behind the existing fail-closed `/api/*`
  gate. Image model output is validated by magic bytes before return.
- Honesty: AI image edit models are `pending_live_test` until owner
  taps Test in Engine Room / runs one real edit. Redaction burns a
  solid box into exported page content; it does not claim forensic
  removal of underlying text in every possible source PDF structure.
- Rollback: revert Studio commit; `/legacy.html` untouched.
