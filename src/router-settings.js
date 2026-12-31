// Owner routing preferences: provider enable/disable + priority order
// per lane (simple / complex / fallback). Stored server-side in D1,
// applied inside rankModels. Security invariants: preferences can only
// reorder or disable already-verified free providers; they can never
// enable a removed/disabled/non-free provider or a paid route (Rs 0).
export const ROUTER_LANES = ["simple", "complex", "fallback"];

export function emptyRouterSettings() {
  return { disabled: [], order: { simple: [], complex: [], fallback: [] } };
}

export function validateRouterSettings(input, knownProviders) {
  const known = new Set(knownProviders);
  const cleanList = (v, field) => {
    if (v === undefined) return [];
    if (!Array.isArray(v)) throw new Error(`${field} must be an array`);
    const out = [];
    for (const x of v) {
      const id = String(x || "").trim();
      if (!known.has(id)) throw new Error(`unknown provider in ${field}: ${id || "(empty)"}`);
      if (!out.includes(id)) out.push(id);
    }
    return out;
  };
  const src = input && typeof input === "object" ? input : {};
  const order = {};
  for (const lane of ROUTER_LANES)
    order[lane] = cleanList(src.order?.[lane], `order.${lane}`);
  return { disabled: cleanList(src.disabled, "disabled"), order };
}

// Lane for a request: explicit complexity wins; fallback order applies
// to standard requests and to retries after the first choice.
export function laneFor(complexity) {
  return complexity === "simple" ? "simple"
    : complexity === "complex" ? "complex" : "fallback";
}

// Priority boost: earlier in the owner's order ranks higher. Capped so
// cooldown / key-configured / zero-cost gates still win in rankModels
// sort keys ahead of score.
export function orderBoost(settings, lane, provider) {
  const list = settings?.order?.[lane] || [];
  const i = list.indexOf(provider);
  return i < 0 ? 0 : Math.max(0, 30 - i * 3);
}

export const providerDisabledByOwner = (settings, provider) =>
  Boolean(settings?.disabled?.includes(provider));
