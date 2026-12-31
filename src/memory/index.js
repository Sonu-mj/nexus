// Memory domain: row mapping and patch validation for D1 memory.
// Disabled memories never reach the agent; My Space may inspect them.
import { containsSecret } from "../learning.js";

export const memoryRow = (r) => ({ id: r.id, text: r.text, tags: r.tags, at: r.created_at,
  enabled: r.enabled == null ? true : Boolean(r.enabled),
  updatedAt: r.updated_at || r.created_at });

export function validateMemoryPatch(body = {}) {
  const patch = {};
  if (typeof body.text === "string") {
    if (!body.text.trim()) return { error: "text must not be empty" };
    if (containsSecret(body.text)) return { error: "refused: secrets never stored in memory" };
    patch.text = body.text.trim().slice(0, 2000);
  }
  if (body.tags !== undefined)
    patch.tags = Array.isArray(body.tags) ? body.tags.join(",") : String(body.tags || "");
  if (typeof body.enabled === "boolean") patch.enabled = body.enabled;
  if (!Object.keys(patch).length)
    return { error: "nothing to update: send text, tags, or enabled" };
  return { patch };
}
