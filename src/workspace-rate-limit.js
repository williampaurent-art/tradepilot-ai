/**
 * Workspace-scoped abuse protection backed by Cloudflare's native Rate Limiting
 * binding. It deliberately avoids KV and D1 so rate limiting remains available
 * when application storage quotas are exhausted.
 *
 * The bound UPSTREAM_API_LIMITER is configured in wrangler.toml at 30 requests
 * per 60 seconds per key. This is an edge-level burst limit, not a billing quota.
 */
export async function consumeWorkspaceRateLimitNative(env, workspaceId, route) {
  const limiter = env?.UPSTREAM_API_LIMITER;
  if (!limiter || typeof limiter.limit !== "function" || !workspaceId) {
    return { ok: false, status: 503, reason: "RATE_LIMITER_UNAVAILABLE" };
  }
  try {
    const key = "workspace:" + String(workspaceId) + ":" + String(route);
    const result = await limiter.limit({ key });
    if (!result || result.success !== true) {
      return { ok: false, status: 429, reason: "RATE_LIMIT" };
    }
    return { ok: true, remaining: null, enforcement: "CLOUDFLARE_NATIVE_30_PER_60_SECONDS" };
  } catch {
    return { ok: false, status: 503, reason: "RATE_LIMITER_UNAVAILABLE" };
  }
}
