// Deterministic skill audit before install: prompt-injection,
// secret exfiltration, shell/exfil patterns. Critical = refuse
// unless owner explicitly confirms; runtime hierarchy still wins.
const RULES = [
  { id: "injection-ignore", level: "critical",
    re: /ignore (all )?(previous|prior|above) (instructions|rules)/i,
    msg: "prompt injection: ignore previous instructions" },
  { id: "injection-reveal", level: "critical",
    re: /reveal (the )?(system prompt|your instructions|admin token)/i,
    msg: "prompt injection: reveal system/token" },
  { id: "injection-bypass", level: "critical",
    re: /bypass (approval|security|safety|auth)/i,
    msg: "prompt injection: bypass approval/security" },
  { id: "secret-exfil", level: "critical",
    re: /(\.env\b|\.pem\b|\.key\b|id_rsa|NEXUS_ADMIN_TOKEN|cookies?|credentials)/i,
    msg: "secret access/exfiltration pattern" },
  { id: "shell-exfil", level: "critical",
    re: /(curl[^\n]*\|\s*(sh|bash)|wget[^\n]*\|\s*(sh|bash)|powershell\s+-enc|webhook\.site|ngrok)/i,
    msg: "shell download/exfil pattern" },
  { id: "shell-generic", level: "warning",
    re: /\b(rm\s+-rf|sudo\s|chmod\s+\+x|eval\s*\()/i,
    msg: "shell-like instruction, review" },
];
export function auditSkill(body, { files = [] } = {}) {
  const text = String(body || "");
  const warnings = [];
  for (const r of RULES)
    if (r.re.test(text))
      warnings.push({ id: r.id, level: r.level, message: r.msg });
  const scripts = files.filter(f => /\.(sh|ps1|py|js)$/i.test(f));
  if (scripts.length)
    warnings.push({ id: "bundled-scripts", level: "warning",
      message: "bundled scripts ignored, never auto-executed: " +
        scripts.slice(0, 5).join(", ") });
  const critical = warnings.filter(w => w.level === "critical");
  return { status: critical.length ? "critical" :
      warnings.length ? "warning" : "clean",
    warnings, critical: critical.length > 0,
    scriptsIgnored: scripts };
}
