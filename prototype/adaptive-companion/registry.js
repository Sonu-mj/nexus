// Modular workspace registry.
// Future capabilities register a workspace here; the app shell does not change.
// A workspace: { id, label, defaultMode, description, render(el, ctx) }
export const MODES = ["inline", "split", "full"];
const registry = new Map();

export function registerWorkspace(workspace) {
  if (!workspace || typeof workspace.id !== "string" || !workspace.id)
    throw new Error("workspace.id is required");
  if (typeof workspace.label !== "string" || !workspace.label)
    throw new Error("workspace.label is required");
  if (!MODES.includes(workspace.defaultMode))
    throw new Error("workspace.defaultMode must be inline, split, or full");
  if (typeof workspace.render !== "function")
    throw new Error("workspace.render must be a function");
  if (registry.has(workspace.id))
    throw new Error(`workspace already registered: ${workspace.id}`);
  registry.set(workspace.id, Object.freeze({ description: "", ...workspace }));
  return workspace.id;
}
export function getWorkspace(id) { return registry.get(id) || null; }
export function listWorkspaces() { return [...registry.values()]; }
export function clearWorkspacesForTest() { registry.clear(); }
