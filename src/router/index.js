// Router domain entry: catalog, task weights, pending live-test registry.
// Ranking/fallback execution stays in the Worker entrypoint for now and
// imports these bounded pieces; behaviour is unchanged by the split.
export { PROVIDERS, FREE_EVIDENCE, DISABLED_UNVERIFIED, CATALOG } from "./catalog.js";
export const TASK_WEIGHTS = {
  reasoning:    { reasoning: 5, coding: 1, vision: 0, tool: 1, speed: 1 },
  coding:       { reasoning: 2, coding: 5, vision: 0, tool: 1, speed: 1 },
  vision:       { reasoning: 1, coding: 0, vision: 6, tool: 0, speed: 1 },
  tool:         { reasoning: 2, coding: 1, vision: 0, tool: 6, speed: 1 },
  fast:         { reasoning: 0, coding: 0, vision: 0, tool: 0, speed: 6 },
  long_context: { reasoning: 2, coding: 1, vision: 0, tool: 0, speed: 1 },
  general:      { reasoning: 3, coding: 2, vision: 0, tool: 1, speed: 2 },
};

export const PENDING_LIVE_TESTS = [
  { provider: "freemodel", model: "deepseek-v4.1-flash-1017", reason: "post-rotation explicit retest pending" },
  { provider: "nabh", model: "gpt-oss-20b", reason: "post-rotation explicit retest pending" },
  { provider: "meldport", model: "gpt-5.6-luna:free", reason: "post-rotation explicit retest pending" },
  { provider: "dreamprompting", model: "groq/openai/gpt-oss-20b", reason: "disabled after repeated HTTP 429; re-enable only after a successful explicit live test" },
];
