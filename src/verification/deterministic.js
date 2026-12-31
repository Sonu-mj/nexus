// Deterministic verification: math/date/JSON checks, zero quota.
// No eval(); safe recursive-descent math parser.
import { validateStructured } from "../brain.js";
const SAFE_MATH = /^[\d\s+\-*/().%]+$/;
export function evalMath(expr) {
  const e = String(expr || "").trim();
  if (!e || e.length > 120 || !SAFE_MATH.test(e) || !/\d/.test(e))
    return null;
  try {
    const toks = e.match(/\d+(?:\.\d+)?|[+\-*/()%]/g) || [];
    let i = 0;
    const peek = () => toks[i];
    const parseExpr = () => { let v = parseTerm();
      while (peek() === "+" || peek() === "-")
        v = toks[i++] === "+" ? v + parseTerm() : v - parseTerm();
      return v; };
    const parseTerm = () => { let v = parseFactor();
      while (["*", "/", "%"].includes(peek())) {
        const op = toks[i++], rhs = parseFactor();
        v = op === "*" ? v * rhs : op === "/" ? v / rhs : v % rhs; }
      return v; };
    const parseFactor = () => {
      if (peek() === "(") { i++; const v = parseExpr();
        if (toks[i++] !== ")") throw new Error("paren"); return v; }
      if (peek() === "-") { i++; return -parseFactor(); }
      const n = Number(toks[i++]);
      if (!Number.isFinite(n)) throw new Error("num");
      return n; };
    const value = parseExpr();
    if (i !== toks.length || !Number.isFinite(value)) return null;
    return Math.round(value * 1e10) / 1e10;
  } catch { return null; }
}
export function deterministicPrechecks(prompt, answer, schema = null) {
  const checks = [];
  const p = String(prompt || ""), a = String(answer || "");
  const math = p.match(/(?:what is|calculate|compute|=)\s*([\d][\d\s+\-*/().%]*\d)\s*\??/i);
  if (math) {
    const expected = evalMath(math[1]);
    if (expected != null) {
      const nums = (a.match(/-?\d+(?:\.\d+)?/g) || []).map(Number);
      checks.push({ id: "math", expected,
        pass: nums.some(n => Math.abs(n - expected) < 1e-6),
        detail: `expected ${expected}` });
    }
  }
  const dateM = p.match(/\b(\d{4}-\d{2}-\d{2})\b/);
  if (dateM) {
    const d = new Date(dateM[1] + "T00:00:00Z");
    const valid = !Number.isNaN(d.getTime()) &&
      d.toISOString().slice(0, 10) === dateM[1];
    checks.push({ id: "date-valid", pass: valid,
      detail: valid ? dateM[1] + " is a real date" : dateM[1] + " invalid" });
  }
  if (schema) {
    const v = validateStructured(a, schema);
    checks.push({ id: "json-schema", pass: v.ok,
      detail: v.ok ? "schema ok" : (v.errors || []).join("; ") });
  }
  return { checks, ok: checks.every(c => c.pass),
    unmet: checks.filter(c => !c.pass).map(c => c.id) };
}
// Local test delegation is approval-gated bridge work: report honest
// availability, never claim a local test ran without a device result.
export function bridgeVerificationPlan({ bridgeOnline = false,
  taskType = "" } = {}) {
  if (taskType !== "coding")
    return { delegate: false, reason: "not a coding task" };
  if (!bridgeOnline)
    return { delegate: false,
      reason: "Companion Bridge offline; deterministic checks only, local tests unverified" };
  return { delegate: true, approvalRequired: true,
    reason: "Companion Bridge online; queue allowlisted local test via approval-gated bridge job" };
}
