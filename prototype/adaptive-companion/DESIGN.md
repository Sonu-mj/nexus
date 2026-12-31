# NEXUS design philosophy

Strict minimal, premium, basic. The interface should feel calm and obvious,
never like a dashboard.

## Rules

- Approved companion home is fixed: ivory, muted green orb,
  "I'm here. What's next?", rounded composer, Talk / Activity / My space.
  Do not redesign, clutter or add cards, stats or sidebars to it.
- One visual language everywhere: ivory, muted forest green, charcoal.
  Color is subtle and meaningful (state, approval, primary action), never
  decoration. No gradients, no decorative badges, no meaningless animation.
- Typography and spacing carry the design: one clean sans, clear hierarchy,
  generous white space, aligned baselines, restrained sizes.
- Plain lists, tables and separators over cards. A row with a hairline
  divider beats a boxed card. Shadows only where something truly floats
  (the conversation panel in full-screen).
- Contextual controls only: each workspace shows the actions that fit the
  task in front of the user. No permanent global navigation inside
  workspaces, no controls for things that are not implemented.
- Hide advanced detail: providers, workflows, scheduling configuration,
  diagnostics and infrastructure live in the separately protected
  Engine Room. Companion surfaces speak plain language: no job IDs,
  provider diagnostics or raw logs.
- Genuine status only: progress is the current step in words, never an
  invented percentage. Sample/prototype data is always labelled.
- Responsive by stacking, not shrinking: split-screen becomes one calm
  column on mobile; touch targets stay comfortable.
- Accessibility is part of minimal: visible focus, aria labels on icon
  controls, reduced-motion respected, status never carried by color alone.

## Modes

Inline conversation for simple things, split-screen workspace beside the
persistent conversation for complex work, expandable full-screen for detail.
The conversation is one node and survives every transition.

## Visual quality

Minimal, not flat: restrained depth from layered ivory surfaces, hairline
separators and soft shadows; refined controls with quiet hover, focus and
press states; responsive motion that explains a transition (workspace
rise, drawer slide) and then stops. The orb is expressive but calm: slow
breathing at idle, a listening ring plus waveform only while the
microphone is actually listening, a working pulse only while a task is
being carried out. Animation always reflects a real state, never decorates.
