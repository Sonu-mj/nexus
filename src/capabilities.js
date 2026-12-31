// NEXUS capability registry + complexity routing + deferred Drive queue logic.
// Pure/deterministic, zero model quota. Scores are 0..5 seed estimates from the
// catalog; measured performance (benchmarks/feedback) adjusts routing on top.
// Strict Rs 0: every entry here is a verified-free model; quota text comes
// from the provider's documented free tier, shared across its models.
const r2 = (n) => Math.round(n * 100) / 100;
const clamp5 = (n) => Math.max(0, Math.min(5, Number(n) || 0));

export function qualityScore(scores = {}) {
  const r = clamp5(scores.reasoning), c = clamp5(scores.coding),
    t = clamp5(scores.tool), v = clamp5(scores.vision);
  // Vision only counts when present so strong text models are not penalised.
  const base = r * 0.4 + c * 0.35 + t * 0.25;
  return r2(v > 0 ? base * 0.85 + v * 0.15 : base);
}

export function modelTier(scores = {}) {
  const q = qualityScore(scores), s = clamp5(scores.speed);
  if (q >= 4.2) return "strongest";
  if (s >= 5 && q <= 3.7) return "cheap-fast";
  if (s >= 4 && q <= 3.4) return "cheap-fast";
  return "balanced";
}

// Full capability record for one registry model.
export function capabilityFor(entry, providerMeta = {}) {
  const s = entry.scores || {};
  const quality = qualityScore(s);
  const tier = modelTier(s);
  return {
    provider: entry.provider, model: entry.model,
    reasoning: clamp5(s.reasoning), coding: clamp5(s.coding),
    vision: clamp5(s.vision), visionCapable: clamp5(s.vision) > 0,
    toolCalling: clamp5(s.tool), toolCapable: clamp5(s.tool) >= 3,
    contextWindow: entry.context || null,
    speed: clamp5(s.speed),
    speedTier: clamp5(s.speed) >= 5 ? "fast" : clamp5(s.speed) >= 4 ? "medium-fast"
      : clamp5(s.speed) >= 3 ? "medium" : "slow",
    quality, tier,
    // Proxy for free-quota burn per answer (estimate, not billing): big
    // high-quality models usually consume more tokens/neurons per call.
    quotaCostClass: tier === "cheap-fast" ? "low" : quality >= 4.5 ? "high" : "medium",
    freeQuota: {
      costRs: 0, verifiedFree: entry.free === true,
      quota: providerMeta.quota || "documented free tier (see FREE_TIER_LIMITS.md)",
      reset: providerMeta.quotaReset || "provider-defined",
      sharedAcrossProviderModels: true,
    },
    family: entry.family || null, openWeight: Boolean(entry.openWeight),
    pendingLiveTest: Boolean(entry.pendingLiveTest),
    reasoningEffort: entry.reasoningEffort || null,
    source: entry.source || "seed",
  };
}

const COMPLEX_RE = /\b(architecture|system design|design a system|multi[- ]?step|step by step plan|roadmap|strategy|strategic|refactor|migrate|migration|optimi[sz]e|trade[- ]?offs?|compare .* (and|vs|versus)|evaluate|research|prove|root cause|debug .* (system|pipeline|production)|scale|distributed|end[- ]to[- ]end|full[- ]stack|comprehensive|in[- ]depth|detailed analysis)\b/i;
const SIMPLE_RE = /^(hi|hello|hey|thanks|thank you|ok|okay)\b|\b(translate|classify|summari[sz]e|extract|list|yes or no|quick|define|what is|what does|format|rewrite|correct (the )?grammar|spell)\b/i;

// simple -> cheap-fast models; complex -> strongest free models.
export function classifyComplexity(text, requested) {
  if (["simple", "standard", "complex"].includes(requested))
    return { complexity: requested, reasons: ["explicit"] };
  const t = String(text || "");
  const reasons = [];
  if (t.length > 1500) reasons.push("long-input");
  if (COMPLEX_RE.test(t)) reasons.push("complex-signal");
  if ((t.match(/\?/g) || []).length >= 3) reasons.push("multi-question");
  if (/```[\s\S]{800,}```/.test(t)) reasons.push("large-code-block");
  if (reasons.length) return { complexity: "complex", reasons };
  if (t.length <= 280 && SIMPLE_RE.test(t))
    return { complexity: "simple", reasons: ["short-simple-task"] };
  // Short frustrated/Hinglish follow-ups are real directives, never
  // "simple" trivia: simple routing allowed weak fallback models that
  // emitted robotic apology resets instead of staying in context.
  if (/\b(galat|wrong|fix kar|same (issue|again|problem)|kya kar raha|nai ho raha|nahi ho raha|phir se|dobara|bakwas|bekar|useless|broken|bug|error|fail|issue|problem)\b/i.test(t))
    return { complexity: "standard", reasons: ["frustrated-followup"] };
  if (t.length <= 120 && !/\b(why|how|explain|analyse|analyze|plan|code|debug)\b/i.test(t))
    return { complexity: "simple", reasons: ["very-short"] };
  return { complexity: "standard", reasons: ["default"] };
}

