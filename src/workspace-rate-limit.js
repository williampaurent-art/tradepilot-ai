/**
 * Workspace-scoped fixed-window limits stored in D1.
 * SQLite UPSERT + RETURNING makes each increment atomic across Worker isolates.
 * D1 failures fail closed; no fallback to KV is permitted.
 */
export async function consumeWorkspaceRateLimitD1(env, workspaceId, route, limit, windowSeconds, now = Date.now()) {
  if (!env?.DB || typeof env.DB.prepare !== "function" || !workspaceId) {
    return { ok: false, status: 503, reason: "RATE_LIMITER_UNAVAILABLE" };
  }
  const max = Math.floor(Number(limit));
  const seconds = Math.floor(Number(windowSeconds));
  if (!Number.isFinite(max) || max < 1 || !Number.isFinite(seconds) || seconds < 1) {
    return { ok: false, status: 503, reason: "RATE_LIMIT_CONFIGURATION_INVALID" };
  }

  const windowMs = seconds * 1000;
  const bucket = Math.floor(now / windowMs);
  const expiresAt = (bucket + 2) * windowMs;
  try {
    const row = await env.DB.prepare(`
      INSERT INTO workspace_rate_limits
        (workspace_id, route, window_bucket, request_count, expires_at)
      VALUES (?, ?, ?, 1, ?)
      ON CONFLICT(workspace_id, route, window_bucket)
      DO UPDATE SET
        request_count = workspace_rate_limits.request_count + 1,
        expires_at = excluded.expires_at,
        updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now')
      WHERE workspace_rate_limits.request_count < ?
      RETURNING request_count
    `).bind(String(workspaceId), String(route), bucket, expiresAt, max).first();

    if (!row) return { ok: false, status: 429, reason: "RATE_LIMIT" };
    return { ok: true, remaining: Math.max(0, max - Number(row.request_count)) };
  } catch (error) {
    return { ok: false, status: 503, reason: "RATE_LIMITER_UNAVAILABLE" };
  }
}

export async function cleanupExpiredWorkspaceRateLimits(env, now = Date.now()) {
  if (!env?.DB || typeof env.DB.prepare !== "function") return { ok: false, deleted: 0 };
  try {
    const result = await env.DB.prepare(
      "DELETE FROM workspace_rate_limits WHERE expires_at < ?"
    ).bind(now).run();
    return { ok: true, deleted: Number(result?.meta?.changes || 0) };
  } catch {
    return { ok: false, deleted: 0 };
  }
}
