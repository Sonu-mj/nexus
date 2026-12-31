// Single-origin Pages -> Worker proxy via service binding (no public hop,
// cookies stay first-party SameSite=Strict). Rs 0: Pages + Workers Free.
export async function proxyToWorker(context) {
  const api = context.env.API_WORKER;
  if (!api?.fetch) return new Response(JSON.stringify(
    { ok: false, error: "API_WORKER service binding not configured" }),
    { status: 503, headers: { "content-type": "application/json" } });
  return api.fetch(context.request);
}