// Weight adjustment by complexity, added to the task-type weights in ranking.
// Simple tasks reward speed + low quota burn and penalise overkill models;
// complex tasks reward quality/reasoning/coding and penalise weak models.
export function complexityAdjustment(cap, complexity) {
  if (complexity === "simple") {
    let a = cap.speed * 2.2 + (cap.tier === "cheap-fast" ? 6 : 0)
      + (cap.quotaCostClass === "low" ? 3 : cap.quotaCostClass === "high" ? -4 : 0)
      - Math.max(0, cap.quality - 3.7) * 3; // do not burn strongest quota on trivia
    return r2(a);
  }
  if (complexity === "complex") {
    let a = cap.quality * 4 + cap.reasoning * 1.5
      + (cap.tier === "strongest" ? 6 : 0)
      - (cap.quality < 3.2 ? 8 : 0)          // weak models last for hard work
      - (cap.tier === "cheap-fast" ? 3 : 0);
    return r2(a);
  }
  return r2(cap.quality * 1.2 + cap.speed * 0.6);
}

// Specialist routing: coding/reasoning/complex/tool go to top-tier
// quality, never a fast Flash-Lite default; simple stays cheap-fast.
export function specialistAdjustment(cap, taskType, complexity) {
  const hard = complexity === "complex" ||
    ["coding", "reasoning", "tool"].includes(taskType);
  if (!hard) return 0;
  let a = cap.quality * 3;
  if (cap.tier === "strongest") a += 6;
  if (cap.quality < 3.8) a -= 10; // Flash-Lite-class last for hard work
  if (taskType === "coding") a += cap.coding * 2;
  if (taskType === "reasoning") a += cap.reasoning * 2;
  if (taskType === "tool") a += cap.toolCalling * 2;
  return r2(a);
}

export function routingReason(taskType, complexity, cap) {
  return `${complexity} ${taskType} task -> ${cap.tier} tier ` +
    `(quality ${cap.quality}/5, speed ${cap.speed}/5, quota-cost ${cap.quotaCostClass}, Rs 0 free quota)`;
}

// ---- Deferred Drive queue (pure logic; Worker persists in D1/memory) ----
// Drive OAuth is temporarily deferred by user order; integrations stay, and
// Drive-dependent work queues safely instead of failing or being dropped.
export const DRIVE_QUEUE_OPS = ["backup", "upload", "verify", "chat_thread", "chat_manifest", "style_profile", "golden_examples"];
const SECRET_NAME_RE = /(\.env$|\.pem$|\.key$|api[-_]?key|secret|password|credential|token)/i;
export const DRIVE_QUEUE_MAX_CONTENT_B64 = 262144; // 256KB; larger = metadata only

export function sanitizeDriveQueuePayload(op, body = {}) {
  if (!DRIVE_QUEUE_OPS.includes(op)) throw new Error("unsupported drive queue op: " + op);
  const name = String(body.name || "").slice(0, 200);
  if (name && SECRET_NAME_RE.test(name))
    throw new Error("refused: secret-like file names never enter the Drive queue");
  const payload = { name: name || null, project: body.project ? String(body.project).slice(0, 100) : null,
    fileId: body.fileId ? String(body.fileId).slice(0, 200) : null,
    sha256: body.sha256 ? String(body.sha256).slice(0, 64) : null,
    mimeType: body.mimeType ? String(body.mimeType).slice(0, 100) : null,
    folderId: body.folderId ? String(body.folderId).slice(0, 200) : null,
    note: body.note ? String(body.note).slice(0, 200) : null };
  if (op === "upload") {
    if (!name) throw new Error("upload queue item needs a name");
    const content = typeof body.contentBase64 === "string" ? body.contentBase64 : null;
    if (content && content.length <= DRIVE_QUEUE_MAX_CONTENT_B64) payload.contentBase64 = content;
    else payload.needsPayload = true; // metadata kept; content re-supplied after OAuth
  }
  if (op === "verify" && !payload.fileId) throw new Error("verify queue item needs fileId");
  if (op === "golden_examples") {
    payload.revision = Math.max(0, Number(body.revision) || 0);
  }
  if (op === "style_profile") {
    // Revision only: the profile body is read from D1 at process time
    // and uploaded AES-GCM encrypted, never plaintext in the queue.
    payload.revision = Math.max(0, Number(body.revision) || 0);
  }
  if (op === "chat_thread" || op === "chat_manifest") {
    // IDs + revision only: chat bodies never enter the queue payload;
    // the bundle is built from D1 hot cache at process time.
    payload.conversationId = body.conversationId
      ? String(body.conversationId).slice(0, 100) : null;
    payload.revision = Math.max(0, Number(body.revision) || 0);
    payload.deleted = Boolean(body.deleted);
    if (op === "chat_thread" && !payload.conversationId)
      throw new Error("chat_thread queue item needs conversationId");
  }
  return payload;
}

export function driveQueueDedupeKey(op, payload, day = new Date().toISOString().slice(0, 10)) {
  if (op === "backup") return `backup:${day}`; // one queued backup per day
  if (op === "upload") return `upload:${payload.sha256 || payload.name}`;
  if (op === "chat_thread") return `chat_thread:${payload.conversationId}`;
  if (op === "chat_manifest") return "chat_manifest";
  if (op === "style_profile") return "style_profile";
  if (op === "golden_examples") return "golden_examples";
  return `verify:${payload.fileId}`;
}

// Next retry after a failed processing attempt: 1h, 2h, 4h... capped 24h.
// After 5 attempts the item dead-letters (kept, never deleted silently).
export function driveQueueRetry(attempts, now = Date.now()) {
  if (attempts >= 5) return { status: "dead_letter", nextRetryAt: null };
  const waitMs = Math.min(24 * 3600_000, 3600_000 * 2 ** Math.max(0, attempts - 1));
  return { status: "queued", nextRetryAt: new Date(now + waitMs).toISOString() };
}
