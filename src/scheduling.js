// Autonomous scheduling + recovery decisions. Pure, deterministic, Rs 0.
export function validateSchedule(b={}) {
  const goal=String(b.goal||"").trim(); if(!goal) throw new Error("goal required");
  const kind=b.kind||"daily"; if(!["once","daily","weekly","interval"].includes(kind)) throw new Error("kind once|daily|weekly|interval");
  const hourUtc=Math.min(23,Math.max(0,Number(b.hourUtc??3))), minuteUtc=Math.min(59,Math.max(0,Number(b.minuteUtc??30)));
  const intervalHours=Math.min(720,Math.max(1,Number(b.intervalHours||24)));
  const runAt=b.runAt?new Date(b.runAt):null; if(kind==="once"&&(!runAt||isNaN(runAt))) throw new Error("runAt ISO required for once");
  return {goal:goal.slice(0,2000),kind,hourUtc,minuteUtc,intervalHours,runAt:runAt?runAt.toISOString():null,
    maxSteps:Math.min(12,Math.max(1,Number(b.maxSteps||8))),enabled:b.enabled!==false};
}
export function nextRunAt(s,from=new Date()){
  const f=new Date(from);
  if(s.kind==="once") return s.runAt;
  if(s.kind==="interval") return new Date(f.getTime()+(s.intervalHours||24)*3600e3).toISOString();
  const d=new Date(Date.UTC(f.getUTCFullYear(),f.getUTCMonth(),f.getUTCDate(),s.hourUtc??3,s.minuteUtc??30));
  if(d<=f) d.setUTCDate(d.getUTCDate()+(s.kind==="weekly"?7:1));
  return d.toISOString();
}
export const isDue=(s,now=new Date())=>Boolean(s.enabled!==false&&s.nextRunAt&&Date.parse(s.nextRunAt)<=now.getTime());
// A task left "running" by a dead isolate is stale after 15 min: checkpoint it
// (never delete, never auto-rerun side effects) so user/scheduler can resume.
export function staleRecovery(task,now=new Date(),staleMs=15*60e3){
  if(task.status!=="running") return null;
  const updated=Date.parse(task.updatedAt||task.checkpoint?.updatedAt||task.createdAt||0);
  if(!updated||now.getTime()-updated<staleMs) return null;
  return {status:"checkpoint",reason:"stale running task recovered to checkpoint; resume explicitly, no side effects replayed"};
}
export const OAUTH_BLOCKED_NOTE="Google OAuth temporarily blocked 2026-12-31: token refresh HTTP 401 after client ID/secret/refresh redeploys; exact Google sub-code (invalid_client vs invalid_grant) not visible in sanitized dashboard log (truncated after 401). Root cause: deployed credential trio does not match a valid grant. No retries until fresh consent; uploads queue in D1.";
